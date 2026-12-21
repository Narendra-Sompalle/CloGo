"""Account-scoped exam dump access and checkout."""

from datetime import datetime, timedelta, timezone
from functools import partial
import re
import secrets
from typing import Literal
from urllib.parse import quote
from uuid import UUID, uuid4

from anyio import from_thread
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field
from slowapi import Limiter
from slowapi.util import get_remote_address
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app import models as m
from app.api.dependencies import write_enabled
from app.api.routes.practice_tests import _exam_course_is_available
from app.core.config import settings
from app.database.session import get_db
from app.models.exam_dumps import ExamDump, ExamDumpPurchase, GuestExamDumpPurchase
from app.schemas.auth import EmailRequest
from app.services.auth import get_current_user
from app.services.exam_dumps import reconcile_dump_payment
from app.services.guest_browser import guest_browser_key
from app.services.mailer import email_delivery_configured
from app.services.payments import check_supported, create_provider_checkout, dump_checkout_mode
from app.services.subscriptions import as_utc, premium_expiry

router = APIRouter(prefix="/api/v1/exams", tags=["exam-dumps"])
guest_router = APIRouter(prefix="/api/v1/public", tags=["exam-dumps"])
checkout_limiter = Limiter(key_func=get_remote_address, storage_uri=settings.rate_limit_storage_uri)
CURRENCY = "INR"


class DumpCheckout(BaseModel):
    payment_method: Literal["upi", "debit_card"]
    amount_minor: int = Field(gt=0, strict=True)


class GuestDumpCheckout(DumpCheckout, EmailRequest):
    email: str = Field(min_length=3, max_length=254)


def _available_dump(db: Session, exam_id: UUID, *, include_content: bool = False) -> ExamDump | None:
    exam = db.get(m.CertificationExam, exam_id)
    if exam is None or not _exam_course_is_available(db, exam):
        return None
    options = [undefer(ExamDump.content)] if include_content else []
    return db.get(ExamDump, exam_id, options=options)


def _dump_orders(dump: ExamDump, owner, model=ExamDumpPurchase):
    certification_exams = select(ExamDump.exam_id).where(ExamDump.credential_id == dump.credential_id)
    return select(model).where(
        model.exam_id.in_(certification_exams), owner,
    )


def _paid_dump_order(db: Session, orders, model=ExamDumpPurchase) -> bool:
    return db.scalar(orders.with_only_columns(model.id).where(
        model.status == "paid",
    ).limit(1)) is not None


def _price(db: Session, dump: ExamDump, user_id: UUID) -> int:
    if _paid_dump_order(db, _dump_orders(dump, ExamDumpPurchase.user_id == user_id)):
        return 0
    learner_id = db.scalar(select(m.Learner.id).where(m.Learner.user_id == user_id))
    return dump.premium_price_minor if learner_id and premium_expiry(db, learner_id) else dump.free_price_minor


def _pending(db: Session, orders, model):
    return db.scalar(orders.where(
        model.status == "pending", model.expires_at > datetime.now(timezone.utc),
    ).order_by(model.expires_at.desc()).limit(1))


def _payment_methods(mode: str | None) -> list[str]:
    configured = {value.strip() for value in settings.payment_supported_methods.lower().split(",")}
    methods = ("upi", "debit_card") if mode == "live" else ("debit_card",) if mode == "test" else ()
    return [method for method in methods if method in configured]


@router.get("/{exam_id}/dump")
def dump_status(
    exam_id: UUID, response: Response, db: Session = Depends(get_db),
    user: m.CloudpathUser = Depends(get_current_user),
):
    response.headers["Cache-Control"] = "private, no-store"
    dump = _available_dump(db, exam_id)
    if dump is None:
        return {"available": False}
    amount = _price(db, dump, user.id)
    return _dump_status(db, dump, amount, _dump_orders(dump, ExamDumpPurchase.user_id == user.id), dump_checkout_mode())


def _dump_status(db, dump, amount, orders, mode, model=ExamDumpPurchase):
    pending = _pending(db, orders, model) if amount else None
    return {
        "available": True, "filename": dump.filename,
        "amount_minor": amount, "currency": CURRENCY,
        "checkout_mode": mode, "payment_methods": _payment_methods(mode),
        "pending_checkout_url": pending.checkout_url if pending else None,
        "pending_amount_minor": pending.amount_minor if pending else None,
    }


@router.get("/{exam_id}/dump/download")
def download_dump(
    exam_id: UUID, db: Session = Depends(get_db), user: m.CloudpathUser = Depends(get_current_user),
):
    dump = _available_dump(db, exam_id, include_content=True)
    if dump is None:
        raise HTTPException(404, "Dumps not available")
    if _price(db, dump, user.id):
        raise HTTPException(403, "A purchase is required to download this PDF")
    return _pdf_response(dump)


def _pdf_response(dump):
    return Response(dump.content, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(dump.filename, safe='')}",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


def _unconfirmed_purchase(db: Session, orders, model=ExamDumpPurchase):
    return db.scalar(orders.where(
        model.status == "pending",
    ).order_by(model.expires_at.desc()).limit(1).with_for_update())


@router.post("/{exam_id}/dump/confirm")
def confirm_dump_purchase(
    exam_id: UUID, response: Response, db: Session = Depends(get_db),
    user: m.CloudpathUser = Depends(get_current_user),
):
    dump = _available_dump(db, exam_id)
    if dump is not None and _price(db, dump, user.id) > 0:
        purchase = _unconfirmed_purchase(db, _dump_orders(dump, ExamDumpPurchase.user_id == user.id))
        if purchase is not None:
            reconcile_dump_payment(purchase)
            db.commit()
    return dump_status(exam_id, response, db, user)


@router.post("/{exam_id}/dump/checkout")
def checkout_dump(
    exam_id: UUID, payload: DumpCheckout, db: Session = Depends(get_db),
    user: m.CloudpathUser = Depends(get_current_user),
):
    write_enabled()
    db.execute(select(m.CloudpathUser.id).where(m.CloudpathUser.id == user.id).with_for_update())
    dump = _available_dump(db, exam_id)
    if dump is None:
        raise HTTPException(404, "Dumps not available")
    return _checkout(db, dump, payload, _dump_orders(dump, ExamDumpPurchase.user_id == user.id),
                     lambda: _price(db, dump, user.id), user.email, {"user_id": user.id})


def _checkout(db, dump, payload, orders, price, email: str, owner: dict, *, guest_origin: str | None = None):
    guest = "guest_email" in owner
    model = GuestExamDumpPurchase if guest else ExamDumpPurchase
    amount = price()
    if amount == 0:
        return {"access_granted": True}
    if amount != payload.amount_minor:
        raise HTTPException(409, "Dump access or pricing changed. Refresh and try again.")
    now = datetime.now(timezone.utc)
    prior = _unconfirmed_purchase(db, orders, model)
    if prior:
        reconcile_dump_payment(prior)
        if prior.status == "paid":
            db.commit()
            return {"access_granted": True}
    if prior and prior.status == "pending":
        if as_utc(prior.expires_at) <= now:
            raise HTTPException(409, "The previous checkout is still being checked. Try again shortly.")
        if prior.amount_minor != amount:
            raise HTTPException(409, "Wait for the previous checkout to expire before starting at the new price.")
        if guest and prior.guest_email != email:
            raise HTTPException(409, "Resume the existing checkout with its original email address.")
        return {"checkout_url": prior.checkout_url}

    # A webhook may have confirmed the old order after the initial price check.
    if price() == 0:
        db.commit()
        return {"access_granted": True}
    mode = dump_checkout_mode()
    if mode is None:
        raise HTTPException(503, "Exam dump checkout is unavailable. Live checkout requires Razorpay keys and a webhook secret.")
    if guest and not email_delivery_configured():
        raise HTTPException(503, "Guest checkout is temporarily unavailable because email delivery is unavailable.")
    if payload.payment_method not in _payment_methods(mode):
        message = "Choose Debit card for Razorpay test checkout." if mode == "test" else "This payment method is not enabled."
        raise HTTPException(422, message)
    check_supported(payload.payment_method, CURRENCY)
    purchase = model(
        id=uuid4(), exam_id=dump.exam_id, amount_minor=amount,
        currency=CURRENCY, payment_method=payload.payment_method, status="pending",
        expires_at=now + timedelta(hours=1), **owner,
    )
    exam = db.get(m.CertificationExam, dump.exam_id)
    callback_query = f"dump_exam={dump.exam_id}" + ("&guest_dump=1" if guest else "")
    result = from_thread.run(partial(
        create_provider_checkout, purchase, email, exam.name, "Exam dump",
        callback_url=f"{guest_origin or settings.oauth_frontend_url}/practice-arena?{callback_query}",
        expires_at=purchase.expires_at, for_exam_dump=True,
    ))
    purchase.checkout_url = result["checkout_url"]
    purchase.provider_checkout_id = result["provider_checkout_id"]
    db.add(purchase)
    db.commit()
    return {"checkout_url": purchase.checkout_url}


def _guest_orders(dump, key):
    return _dump_orders(dump, (GuestExamDumpPurchase.guest_browser_key == key)
                        if key else GuestExamDumpPurchase.id.is_(None), GuestExamDumpPurchase)


def _guest_price(db, dump, orders):
    return 0 if _paid_dump_order(db, orders, GuestExamDumpPurchase) else dump.free_price_minor


@guest_router.get("/exams/{exam_id}/dump")
def guest_dump_status(exam_id: UUID, request: Request, response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    dump = _available_dump(db, exam_id)
    if dump is None:
        return {"available": False}
    orders = _guest_orders(dump, guest_browser_key(request, response))
    mode = dump_checkout_mode() if email_delivery_configured() else None
    return _dump_status(db, dump, _guest_price(db, dump, orders), orders, mode, GuestExamDumpPurchase)


@guest_router.post("/exams/{exam_id}/dump/checkout")
@checkout_limiter.limit("10/minute")
def guest_dump_checkout(
    exam_id: UUID, payload: GuestDumpCheckout, request: Request, db: Session = Depends(get_db),
):
    write_enabled()
    key = guest_browser_key(request)
    if not key:
        raise HTTPException(403, "Open the PDF checkout in your browser first.")
    dump = _available_dump(db, exam_id)
    if dump is None:
        raise HTTPException(404, "Dumps not available")
    # Serialize pending orders for this certification, including orders started from two tabs.
    db.execute(select(m.Credential.id).where(m.Credential.id == dump.credential_id).with_for_update())
    orders = _guest_orders(dump, key)
    origin = request.headers.get("origin", "")
    local_origin = r"https?://(?:localhost|127\.0\.0\.1)(?::\d+)?"
    guest_origin = origin if re.fullmatch(local_origin, settings.oauth_frontend_url) and re.fullmatch(local_origin, origin) else None
    return _checkout(db, dump, payload, orders, lambda: _guest_price(db, dump, orders), payload.email, {
        "guest_email": payload.email, "guest_browser_key": key, "guest_download_token": secrets.token_urlsafe(32),
    }, guest_origin=guest_origin)


@guest_router.post("/exams/{exam_id}/dump/confirm")
def confirm_guest_dump(exam_id: UUID, request: Request, response: Response, db: Session = Depends(get_db)):
    dump = _available_dump(db, exam_id)
    if dump is not None:
        orders = _guest_orders(dump, guest_browser_key(request))
        if _guest_price(db, dump, orders):
            purchase = _unconfirmed_purchase(db, orders, GuestExamDumpPurchase)
            if purchase is not None:
                reconcile_dump_payment(purchase)
                db.commit()
    return guest_dump_status(exam_id, request, response, db)


@guest_router.get("/exams/{exam_id}/dump/download")
def download_guest_dump(exam_id: UUID, request: Request, db: Session = Depends(get_db)):
    dump = _available_dump(db, exam_id)
    if dump is None:
        raise HTTPException(404, "Dumps not available")
    if _guest_price(db, dump, _guest_orders(dump, guest_browser_key(request))):
        raise HTTPException(403, "A purchase is required to download this PDF")
    return _pdf_response(dump)


@guest_router.get("/purchased-dump/download")
def download_emailed_dump(authorization: str = Header(default=""), db: Session = Depends(get_db)):
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or len(token) != 43:
        raise HTTPException(404, "This PDF link is unavailable.")
    order = db.scalar(select(GuestExamDumpPurchase).where(
        GuestExamDumpPurchase.guest_download_token == token, GuestExamDumpPurchase.status == "paid",
    ))
    dump = db.get(ExamDump, order.exam_id) if order else None
    if dump is None:
        raise HTTPException(404, "This PDF link is unavailable.")
    return _pdf_response(dump)
