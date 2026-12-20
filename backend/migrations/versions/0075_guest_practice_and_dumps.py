"""Allow guest practice attempts and email-based PDF purchases."""

import sqlalchemy as sa
from alembic import op

revision = "0075_guest_practice_and_dumps"
down_revision = "0074_guest_preview_usage"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column("practice_test_attempts", "learner_id", existing_type=sa.Uuid(), nullable=True)
    op.add_column("practice_test_attempts", sa.Column("guest_network_key", sa.String(64)))
    op.add_column("practice_test_attempts", sa.Column("guest_browser_key", sa.String(64)))
    for column in ("guest_network_key", "guest_browser_key"):
        op.create_unique_constraint(f"uq_practice_attempts_{column}", "practice_test_attempts", [column])
    op.create_check_constraint("ck_practice_attempt_owner", "practice_test_attempts",
        "(learner_id IS NOT NULL AND guest_network_key IS NULL AND guest_browser_key IS NULL) OR "
        "(learner_id IS NULL AND guest_network_key IS NOT NULL AND guest_browser_key IS NOT NULL AND mode = 'exam')")
    op.alter_column("exam_sessions", "learner_id", existing_type=sa.Uuid(), nullable=True)

    op.create_table(
        "guest_exam_dump_purchases",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("exam_id", sa.Uuid(), sa.ForeignKey("certification_exams.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("guest_email", sa.String(254), nullable=False),
        sa.Column("guest_browser_key", sa.String(64), nullable=False, index=True),
        sa.Column("guest_download_token", sa.String(43), nullable=False, unique=True),
        sa.Column("email_sent_at", sa.DateTime(timezone=True)),
        sa.Column("email_retry_at", sa.DateTime(timezone=True)),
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
        "guest_exam_dump_refunds",
        sa.Column("provider_refund_id", sa.Text(), primary_key=True),
        sa.Column("purchase_id", sa.Uuid(), sa.ForeignKey("guest_exam_dump_purchases.id", ondelete="CASCADE"), nullable=False),
    )


def downgrade():
    op.execute("DELETE FROM exam_sessions WHERE learner_id IS NULL")
    op.execute("DELETE FROM practice_test_attempts WHERE learner_id IS NULL")
    op.alter_column("exam_sessions", "learner_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_constraint("ck_practice_attempt_owner", "practice_test_attempts", type_="check")
    for column in ("guest_network_key", "guest_browser_key"):
        op.drop_constraint(f"uq_practice_attempts_{column}", "practice_test_attempts", type_="unique")
        op.drop_column("practice_test_attempts", column)
    op.alter_column("practice_test_attempts", "learner_id", existing_type=sa.Uuid(), nullable=False)

    op.drop_table("guest_exam_dump_refunds")
    op.drop_table("guest_exam_dump_purchases")
