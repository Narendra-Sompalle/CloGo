#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Created .env from .env.example."
fi

if ! command -v uv >/dev/null 2>&1; then
  echo "Install uv and Python 3.13 or newer, then rerun this script." >&2
  exit 1
fi

# Keep older development environments available while moving to Python 3.13+.
if [[ -z "${UV_PROJECT_ENVIRONMENT:-}" && -x .venv/bin/python ]] &&
    ! .venv/bin/python -c 'import sys; raise SystemExit(sys.version_info < (3, 13))'; then
  export UV_PROJECT_ENVIRONMENT=".venv-dev"
  echo "Using $UV_PROJECT_ENVIRONMENT because .venv has an older Python."
fi

uv_options=(--locked --no-dev --extra server)
if [[ -n "${PYTHON_BIN:-}" ]]; then
  uv_options+=(--python "$PYTHON_BIN")
fi

if [[ "${USE_DOCKER_DB:-0}" == "1" ]]; then
  docker compose up -d --wait db
fi

uv run "${uv_options[@]}" python -m alembic upgrade head
dev_port="${PORT:-8000}"
echo "Starting API at http://127.0.0.1:$dev_port (docs: /docs)."
exec uv run "${uv_options[@]}" python -m uvicorn app.main:app --host 127.0.0.1 --port "$dev_port"
