#!/usr/bin/env bash
set -euo pipefail

# Boot a QNX 8.0 QEMU image locally on macOS (Apple Silicon / Intel)
# so a low-RAM Ubuntu build server never needs to run a VM.
#
# Inside QEMU user-mode networking (-netdev user), the Mac host running
# NeuralGuard host-engine on 127.0.0.1:9100 is reachable from QNX at:
#   10.0.2.2:9100

ARCH="${1:-}"
IMAGE_PATH="${2:-}"

if [[ -z "${ARCH}" || -z "${IMAGE_PATH}" ]]; then
  echo "Usage: $0 <x86_64|aarch64le> <path-to-qnx-image>" >&2
  echo "Example: $0 x86_64 ~/Downloads/qnx8-qemu/output/disk-qemu.vmdk" >&2
  exit 1
fi

if [[ ! -e "${IMAGE_PATH}" ]]; then
  echo "ERROR: QNX image not found: ${IMAGE_PATH}" >&2
  exit 1
fi

if [[ "${ARCH}" == "x86_64" ]]; then
  exec qemu-system-x86_64 \
    -m 512M \
    -smp 2 \
    -nographic \
    -drive "file=${IMAGE_PATH},if=ide,index=0" \
    -netdev user,id=net0,hostfwd=tcp::2222-:22 \
    -device e1000,netdev=net0
elif [[ "${ARCH}" == "aarch64le" ]]; then
  exec qemu-system-aarch64 \
    -M virt \
    -cpu cortex-a72 \
    -m 512M \
    -smp 2 \
    -nographic \
    -kernel "${IMAGE_PATH}" \
    -netdev user,id=net0,hostfwd=tcp::2222-:22 \
    -device virtio-net-device,netdev=net0
else
  echo "Unsupported ARCH '${ARCH}'. Use x86_64 or aarch64le." >&2
  exit 1
fi
