"""Private certification PDFs and account purchases."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, LargeBinary, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.base import uid


class ExamDump(Base):
    __tablename__ = "exam_dumps"

    exam_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("certification_exams.id", ondelete="CASCADE"), primary_key=True)
    credential_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("credentials.id", ondelete="CASCADE"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    free_price_minor: Mapped[int]
    premium_price_minor: Mapped[int]


class ExamDumpPurchase(Base):
    __tablename__ = "exam_dump_purchases"

    id = uid()
    exam_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("certification_exams.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    amount_minor: Mapped[int]
    currency: Mapped[str] = mapped_column(String(3))
    payment_method: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    checkout_url: Mapped[str] = mapped_column(Text)
    provider_checkout_id: Mapped[str] = mapped_column(Text, unique=True)
    provider_payment_id: Mapped[str | None] = mapped_column(Text, unique=True)
    refunded_minor: Mapped[int] = mapped_column(default=0)


class ExamDumpRefund(Base):
    __tablename__ = "exam_dump_refunds"

    provider_refund_id: Mapped[str] = mapped_column(Text, primary_key=True)
    purchase_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exam_dump_purchases.id", ondelete="CASCADE"))
