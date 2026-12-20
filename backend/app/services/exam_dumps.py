"""Publish private PDFs and reconcile their one-time payments."""

import asyncio
from datetime import datetime, timedelta, timezone
import logging
import re
from urllib.parse import urlparse
from uuid import UUID

import httpx

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app import models as m
from app.core.config import settings
from app.services.payments import dump_checkout_mode
from app.models.exam_dumps import ExamDump, ExamDumpPurchase, ExamDumpRefund, GuestExamDumpPurchase, GuestExamDumpRefund
from app.schemas.onboarding import OnboardExamDump
from app.services.mailer import send_branded_email

logger = logging.getLogger(__name__)


def credential_dump(db: Session, credential_id: UUID) -> ExamDump | None:
    return db.scalar(select(ExamDump).where(ExamDump.credential_id == credential_id).limit(1))


def save_dump(
    db: Session, credential: m.Credential, details: OnboardExamDump, content: bytes | None,
    exam_id: UUID | None = None,
) -> ExamDump:
    if content is not None and not content.startswith(b"%PDF-"):
        raise HTTPException(422, "Upload a valid PDF file for the exam dump")

    db.execute(select(m.Credential.id).where(m.Credential.id == credential.id).with_for_update())
    existing = credential_dump(db, credential.id)
    if content is None and existing is None:
        raise HTTPException(422, "Upload a PDF to publish the first dump for this certification")
    if exam_id is None and existing is not None:
        exam_id = existing.exam_id

    provider_id = credential.category.provider_id
    exam_key = f"credential-{credential.id}"
    exam = db.get(m.CertificationExam, exam_id) if exam_id else None
    if exam is None:
        identity = (
            func.lower(m.CertificationExam.exam_code) == credential.code.lower()
            if credential.code else m.CertificationExam.catalog_key == exam_key
        )
        exam = db.scalar(select(m.CertificationExam).where(
            m.CertificationExam.provider_id == provider_id, identity,
        ).order_by(m.CertificationExam.id).limit(1))
    if exam is None and not credential.code:
        # Some legacy provider exams have a name and no exam code or credential key.
        matches = db.scalars(select(m.CertificationExam).where(
            m.CertificationExam.provider_id == provider_id,
            m.CertificationExam.exam_code.is_(None),
            ~m.CertificationExam.catalog_key.startswith("credential-"),
            func.lower(m.CertificationExam.name) == credential.name.lower(),
        ).limit(2)).all()
        if len(matches) == 1:
            exam = matches[0]
    if exam is None:
        exam = m.CertificationExam(
            provider_id=provider_id, exam_code=credential.code, catalog_key=exam_key,
            name=credential.name, level=credential.category.level,
            availability="retired" if credential.status == "retired" else
            "retiring" if credential.status == "retiring" else "available",
        )
        db.add(exam)
        db.flush()

    # Serialize a first publication and any concurrent replacement for this exam.
    db.execute(select(m.CertificationExam.id).where(m.CertificationExam.id == exam.id).with_for_update())
    dump = db.get(ExamDump, exam.id)
    if dump is None:
        dump = ExamDump(exam_id=exam.id, credential_id=credential.id)
        db.add(dump)
    elif dump.credential_id != credential.id:
        raise HTTPException(409, "This practice exam already has a dump for a different certification")
    if content is not None:
        dump.filename = details.filename
        dump.content = content
    dump.free_price_minor = details.free_price_minor
    dump.premium_price_minor = details.premium_price_minor
    return dump


def _confirm_paid(purchase: ExamDumpPurchase | GuestExamDumpPurchase, link: dict, payment: dict) -> None:
    card = payment.get("card")
    method_matches = (
        payment.get("method") == "upi" if purchase.payment_method == "upi" else
        payment.get("method") == "card" and isinstance(card, dict) and card.get("type") == "debit"
    )
    payment_id = payment.get("id")
    if not (
        link.get("id") == purchase.provider_checkout_id
        and link.get("reference_id") == str(purchase.id)
        and link.get("status") == "paid"
        and link.get("amount") == link.get("amount_paid") == payment.get("amount") == purchase.amount_minor
        and link.get("currency") == payment.get("currency") == purchase.currency
        and payment.get("status") == "captured" and method_matches
        and isinstance(payment_id, str) and payment_id
    ):
        raise HTTPException(422, "Payment does not match the saved dump order")
    if purchase.provider_payment_id is None:
        purchase.provider_payment_id = payment_id
        purchase.status = "paid"
    elif purchase.provider_payment_id != payment_id:
        raise HTTPException(409, "Dump order already has a different payment")


def reconcile_dump_payment(purchase: ExamDumpPurchase | GuestExamDumpPurchase) -> None:
    """Check an account's saved payment link if the webhook has not arrived."""
    base_url = settings.razorpay_api_base_url.rstrip("/")
    if dump_checkout_mode() is None or urlparse(base_url).scheme != "https":
        raise HTTPException(503, "Razorpay payment verification is not configured")
    if not re.fullmatch(r"plink_[A-Za-z0-9]{1,60}", purchase.provider_checkout_id):
        raise HTTPException(502, "The saved checkout reference is invalid")
    try:
        with httpx.Client(timeout=8, auth=(settings.razorpay_key_id, settings.razorpay_key_secret)) as client:
            link_response = client.get(f"{base_url}/payment_links/{purchase.provider_checkout_id}")
            link_response.raise_for_status()
            link = link_response.json()
            if link.get("id") != purchase.provider_checkout_id or link.get("reference_id") != str(purchase.id):
                raise ValueError("Provider returned a different payment link")
            if link.get("status") in ("expired", "cancelled"):
                purchase.status = link["status"]
                return
            if link.get("status") != "paid":
                return
            captured = [
                item["payment_id"] for item in (link.get("payments") or [])
                if item.get("status") == "captured" and isinstance(item.get("payment_id"), str)
            ]
            if len(captured) != 1 or not re.fullmatch(r"pay_[A-Za-z0-9]{1,60}", captured[0]):
                return
            payment_response = client.get(f"{base_url}/payments/{captured[0]}", params={"expand[]": "card"})
            payment_response.raise_for_status()
            payment = payment_response.json()
            if not isinstance(payment, dict):
                raise ValueError("Provider did not return a payment object")
    except (httpx.HTTPError, ValueError, AttributeError, TypeError) as exc:
        raise HTTPException(502, "Could not check payment with Razorpay. Try again shortly.") from exc

    if payment.get("id") != captured[0] or payment.get("amount_refunded", 0):
        raise HTTPException(409, "This payment needs review before the PDF can be unlocked")
    _confirm_paid(purchase, link, payment)


def process_dump_event(db: Session, body: dict) -> dict | None:
    entities = body.get("payload") or {}
    link = (entities.get("payment_link") or {}).get("entity") or {}
    payment = (entities.get("payment") or {}).get("entity") or {}
    refund = (entities.get("refund") or {}).get("entity") or {}

    if not link.get("id") and not refund.get("payment_id"):
        return None
    for model, refund_model in ((ExamDumpPurchase, ExamDumpRefund), (GuestExamDumpPurchase, GuestExamDumpRefund)):
        match = model.provider_checkout_id == link["id"] if link.get("id") else model.provider_payment_id == refund["payment_id"]
        purchase = db.scalar(select(model).where(match).with_for_update())
        if purchase is not None:
            break
    else:
        return None

    event = body["event"]
    if event == "payment_link.paid":
        _confirm_paid(purchase, link, payment)
    elif event in ("payment_link.expired", "payment_link.cancelled") and purchase.status == "pending":
        purchase.status = "expired" if event == "payment_link.expired" else "cancelled"
    elif event == "refund.processed" and purchase.status in ("paid", "refunded"):
        refund_id = refund.get("id")
        amount = refund.get("amount")
        if not isinstance(refund_id, str) or not refund_id:
            raise HTTPException(422, "Dump refund is missing its provider reference")
        if db.get(refund_model, refund_id) is None:
            if not (
                refund.get("status") == "processed" and refund.get("currency") == purchase.currency
                and type(amount) is int and 0 < amount <= purchase.amount_minor - purchase.refunded_minor
            ):
                raise HTTPException(422, "Invalid dump refund")
            db.add(refund_model(provider_refund_id=refund_id, purchase_id=purchase.id))
            purchase.refunded_minor += amount
            if purchase.refunded_minor == purchase.amount_minor:
                purchase.status = "refunded"

    db.commit()
    return {"received": True}


def deliver_guest_dump_emails(factory) -> None:
    for _ in range(10):
        with factory() as db:
            now = datetime.now(timezone.utc)
            order = db.scalar(select(GuestExamDumpPurchase).where(
                GuestExamDumpPurchase.status == "paid",
                GuestExamDumpPurchase.email_sent_at.is_(None),
                or_(GuestExamDumpPurchase.email_retry_at.is_(None), GuestExamDumpPurchase.email_retry_at <= now),
            ).order_by(GuestExamDumpPurchase.expires_at).limit(1).with_for_update(skip_locked=True))
            if order is None:
                return
            exam = db.get(m.CertificationExam, order.exam_id)
            name = exam.name if exam else "Your practice exam"
            sent = send_branded_email(
                order.guest_email, None,
                subject=f"Your CloGo PDF for {name}",
                body=f"Your payment for the {name} PDF is confirmed. Use the link below to download it.",
                action_label="Download your PDF",
                action_url=f"{settings.oauth_frontend_url}/practice-arena#dump-download={order.guest_download_token}",
                footer="Keep this email so you can download your purchase again.",
            )
            if sent:
                order.email_sent_at = now
            else:
                order.email_retry_at = now + timedelta(minutes=10)
            db.commit()


async def run_guest_dump_delivery(factory) -> None:
    while True:
        try:
            await asyncio.to_thread(deliver_guest_dump_emails, factory)
        except Exception as error:
            logger.warning("Guest PDF email delivery failed (%s)", type(error).__name__)
        await asyncio.sleep(10)
