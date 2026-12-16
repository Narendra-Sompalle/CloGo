"""A confirmed download purchase remains valid for the certification."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

from fastapi import Response
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models as m
from app.api.routes import exam_dumps
from app.models.exam_dumps import ExamDump, ExamDumpPurchase
from app.services import exam_dumps as dump_payments


def test_verified_payment_unlocks_repeat_downloads_without_checkout(monkeypatch):
    engine = create_engine("sqlite://")
    m.CloudpathUser.__table__.create(engine)
    m.Learner.__table__.create(engine)
    ExamDump.__table__.create(engine)
    ExamDumpPurchase.__table__.create(engine)
    account = m.CloudpathUser(id=uuid4(), email="dump@example.invalid", password_hash="unused")
    with Session(engine) as db:
        original_dump = ExamDump(
            exam_id=uuid4(), credential_id=uuid4(), filename="original.pdf",
            content=b"%PDF-original", free_price_minor=100, premium_price_minor=0,
        )
        updated_dump = ExamDump(
            exam_id=uuid4(), credential_id=original_dump.credential_id, filename="updated.pdf",
            content=b"%PDF-updated", free_price_minor=500, premium_price_minor=0,
        )
        order = ExamDumpPurchase(
            id=uuid4(), exam_id=original_dump.exam_id, user_id=account.id, amount_minor=100,
            currency="INR", payment_method="upi", status="pending",
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            checkout_url="https://example.com/checkout", provider_checkout_id="plink_fixture",
        )
        db.add_all([account, original_dump, updated_dump, order])
        db.commit()
        link = {
            "id": order.provider_checkout_id, "reference_id": str(order.id),
            "status": "paid", "amount": 100, "amount_paid": 100, "currency": "INR",
            "payments": [{"status": "captured", "payment_id": "pay_fixture"}],
        }
        payment = {"id": "pay_fixture", "status": "captured", "amount": 100, "currency": "INR", "method": "upi"}
        calls = []

        class Provider:
            def __init__(self, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                pass

            def get(self, url, **kwargs):
                calls.append(url)
                return SimpleNamespace(
                    raise_for_status=lambda: None,
                    json=lambda: link if "/payment_links/" in url else payment,
                )

        monkeypatch.setattr(dump_payments, "dump_checkout_mode", lambda: "test")
        monkeypatch.setattr(dump_payments.httpx, "Client", Provider)
        monkeypatch.setattr(exam_dumps, "_available_dump", lambda *args, **kwargs: updated_dump)

        result = exam_dumps.confirm_dump_purchase(updated_dump.exam_id, Response(), db, account)
        assert order.status == "paid"
        assert result["amount_minor"] == 0
        assert len(calls) == 2

        for _ in range(2):
            assert exam_dumps.download_dump(updated_dump.exam_id, db, account).body == b"%PDF-updated"
        checkout = exam_dumps.checkout_dump(
            updated_dump.exam_id, exam_dumps.DumpCheckout(payment_method="upi", amount_minor=500), db, account,
        )
        assert checkout == {"access_granted": True}
        assert len(calls) == 2


def test_local_test_checkout_offers_card_without_a_webhook(monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "payment_provider", "razorpay")
    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_test_fixture")
    monkeypatch.setattr(settings, "razorpay_key_secret", "fixture")
    monkeypatch.setattr(settings, "razorpay_webhook_secret", None)
    monkeypatch.setattr(settings, "oauth_frontend_url", "http://localhost:5173")
    monkeypatch.setattr(settings, "payment_supported_methods", "upi,debit_card")
    assert exam_dumps.dump_checkout_mode() == "test"
    assert exam_dumps._payment_methods("test") == ["debit_card"]

    monkeypatch.setattr(settings, "oauth_frontend_url", "https://example.test")
    assert exam_dumps.dump_checkout_mode() is None

    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_live_fixture")
    assert exam_dumps.dump_checkout_mode() is None
    monkeypatch.setattr(settings, "razorpay_webhook_secret", "fixture-webhook")
    assert exam_dumps.dump_checkout_mode() == "live"
    assert exam_dumps._payment_methods("live") == ["upi", "debit_card"]
