"""A confirmed download purchase remains valid for the certification."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

from fastapi import Response
from sqlalchemy import create_engine, select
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


def test_guest_checkout_verifies_payment_downloads_and_emails_once(db_factory, monkeypatch):
    from fastapi.testclient import TestClient
    from app.core.config import settings
    from app.database.session import get_db
    from app.main import create_app

    monkeypatch.setattr(settings, "public_writes_enabled", True)
    monkeypatch.setattr(settings, "payment_supported_methods", "debit_card")
    monkeypatch.setattr(settings, "oauth_frontend_url", "http://localhost:5173")
    monkeypatch.setattr(exam_dumps, "dump_checkout_mode", lambda: "test")
    monkeypatch.setattr(exam_dumps, "email_delivery_configured", lambda: True)
    with db_factory() as db:
        provider = m.Provider(id="dump", slug="dump", name="Cloud")
        category = m.CredentialCategory(provider_id=provider.id, area="Cloud", level="Beginner", position=0)
        exam = m.CertificationExam(provider_id=provider.id, exam_code="DEMO", name="Practice PDF", level="Beginner")
        db.add_all([provider, category, exam])
        db.flush()
        credential = m.Credential(category_id=category.id, code="DEMO", name="Practice PDF", position=0)
        db.add(credential)
        db.flush()
        db.add(ExamDump(exam_id=exam.id, credential_id=credential.id, filename="practice.pdf", content=b"%PDF-test",
                       free_price_minor=300, premium_price_minor=200))
        db.commit()
        exam_id = exam.id

    provider_calls = []
    messages = []

    async def make_checkout(order, email, exam, product, **kwargs):
        provider_calls.append((order.amount_minor, email, kwargs["callback_url"]))
        return {"checkout_url": "https://rzp.io/test", "provider_checkout_id": "plink_test"}

    def check_payment(order):
        link = {"id": "plink_test", "reference_id": str(order.id), "status": "paid", "amount": 300,
                "amount_paid": 300, "currency": "INR"}
        payment = {"id": "pay_test", "status": "captured", "amount": 300, "currency": "INR",
                   "method": "card", "card": {"type": "debit"}}
        dump_payments._confirm_paid(order, link, payment)

    def send_mail(email, display_name, **kwargs):
        messages.append((email, kwargs["action_url"]))
        return True

    monkeypatch.setattr(exam_dumps, "create_provider_checkout", make_checkout)
    monkeypatch.setattr(dump_payments, "send_branded_email", send_mail)
    app = create_app()

    def test_db():
        with db_factory() as db:
            yield db

    app.dependency_overrides[get_db] = test_db
    args = {"base_url": "http://127.0.0.1:5173", "headers": {"Origin": "http://127.0.0.1:5173"}}
    browser, other_browser = TestClient(app, **args), TestClient(app, **args)
    base = f"/api/v1/public/exams/{exam_id}/dump"
    assert browser.get(base).json()["amount_minor"] == 300
    assert browser.get(f"{base}/download").status_code == 403
    payload = {"payment_method": "debit_card", "amount_minor": 300, "email": "Guest@example.test"}
    assert browser.post(f"{base}/checkout", json={**payload, "amount_minor": 100}).status_code == 409
    assert browser.post(f"{base}/checkout", json=payload).json() == {"checkout_url": "https://rzp.io/test"}
    assert provider_calls == [(300, "guest@example.test", f"http://127.0.0.1:5173/practice-arena?dump_exam={exam_id}&guest_dump=1")]
    dump_payments.deliver_guest_dump_emails(db_factory)
    assert not messages
    assert other_browser.get(f"{base}/download").status_code == 403

    monkeypatch.setattr(exam_dumps, "reconcile_dump_payment", check_payment)
    assert browser.post(f"{base}/confirm").json()["amount_minor"] == 0
    assert browser.get(f"{base}/download").content == b"%PDF-test"
    assert other_browser.get(f"{base}/download").status_code == 403
    dump_payments.deliver_guest_dump_emails(db_factory)
    dump_payments.deliver_guest_dump_emails(db_factory)
    assert len(messages) == 1
    email, url = messages[0]
    assert email == "guest@example.test"
    token = url.split("#dump-download=")[1]
    download = "/api/v1/public/purchased-dump/download"
    headers = {"Authorization": f"Bearer {token}"}
    assert other_browser.get(download, headers=headers).content == b"%PDF-test"

    with db_factory() as db:
        order = db.scalar(select(m.GuestExamDumpPurchase).where(m.GuestExamDumpPurchase.provider_payment_id == "pay_test"))
        assert order.guest_email == "guest@example.test" and order.email_sent_at is not None
        dump_payments.process_dump_event(db, {"event": "refund.processed", "payload": {"refund": {"entity": {
            "id": "rfnd_test", "payment_id": "pay_test", "status": "processed", "amount": 300, "currency": "INR",
        }}}})
    assert other_browser.get(download, headers=headers).status_code == 404
    assert browser.get(f"{base}/download").status_code == 403
