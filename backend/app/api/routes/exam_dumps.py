"""Account-scoped exam dump access and checkout."""

from datetime import datetime, timedelta, timezone
from functools import partial
from typing import Literal
from urllib.parse import quote
from uuid import UUID, uuid4

from anyio import from_thread
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app import models as m
from app.api.dependencies import write_enabled
from app.api.routes.practice_tests import _exam_course_is_available
from app.core.config import settings
from app.database.session import get_db
from app.models.exam_dumps import ExamDump, ExamDumpPurchase
from app.services.auth import get_current_user
from app.services.exam_dumps import reconcile_dump_payment
from app.services.payments import check_supported, create_provider_checkout, dump_checkout_mode
from app.services.subscriptions import premium_expiry

router = APIRouter(prefix="/api/v1/exams", tags=["exam-dumps"])
CURRENCY = "INR"


class DumpCheckout(BaseModel):
    payment_method: Literal["upi", "debit_card"]
    amount_minor: int = Field(gt=0, strict=True)


def _available_dump(db: Session, exam_id: UUID, *, include_content: bool = False) -> ExamDump | None:
    exam = db.get(m.CertificationExam, exam_id)
    if exam is None or not _exam_course_is_available(db, exam):
        return None
    options = [undefer(ExamDump.content)] if include_content else []
    return db.get(ExamDump, exam_id, options=options)


def _account_dump_orders(dump: ExamDump, user_id: UUID):
    certification_exams = select(ExamDump.exam_id).where(ExamDump.credential_id == dump.credential_id)
    return select(ExamDumpPurchase).where(
        ExamDumpPurchase.exam_id.in_(certification_exams),
        ExamDumpPurchase.user_id == user_id,
    )


def _price(db: Session, dump: ExamDump, user_id: UUID) -> int:
    paid = db.scalar(_account_dump_orders(dump, user_id).with_only_columns(ExamDumpPurchase.id).where(
        ExamDumpPurchase.status == "paid",
    ).limit(1))
    if paid:
        return 0
    learner_id = db.scalar(select(m.Learner.id).where(m.Learner.user_id == user_id))
    return dump.premium_price_minor if learner_id and premium_expiry(db, learner_id) else dump.free_price_minor


def _pending(db: Session, dump: ExamDump, user_id: UUID, now: datetime) -> ExamDumpPurchase | None:
    return db.scalar(_account_dump_orders(dump, user_id).where(
        ExamDumpPurchase.status == "pending", ExamDumpPurchase.expires_at > now,
    ).order_by(ExamDumpPurchase.expires_at.desc()).limit(1))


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
    pending = _pending(db, dump, user.id, datetime.now(timezone.utc)) if amount else None
    mode = dump_checkout_mode()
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
    return Response(dump.content, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(dump.filename, safe='')}",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


def _unconfirmed_purchase(db: Session, dump: ExamDump, user_id: UUID) -> ExamDumpPurchase | None:
    return db.scalar(_account_dump_orders(dump, user_id).where(
        ExamDumpPurchase.status == "pending",
    ).order_by(ExamDumpPurchase.expires_at.desc()).limit(1).with_for_update())


@router.post("/{exam_id}/dump/confirm")
def confirm_dump_purchase(
    exam_id: UUID, response: Response, db: Session = Depends(get_db),
    user: m.CloudpathUser = Depends(get_current_user),
):
    dump = _available_dump(db, exam_id)
    if dump is not None and _price(db, dump, user.id) > 0:
        purchase = _unconfirmed_purchase(db, dump, user.id)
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
    amount = _price(db, dump, user.id)
    if amount == 0:
        return {"access_granted": True}
    if amount != payload.amount_minor:
        raise HTTPException(409, "Dump access or pricing changed. Refresh and try again.")
    now = datetime.now(timezone.utc)
    prior = _unconfirmed_purchase(db, dump, user.id)
    if prior:
        reconcile_dump_payment(prior)
        if prior.status == "paid":
            db.commit()
            return {"access_granted": True}
    if prior and prior.status == "pending":
        if prior.expires_at <= now:
            raise HTTPException(409, "The previous checkout is still being checked. Try again shortly.")
        if prior.amount_minor != amount:
            raise HTTPException(409, "Wait for the previous checkout to expire before starting at the new price.")
        return {"checkout_url": prior.checkout_url}

    # A webhook may have confirmed the old order after the initial price check.
    if _price(db, dump, user.id) == 0:
        db.commit()
        return {"access_granted": True}
    mode = dump_checkout_mode()
    if mode is None:
        raise HTTPException(503, "Exam dump checkout is unavailable. Live checkout requires Razorpay keys and a webhook secret.")
    if payload.payment_method not in _payment_methods(mode):
        message = "Choose Debit card for Razorpay test checkout." if mode == "test" else "This payment method is not enabled."
        raise HTTPException(422, message)
    check_supported(payload.payment_method, CURRENCY)
    purchase = ExamDumpPurchase(
        id=uuid4(), exam_id=exam_id, user_id=user.id, amount_minor=amount,
        currency=CURRENCY, payment_method=payload.payment_method, status="pending",
        expires_at=now + timedelta(hours=1),
    )
    exam = db.get(m.CertificationExam, exam_id)
    result = from_thread.run(partial(
        create_provider_checkout, purchase, user.email, exam.name, "Exam dump",
        callback_url=f"{settings.oauth_frontend_url}/practice-arena?dump_exam={exam_id}",
        expires_at=purchase.expires_at, for_exam_dump=True,
    ))
    purchase.checkout_url = result["checkout_url"]
    purchase.provider_checkout_id = result["provider_checkout_id"]
    db.add(purchase)
    db.commit()
    return {"checkout_url": purchase.checkout_url}
