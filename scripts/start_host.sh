#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_PY="${ROOT_DIR}/host-engine/.venv/bin/python"

if [[ ! -x "${VENV_PY}" ]]; then
  echo "Error: host-engine virtualenv not found at ${VENV_PY}" >&2
  exit 1
fi

export PYTHONPATH="${ROOT_DIR}/host-engine:${ROOT_DIR}:${PYTHONPATH:-}"
cd "${ROOT_DIR}"

exec "${VENV_PY}" -m uvicorn neuralguard.api.app:app \
  --host "${NEURALGUARD_API_HOST:-127.0.0.1}" \
  --port "${NEURALGUARD_API_PORT:-8080}"
