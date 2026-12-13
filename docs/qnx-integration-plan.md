# QNX NeuralGuard — Milestone 4: QNX 8.0 Integration Plan & Prerequisites

**Status:** Plan & Agent Core Ready — **QNX `qcc` Compilation & Target Execution Pending SDP 8.0 Access**

---

## 1. Required SDK, Licensing, Host OS & Target Architecture Prerequisites

### 1.1 Licensing & Account Requirements
1. **myQNX Account:** Required to download and activate QNX Software Development Platform (SDP) 8.0.
2. **QNX SDP 8.0 License:**
   - **QNX Everywhere** (free non-commercial license for students, hobbyists, and prototypers via `qnx.com`), **or** a commercial/academic SDP 8.0 seat license.
3. **CLI Activation & Verification (on Linux build host):**
   - `qnxsoftwarecenter_clt -activateAll` (or `-addLicenseKey <key>`)
   - `source ~/qnx800/qnxsdp-env.sh`
   - `qlicense -info -prodType 12` (confirms active SDP 8.0 license)

### 1.2 Officially Supported Development Host
Per BlackBerry QNX SDP 8.0 System Requirements:
- **Ubuntu Desktop 24.04 LTS (64-bit `x86_64`)** *(recommended)*
- **Ubuntu Desktop 22.04 LTS (64-bit `x86_64`)**
- **Red Hat Enterprise Linux 9 (64-bit `x86_64`)**
- **Windows 10 / 11 (64-bit `x86_64`)**
- *Note:* Apple Silicon macOS is **not** a native SDP 8.0 host, and Docker `--platform linux/amd64` under Rosetta 2 is **not** officially supported.

### 1.3 Required SDK Packages, Files & Tools
- **Core SDP 8.0 Toolchain (`~/qnx800/`):**
  - `$QNX_HOST/usr/bin/qcc` and `q++` (GCC 12-based QNX compiler driver)
  - `$QNX_HOST/usr/bin/mkqnximage` (QEMU image builder)
  - `qnxsdp-env.sh`
- **Target Sysroots & Headers (`$QNX_TARGET/<arch>/`):**
  - `x86_64` (`$QNX_TARGET/x86_64/usr/include/...`) and/or `aarch64le` (`$QNX_TARGET/aarch64le/usr/include/...`)
  - Headers to inspect **prior** to enabling `/proc` and syspage probes:
    - `<time.h>` (`clock_gettime`, `CLOCK_MONOTONIC`, `clock_nanosleep`, `TIMER_ABSTIME`, `CLOCK_THREAD_CPUTIME_ID`)
    - `<sys/neutrino.h>` (`ClockCycles()`, `TimerCreate()`, `MsgReceive()`)
    - `<sys/syspage.h>` (`SYSPAGE_ENTRY(qtime)->cycles_per_sec`)
    - `<sys/procfs.h>` & `<devctl.h>` (`DCMD_PROC_INFO`, `DCMD_PROC_TIDSTATUS`, `procfs_info`, `procfs_status`)
    - `<sys/socket.h>` (`-lsocket`)
- **QEMU Target Image:**
  - `com.qnx.qnx800.quickstart.qemu` (`~/qnx800/images/qemu/`, `x86_64`), **or**
  - Custom `mkqnximage --type=qemu --arch=x86_64` / `--arch=aarch64le` image, **or**
  - Physical Raspberry Pi 4 / 5 running QNX Everywhere QSTI (`aarch64le`).

---

## 2. Clean Implementation Boundaries (`qnx-agent/`)

To enforce strict honesty and avoid speculative QNX APIs:

| Layer | Implementation Status | Boundary / Verification Rule |
| :--- | :--- | :--- |
| **Core Agent Logic (`event_recorder.c`, `deadline_monitor.c`, `telemetry_exporter.c`)** | **Implemented (C11 / POSIX)** | Uses strictly standard C11 + POSIX (`CLOCK_MONOTONIC`, `<sys/socket.h>`). Emits `schema_version: "1.0"` and `source_kind: "qnx_target"`. |
| **Controlled Periodic Workload (`periodic_sensor_workload.c`)** | **Implemented (C11 / POSIX)** | Configurable period, relative deadline, execution budget, and `--overrun-after N` injection to demonstrate real deadline misses. |
| **QNX `/proc` & Kernel Adapters (`qnx_platform.h`, `platform_monitors.c`)** | **Explicitly Gated (`unavailable` until header inspection)** | Returns explicit unavailable sentinels (`null` in JSON) until `$QNX_TARGET/usr/include/sys/procfs.h` and `sys/neutrino.h` are inspected on an SDP 8.0 host. |
| **CMake Toolchains (`cmake/qnx-x86_64.toolchain.cmake`, `qnx-aarch64le.toolchain.cmake`)** | **Prepared** | Requires `QNX_HOST` and `QNX_TARGET` from `qnxsdp-env.sh`. Checked by `scripts/build_qnx.sh`. |

---

## 3. Incremental Execution Sequence (Once SDP 8.0 Is Available)

1. **Header Inspection:** On the x86-64 Linux SDP 8.0 host, inspect `$QNX_TARGET/usr/include/sys/procfs.h`, `sys/neutrino.h`, `sys/syspage.h`, and `time.h` to verify exact struct names and `devctl` types.
2. **Cross-Compilation:** Run `./scripts/build_qnx.sh x86_64` (or `aarch64le`), verifying `qcc` (`gcc_ntox86_64` / `gcc_ntoaarch64le`) produces `neuralguard_agent` ELF binary (`file neuralguard_agent` confirms QNX ELF).
3. **Target Boot & Networking:** Boot QNX 8.0 in QEMU (`qemu-system-x86_64` or `qemu-system-aarch64`) with user-mode or bridge networking able to reach the macOS/Linux host collector on port `9100`.
4. **Live Telemetry Verification:** Run `neuralguard_agent --host <host-ip> --port 9100 --source-id qnx8-qemu-01` and verify `overview.qnx_target_connected === true` (`source_kind === "qnx_target"`) in `host-engine` and the React dashboard.
5. **Controlled Deadline Violation:** Run with `--overrun-after 20 --overrun-us 6000` (against a `4000 us` relative deadline) and verify genuine `task_activation`, `deadline_violation`, anomaly detection, and `DiagnosticEngine` output.

---

## 4. Zero-Risk Plan for 4 GB Celeron Ubuntu Server + MacBook Air M4

When your x86-64 Ubuntu server has only **4 GB RAM** and hosts an important database, **do not run QEMU on the Ubuntu server**. Use the Ubuntu server strictly for the ~10-second `qcc` cross-compile, and run QEMU locally on your MacBook Air M4:

### Phase A — Ubuntu 4 GB Server (Compile Only, Safe for Database)
1. Install QNX Software Center (Linux x86-64) and activate your myQNX SDP 8.0 license.
2. Check RAM before installing/compiling: `free -h` (ensure swap is enabled or >= 1 GB free for `qnxsoftwarecenter_clt`).
3. Compile only `neuralguard_agent` (no VM, minimal CPU/RAM):
   ```bash
   source ~/qnx800/qnxsdp-env.sh
   ./scripts/build_qnx.sh x86_64
   ```
4. Copy the compiled QNX ELF binary and QNX 8.0 QEMU image to your MacBook Air M4 via `scp`:
   ```bash
   scp qnx-agent/build-qnx-x86_64/neuralguard_agent <mac-user>@<mac-ip>:~/Downloads/qnx8-run/
   scp -r ~/qnx800/images/qemu/ <mac-user>@<mac-ip>:~/Downloads/qnx8-run/
   ```

### Phase B — MacBook Air M4 (Run `host-engine` + Dashboard + QNX QEMU)
1. Start NeuralGuard `host-engine` (`:8080` + TCP `:9100`) and Vite dashboard (`:5173`) on your Mac:
   ```bash
   ./scripts/start_host.sh
   cd dashboard && npm run dev
   ```
2. Boot QNX 8.0 in QEMU locally on your Mac using [scripts/run_qnx_qemu_mac.sh](../scripts/run_qnx_qemu_mac.sh):
   ```bash
   ./scripts/run_qnx_qemu_mac.sh x86_64 ~/Downloads/qnx8-run/qemu/<image-file>
   ```
3. Copy `neuralguard_agent` into the QNX guest over forwarded SSH (`port 2222`):
   ```bash
   scp -P 2222 ~/Downloads/qnx8-run/neuralguard_agent qnxuser@127.0.0.1:/tmp/
   ```
4. Inside the QNX 8.0 guest, stream telemetry to the Mac host (`10.0.2.2:9100` in QEMU user-mode networking):
   ```sh
   /tmp/neuralguard_agent --host 10.0.2.2 --port 9100 --source-id qnx8-qemu-01 --overrun-after 20 --overrun-us 6000
   ```
5. Verify on `http://127.0.0.1:5173/`:
   - Top banner switches to **QNX 8.0 target telemetry active** (`source_kind=qnx_target`).
   - **Deadline observatory** shows real `CLOCK_MONOTONIC` activations and the controlled deadline miss after activation 20.

*(Alternative: If you ever run QEMU directly on the 4 GB Ubuntu server, cap it with `-m 512M -smp 1` after checking `free -h` shows > 1.2 GB available, and shut it down immediately after testing.)*
