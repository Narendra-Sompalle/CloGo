"""Prepare the Python source directory used by Wrangler's custom build."""

import shutil
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def stage_sources() -> None:
    # Wrangler discovers Python files below the entry point's directory. Keep
    # installed virtual environments and local files outside that directory.
    stage = BACKEND / ".wrangler" / "worker-src"
    stage.mkdir(parents=True, exist_ok=True)
    if (stage / "app").exists():
        shutil.rmtree(stage / "app")
    shutil.copytree(
        BACKEND / "app",
        stage / "app",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    shutil.copy2(BACKEND / "worker.py", stage / "worker.py")


def main() -> int:
    if sys.argv[1:] == ["--stage"]:
        stage_sources()
        return 0
    # Keep existing CI settings usable while Wrangler takes over staging.
    return subprocess.call(["pywrangler", *sys.argv[1:]], cwd=BACKEND)


if __name__ == "__main__":
    raise SystemExit(main())
