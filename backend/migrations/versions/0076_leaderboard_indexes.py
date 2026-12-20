"""Index dated and course-specific leaderboard earnings."""

from alembic import op
import sqlalchemy as sa

revision = '0076_leaderboard_indexes'
down_revision = '0075_guest_practice_and_dumps'
branch_labels = None
depends_on = None

TABLE = 'coin_transactions'
EARNED_XP = 'currency_version = 2 AND earned_delta > 0'
INDEXES = (
    ('ix_coin_transactions_daily_earnings', ['created_at', 'learner_id'], EARNED_XP),
    ('ix_coin_transactions_course_earnings', ['course_id', 'created_at', 'learner_id'],
     f'{EARNED_XP} AND course_id IS NOT NULL'),
)


def upgrade():
    context = op.get_context()
    with context.autocommit_block():
        for name, columns, predicate in INDEXES:
            if not context.as_sql:
                valid = op.get_bind().scalar(sa.text(
                    'SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass(:name)'
                ), {'name': name})
                # An interrupted concurrent build can leave an invalid index.
                if valid is False:
                    op.drop_index(name, table_name=TABLE, postgresql_concurrently=True)
            op.create_index(name, TABLE, columns, if_not_exists=True, postgresql_concurrently=True,
                            postgresql_include=['earned_delta'], postgresql_where=sa.text(predicate))


def downgrade():
    with op.get_context().autocommit_block():
        for name, _, _ in reversed(INDEXES):
            op.drop_index(name, table_name=TABLE, if_exists=True, postgresql_concurrently=True)
