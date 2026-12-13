#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCH="${1:-x86_64}"

if [[ "${ARCH}" != "x86_64" && "${ARCH}" != "aarch64le" ]]; then
  echo "Usage: $0 [x86_64|aarch64le]" >&2
  exit 1
fi

if [[ -z "${QNX_HOST:-}" || -z "${QNX_TARGET:-}" ]]; then
  echo "ERROR: QNX SDP 8.0 environment is not configured (QNX_HOST / QNX_TARGET unset)." >&2
  echo "Resolution:" >&2
  echo "  1. Run on an officially supported x86-64 Linux (Ubuntu 22.04/24.04 or RHEL 9) or Windows x86-64 host." >&2
  echo "  2. Install QNX SDP 8.0 via QNX Software Center with a valid myQNX / QNX Everywhere license." >&2
  echo "  3. Source the SDK environment: source ~/qnx800/qnxsdp-env.sh" >&2
  echo "  4. Re-run: $0 ${ARCH}" >&2
  exit 2
fi

if ! command -v qcc >/dev/null 2>&1; then
  echo "ERROR: qcc compiler driver not found in PATH even though QNX_HOST=${QNX_HOST}." >&2
  exit 2
fi

TOOLCHAIN="${ROOT_DIR}/qnx-agent/cmake/qnx-${ARCH}.toolchain.cmake"
BUILD_DIR="${ROOT_DIR}/qnx-agent/build-qnx-${ARCH}"

cmake -S "${ROOT_DIR}/qnx-agent" -B "${BUILD_DIR}" \
  -DCMAKE_TOOLCHAIN_FILE="${TOOLCHAIN}" \
  -DCMAKE_BUILD_TYPE=Release \
  -DNG_BUILD_HOST_TESTS=OFF

cmake --build "${BUILD_DIR}"
echo "QNX ${ARCH} build succeeded: ${BUILD_DIR}/neuralguard_agent"
