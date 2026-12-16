"""Add private exam dumps and one-time purchases."""

import sqlalchemy as sa
from alembic import op

revision = "0071_exam_dumps"
down_revision = "0070_course_asset_content"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "exam_dumps",
        sa.Column("exam_id", sa.Uuid(), sa.ForeignKey("certification_exams.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("credential_id", sa.Uuid(), sa.ForeignKey("credentials.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.Column("free_price_minor", sa.Integer(), nullable=False),
        sa.Column("premium_price_minor", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "premium_price_minor >= 0 AND (free_price_minor > premium_price_minor OR "
            "(free_price_minor = 0 AND premium_price_minor = 0))"
        ),
    )
    op.create_table(
        "exam_dump_purchases",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("exam_id", sa.Uuid(), sa.ForeignKey("certification_exams.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("payment_method", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("checkout_url", sa.Text(), nullable=False),
        sa.Column("provider_checkout_id", sa.Text(), unique=True, nullable=False),
        sa.Column("provider_payment_id", sa.Text(), unique=True),
        sa.Column("refunded_minor", sa.Integer(), nullable=False),
    )
    op.create_table(
        "exam_dump_refunds",
        sa.Column("provider_refund_id", sa.Text(), primary_key=True),
        sa.Column("purchase_id", sa.Uuid(), sa.ForeignKey("exam_dump_purchases.id", ondelete="CASCADE"), nullable=False),
    )


def downgrade():
    op.drop_table("exam_dump_refunds")
    op.drop_table("exam_dump_purchases")
    op.drop_table("exam_dumps")
