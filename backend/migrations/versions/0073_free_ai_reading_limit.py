"""Set the Free daily AI reading default to 1,000 tokens."""

import sqlalchemy as sa
from alembic import op

revision = "0073_free_ai_reading_limit"
down_revision = "0072_course_topic_placement"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column(
        "ai_usage_periods", "included_token_limit",
        existing_type=sa.BigInteger(), existing_nullable=False, server_default="1000",
    )


def downgrade():
    op.alter_column(
        "ai_usage_periods", "included_token_limit",
        existing_type=sa.BigInteger(), existing_nullable=False, server_default="10000",
    )
