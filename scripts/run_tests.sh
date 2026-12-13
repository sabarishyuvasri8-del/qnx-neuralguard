#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_PYTEST="${ROOT_DIR}/host-engine/.venv/bin/pytest"

if [[ ! -x "${VENV_PYTEST}" ]]; then
  echo "Error: pytest not found at ${VENV_PYTEST}" >&2
  exit 1
fi

export PYTHONPATH="${ROOT_DIR}/host-engine:${ROOT_DIR}:${PYTHONPATH:-}"
"${VENV_PYTEST}" -v "${ROOT_DIR}/host-engine/tests"

if [[ -d "${ROOT_DIR}/dashboard/node_modules" ]]; then
  (cd "${ROOT_DIR}/dashboard" && npm test && npm run build)
fi
