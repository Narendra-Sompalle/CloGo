from logging.config import fileConfig
from time import sleep

from alembic import context
from sqlalchemy import text
from sqlalchemy.pool import NullPool

from app import models
from app.core.config import settings
from app.database.base import Base
from app.database.engine import create_database_engine

config = context.config
database_url = settings.migration_database_url or settings.database_url
config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
if config.config_file_name:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata
MIGRATION_LOCK = text("SELECT pg_try_advisory_xact_lock(6724913586154070104)")


def run_migrations_offline():
    context.configure(url=database_url, target_metadata=target_metadata, literal_binds=True,
                      dialect_opts={"paramstyle": "named"}, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    engine = create_database_engine(database_url, poolclass=NullPool)
    while True:
        # Hold the lock on a separate transaction across Alembic autocommit blocks.
        # Release the connection while waiting so the pool can serve the migration.
        with engine.begin() as lock_connection:
            if lock_connection.scalar(MIGRATION_LOCK):
                with engine.connect() as connection:
                    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
                    with context.begin_transaction():
                        context.run_migrations()
                return
        sleep(1)


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
