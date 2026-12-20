"""Track the two guest AI questions across requests and workers."""

import sqlalchemy as sa
from alembic import op

revision = "0074_guest_preview_usage"
down_revision = "0073_free_ai_reading_limit"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "guest_preview_usage",
        sa.Column("network_key", sa.String(64), primary_key=True),
        sa.Column("questions_used", sa.Integer(), nullable=False),
        sa.CheckConstraint("questions_used BETWEEN 1 AND 2", name="ck_guest_preview_questions_used"),
    )


def downgrade():
    op.drop_table("guest_preview_usage")
