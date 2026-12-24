"""Apply the migrations bundled with the API."""

import logging
from pathlib import Path

from alembic import command
from alembic.config import Config


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s [%(name)s] %(message)s")
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[2] / "migrations"))
    command.upgrade(config, "head")


if __name__ == "__main__":
    main()
