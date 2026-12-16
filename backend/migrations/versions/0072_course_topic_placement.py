"""Add lesson and concept placement to course topics."""

import sqlalchemy as sa
from alembic import op

revision = "0072_course_topic_placement"
down_revision = "0071_exam_dumps"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("path_topics", sa.Column("lesson_title", sa.String(200)))
    op.add_column("path_topics", sa.Column("concept_title", sa.String(200)))
    op.create_check_constraint(
        "ck_path_topics_complete_placement",
        "path_topics",
        "(lesson_title IS NULL) = (concept_title IS NULL)",
    )


def downgrade():
    op.drop_constraint("ck_path_topics_complete_placement", "path_topics", type_="check")
    op.drop_column("path_topics", "concept_title")
    op.drop_column("path_topics", "lesson_title")
