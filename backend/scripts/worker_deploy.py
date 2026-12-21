"""Stage Worker sources separately from Docker's requirements.txt."""

import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def main() -> int:
    backend = Path(__file__).resolve().parents[1]
    with TemporaryDirectory(prefix="clogo-worker-") as directory:
        stage = Path(directory)
        for filename in ("worker.py", "wrangler.jsonc", "pyproject.toml"):
            shutil.copy2(backend / filename, stage / filename)
        for dotenv in backend.glob(".dev.vars*"):
            if dotenv.is_file():
                shutil.copy2(dotenv, stage / dotenv.name)
        shutil.copytree(
            backend / "app", stage / "app",
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        arguments = sys.argv[1:]
        if arguments and arguments[0] in {"dev", "deploy", "versions"}:
            subprocess.run(["pywrangler", "sync"], cwd=stage, check=True)
            # Wrangler includes Python files under the entry point, including
            # pywrangler's temporary interpreter environments.
            shutil.rmtree(stage / ".venv-workers")
            return subprocess.call(["npx", "--yes", "wrangler", *arguments], cwd=stage)
        return subprocess.call(["pywrangler", *arguments], cwd=stage)


if __name__ == "__main__":
    raise SystemExit(main())
