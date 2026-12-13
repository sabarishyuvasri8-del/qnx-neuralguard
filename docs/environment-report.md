# QNX NeuralGuard — Milestone 1: Environment Discovery & Technical Feasibility Report

**Inspection Date:** 2026-12-07  
**Workspace:** `/Users/sabarish/Downloads/QNX`  
**Status:** Milestone 1 Complete — **QNX SDP 8.0 Not Installed (Blocker for Target Compilation & Execution)**

---

## 1. Executive Summary

The local development machine is an **Apple M4 (`arm64`) MacBook Air running macOS 27.2.1** with 16 GiB RAM and 41 GiB free disk space. The host environment has strong tooling for the **Python host engine** (`Python 3.10.0` / `3.14.3`, `uv 0.12.18`), **React/TypeScript dashboard** (`Node.js v25.6.1`, `npm 11.19.0`), and **local target emulation** (`QEMU 11.1.1` with both `qemu-system-aarch64` supporting `hvf`/`tcg` and `qemu-system-x86_64` supporting `tcg`, plus `Docker Desktop 4.99.0` and `Rosetta 2`).

However, **QNX Software Development Platform (SDP) 8.0 is not installed on this machine**, and no QNX licenses, cross-compilers (`qcc`), or QNX QEMU images are present. Furthermore, per BlackBerry QNX documentation, **SDP 8.0 host tools natively support only x86_64 Linux (Ubuntu/RHEL) and x86_64 Windows — macOS ARM64 is not a supported native host**.

Accordingly:
- **Host-side components** (telemetry collector, deterministic deadline/statistics engine, anomaly detector, diagnostic assistant, deterministic synthetic simulator, and React/TypeScript dashboard) are **100% feasible locally** today.
- **Genuine QNX 8.0 agent compilation and QEMU execution** require provisioning QNX SDP 8.0 inside an **x86_64 Linux container/VM** (e.g., Docker Desktop `linux/amd64` with Rosetta 2 emulation, or an external x86_64 Linux/Windows build host) with a valid **myQNX / QNX Everywhere** license, and booting the resulting QNX 8.0 image locally in QEMU (`qemu-system-aarch64` or `qemu-system-x86_64`) or deploying to supported hardware (e.g., Raspberry Pi 4/5).

---

## 2. Observed Machine & Toolchain Inventory

### 2.1 Operating System, Hardware & Storage
| Component | Observed Value | Source Command |
| :--- | :--- | :--- |
| CPU | `Apple M4` (`arm64`, 10 cores) | `sysctl -n machdep.cpu.brand_string hw.ncpu` |
| Memory | `17,179,869,184` bytes (`16 GiB`) | `sysctl -n hw.memsize` |
| OS & Kernel | `macOS 27.2.1` (`Build 26B131`), Darwin `27.2.0` (`RELEASE_ARM64_T8132 arm64`) | `sw_vers`, `uname -a` |
| Rosetta 2 (`x86_64` translation) | Available (`x86_64`) | `arch -x86_64 /usr/bin/uname -m` |
| Disk Space (`/System/Volumes/Data`) | `228Gi` total, `161Gi` used, `41Gi` available (`80%` used) | `df -h .` |
| Workspace State | `/Users/sabarish/Downloads/QNX` is empty; not a Git repo | `ls -la`, `git status` |

### 2.2 Compilers & Build Tooling
| Tool | Status | Observed Version / Path | Notes |
| :--- | :--- | :--- | :--- |
| Apple Clang (`clang`, `clang++`, `gcc`) | Installed | `Apple clang version 21.0.0` (`arm64-apple-darwin27.2.0`) | Produces macOS Mach-O binaries only; **cannot** compile QNX ELF binaries. |
| Xcode Command Line Tools | Installed | `27.0.0.0.1788430756` | `/Library/Developer/CommandLineTools/usr/bin` |
| GNU Make | Installed | `GNU Make 3.81` (`/usr/bin/make`) | Present |
| Git | Installed | `git version 2.53.0` (`/opt/homebrew/bin/git`) | Present |
| CMake | **Missing** | `cmake not found` | Needed for host C unit tests / QNX CMake toolchain builds (`brew install cmake` or inside Linux container). |
| Ninja | **Missing** | `ninja not found` | Optional build generator |

### 2.3 Python & ML Ecosystem
| Tool / Runtime | Status | Observed Version / Path |
| :--- | :--- | :--- |
| Python (default in `PATH`) | Installed | `Python 3.10.0` (`/Library/Frameworks/Python.framework/Versions/3.10/bin/python3`) |
| Python 3.14 | Installed | `3.14.0` (Framework), `3.14.3` (`/opt/homebrew/bin/python3`) |
| `uv` | Installed | `uv 0.12.18` (`/Users/sabarish/.local/bin/uv`) |
| Existing scientific Python pkgs (Py 3.10) | Installed | `numpy 1.26.4`, `scipy 1.12.0`, `scikit-learn 1.7.2`, `torch 2.14.0`, `httpx 0.28.1`, `websockets 16.1.1`, `PyYAML 6.0.3`, `hypothesis 6.168.5` |
| Host Engine / API / Test deps | **Missing** | `fastapi`, `uvicorn`, `pydantic`, `pytest` (will be installed in project-local `.venv` via `uv`). |
| Optional `jax` | **Missing** | Not installed; core product must not depend on JAX. |

### 2.4 Frontend Toolchain
| Tool | Status | Observed Version / Path |
| :--- | :--- | :--- |
| Node.js | Installed | `v25.6.1` (`/opt/homebrew/bin/node`) |
| npm | Installed | `11.19.0` (`/opt/homebrew/bin/npm`) |
| pnpm / yarn | Not installed | Use `npm` cleanly |

### 2.5 Virtualization & QEMU
| Tool | Status | Observed Version / Accelerators |
| :--- | :--- | :--- |
| `qemu-system-aarch64` | Installed | `QEMU emulator version 11.1.1` (`/opt/homebrew/bin/qemu-system-aarch64`); Accelerators: **`hvf`**, `tcg` |
| `qemu-system-x86_64` | Installed | `QEMU emulator version 11.1.1` (`/opt/homebrew/bin/qemu-system-x86_64`); Accelerators: **`tcg`** |
| Docker Desktop | Installed (Stopped) | `Docker version 29.9.3` (Desktop `4.99.0`); daemon is currently stopped (`docker.sock` missing). |
| UTM / VMware / VirtualBox / Parallels | Not installed | N/A |

---

## 3. QNX SDP 8.0 Verification Results

Exhaustive checks confirmed that **no QNX SDK, toolchain, license, or target image is currently installed**:

1. **Environment variables:** `QNX_HOST`, `QNX_TARGET`, `QNX_CONFIGURATION` are unset.
2. **Toolchain binaries in `PATH`:** `qcc`, `mkifs`, `qnx-ifs`, `ntoaarch64-gcc`, `ntox86_64-gcc` all returned `not found`.
3. **Standard & user directories:** `~/.qnx`, `~/qnx*`, `/opt/qnx*`, `/Applications/*qnx*`, `/Users/Shared`, and `/Volumes` contain no QNX installations, installers, or license files.
4. **Disk/Spotlight image search:** No `.ifs`, `.qcow2`, `.vmdk`, `.img`, or QNX Quick Start archives (`com.qnx.qnx800.quickstart.qemu`) exist in `~/Downloads`, `~/Documents`, or `~/Desktop`.

---

## 4. Technical Feasibility & Risk Assessment

### 4.1 Critical Constraints & Architecture Implications
1. **macOS `arm64` cannot run QNX SDP 8.0 host tools natively:**
   - BlackBerry QNX SDP 8.0 officially supports x86_64 Linux (e.g., Ubuntu 22.04/24.04, RHEL) and x86_64 Windows (10/11).
   - **Verified mitigation path on this Mac:**
     - **Option A (Recommended local path):** Start Docker Desktop (`4.99.0`), run an `ubuntu:22.04` / `ubuntu:24.04` container with `--platform linux/amd64` (via Rosetta 2 x86_64 emulation), install QNX SDP 8.0 + QNX Everywhere license inside the Linux environment, cross-compile `qnx-agent` with `qcc`, and build/extract a QNX 8.0 QEMU image (`mkqnximage --type=qemu --arch=aarch64le` or `x86_64`, or `com.qnx.qnx800.quickstart.qemu`). Then boot the QNX 8.0 target directly on macOS using `qemu-system-aarch64` (with `hvf` acceleration if supported by the BSP/image, or `tcg`) or `qemu-system-x86_64` (`tcg`), forwarding TCP telemetry to the host engine on macOS.
     - **Option B:** Cross-compile and run QNX 8.0 on an external x86_64 Linux/Windows host (or physical QNX 8.0 target such as Raspberry Pi 4/5 with QSTI), streaming telemetry over TCP to the host engine on macOS.
2. **Disk Space Budget (`41 GiB` available):**
   - Full QNX SDP 8.0 + QEMU Quick Start image + Docker `linux/amd64` build container + Python `.venv` + Node `node_modules` will require roughly **12–20 GiB**. Keep Docker images lean and avoid unnecessary heavy dependencies (e.g., do not install GPU CUDA/JAX blobs unless explicitly requested).
3. **Strict Anti-Fake Rule:**
   - Because SDP 8.0 is not yet present, QNX-specific system headers (`<sys/neutrino.h>`, `<sys/procfs.h>`, `<sys/syspage.h>`, `<time.h>` Neutrino extensions, etc.) **cannot** be inspected locally yet.
   - We will **not** fabricate QNX APIs, claim QNX builds pass using Apple Clang, or mix synthetic simulator data with real QNX telemetry.

### 4.2 Feasibility Matrix by Component

| Component | Local Feasibility Now | Dependency / Blocker |
| :--- | :--- | :--- |
| **Telemetry Schema & Protocol** (`v1` JSON over framed TCP / NDJSON) | **Ready** | None |
| **Host Collector, Storage (SQLite), & Statistical/ML Anomaly Engine** (Python) | **Ready** | Create project `.venv` with `uv` (`fastapi`, `uvicorn`, `pydantic`, `pytest`) |
| **Deterministic Simulator** (Scenarios A–H, clearly labeled `source_kind: "synthetic"`) | **Ready** | None |
| **Explainable Diagnostic Engine** (non-generative primary + optional LLM adapter) | **Ready** | None |
| **Engineering Dashboard** (React + TypeScript + Vite + Tailwind) | **Ready** | Install npm dependencies in `dashboard/` |
| **QNX 8.0 Target Agent (`qnx-agent`) & Real Workload Binaries** | **Blocked on SDP 8.0** | Needs QNX SDP 8.0 toolchain (`qcc`) + header inspection + myQNX license |
| **QNX 8.0 QEMU Execution & End-to-End Hardware/VM Telemetry Verification** | **Blocked on SDP 8.0 / QSTI** | Needs `com.qnx.qnx800.quickstart.qemu` or `mkqnximage` output |

---

## 5. Recommended Path Forward (Incremental Execution)

1. **QNX SDP 8.0 Access Setup (User Action Needed for Target Compilation):**
   - Obtain/confirm a **myQNX / QNX Everywhere** account and license (free for non-commercial prototyping on `qnx.com`), and choose how SDP 8.0 will be accessed:
     - Install in a local `--platform linux/amd64` Ubuntu container via Docker Desktop (recommended on Apple Silicon), **or**
     - Provide access to an x86_64 Linux/Windows host / physical Raspberry Pi target with SDP 8.0 installed.
2. **Parallel Engineering While SDP 8.0 Is Provisioned (Milestones 2 & 3):**
   - **Milestone 2:** Write architecture specs, module contracts, versioned telemetry protocol specification (`docs/telemetry-schema.md`), QNX API verification checklist (`docs/qnx-integration.md`), and security/limitations baselines.
   - **Milestone 3:** Build and thoroughly test the Python `host-engine` (TCP telemetry collector, strict schema validator, SQLite time-series store, deterministic deadline analyzer, explainable statistical anomaly detector, non-generative diagnostic engine, and synthetic Scenarios A–H simulator) — verifying core ingestion, deadline math, and anomaly detection with `pytest` before touching the frontend.
   - **Milestone 4 & 5 (once QNX SDP 8.0 is available):** Inspect actual QNX 8.0 headers (`<sys/neutrino.h>`, `<sys/procfs.h>`, etc.) inside the SDP environment, implement `qnx-agent` in C/C++, compile with `qcc`, boot QNX 8.0 in QEMU, run real periodic workloads, and capture authentic telemetry + deadline violation evidence into `host-engine`.
   - **Milestone 6–9:** Complete the polished React/TypeScript control-room dashboard, run overhead benchmarks and fault-injection tests, and prepare the 3-minute demonstration.
