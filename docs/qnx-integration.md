# QNX 8.0 Integration & Supported Linux Host Investigation

## 1. Officially Supported x86-64 Linux Environments for QNX SDP 8.0

Per BlackBerry QNX SDP 8.0 System Requirements (`qnx.com`), host development tools (`qcc`, QNX Software Center, `mkqnximage`, Momentics/VS Code toolkit) are officially supported only on **64-bit x86-64 hosts**:

| Host OS | Official SDP 8.0 Status | Notes |
| :--- | :--- | :--- |
| **Ubuntu Desktop 24.04 LTS (x86_64)** | **Officially Supported** | Recommended x86-64 Linux distribution for SDP 8.0 + QEMU QSTI (`com.qnx.qnx800.quickstart.qemu`). |
| **Ubuntu Desktop 22.04 LTS (x86_64)** | **Officially Supported** | Supported LTS baseline for SDP 8.0 host toolchain and QEMU target packages. |
| **Red Hat Enterprise Linux 9 (x86_64)** | **Officially Supported** | Enterprise Linux host option. |
| **Microsoft Windows 10 / 11 (x86_64)** | **Officially Supported** | Supported Windows x86_64 host. |
| **macOS (Apple Silicon / Intel)** | **Not Supported** | Dropped natively in SDP 8.0; no native macOS `qcc` or QSC. |
| **Docker `--platform linux/amd64` (Rosetta 2 on Apple Silicon)** | **NOT Officially Supported (Unverified Workaround)** | Runs Ubuntu x86_64 userland under Rosetta 2 binary translation; lacks KVM, can fail on QSC GUI/licensing or nested emulation, and must **not** be assumed equivalent to an officially supported x86-64 Linux host. |

### Recommended Provisioning Options for Milestone 4 Verification
1. **Dedicated x86-64 Ubuntu 24.04 LTS / 22.04 LTS Host or Cloud VM** (e.g., native x86-64 laptop/workstation or cloud `x86_64` VM with nested virt or transferring the generated QEMU image back to macOS QEMU 11.1.1).
2. **Full x86-64 Virtual Machine** (UTM/QEMU running full x86-64 Ubuntu 24.04 LTS) if keeping everything on the Mac without relying on Docker AMD64 container assumptions — slower under TCG, so a native x86-64 Linux machine or remote SSH build box is strongly preferred.
3. **Physical Edge Hardware Target:** Raspberry Pi 4 or Raspberry Pi 5 running QNX Everywhere Quick Start Target Image (`aarch64le`), compiled on an official x86-64 Ubuntu 24.04/22.04 host and networked to this MacBook Air M4 running `host-engine`.

---

## 2. QNX 8.0 API Verification Matrix (Pending SDP 8.0 Header Inspection)

The following documented QNX OS 8.0 interfaces have been identified from BlackBerry QNX documentation and **must be verified directly against SDP 8.0 target headers** (`$QNX_TARGET/usr/include/...`) before `qnx-agent` compilation in Milestone 4:

| Agent Module | Candidate QNX 8.0 / POSIX APIs | Header(s) to Verify in SDP 8.0 | Fallback if Unsupported / Restricted |
| :--- | :--- | :--- | :--- |
| `ExecutionTimeMonitor` | `clock_gettime(CLOCK_MONOTONIC, ...)`, `clock_gettime_mon_ns()`, `clock_gettime(CLOCK_THREAD_CPUTIME_ID, ...)`, `ClockCycles()`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec` | `<time.h>`, `<sys/neutrino.h>`, `<sys/syspage.h>` | Mandatory: `CLOCK_MONOTONIC`; optional: `CLOCK_THREAD_CPUTIME_ID` (`null` if unavailable). |
| `DeadlineMonitor` | `TimerCreate()`, `timer_create()`, `timer_settime()`, `MsgReceive()` / `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, ...)` | `<time.h>`, `<sys/neutrino.h>` | Emit `task_activation` + `deadline_violation` with monotonic timestamps. |
| `ProcessMonitor` | `/proc/<pid>/as` + `devctl(..., DCMD_PROC_INFO, &info, ...)` | `<sys/procfs.h>`, `<devctl.h>` | Report process list limited to agent + child workloads if `/proc` permissions restrict global inspection. |
| `ThreadMonitor` | `devctl(..., DCMD_PROC_TIDSTATUS, &status, ...)` | `<sys/procfs.h>` | Emit `null` for priority/policy/state when inaccessible rather than guessing. |
| `SchedulingMonitor` | `pthread_getschedparam()`, `SchedGet()`, `DCMD_PROC_TIDSTATUS` (`priority`, `policy`, `state`), monotonic `s - r` dispatch latency | `<pthread.h>`, `<sched.h>`, `<sys/neutrino.h>`, `<sys/procfs.h>` | Dispatch delay `s - r` always available for instrumented tasks; kernel trace events optional (`tracelogger`). |
| `CpuMonitor` | `DCMD_PROC_TIDSTATUS` `sutime` deltas, `/proc/1` system stats / `sysconf(_SC_NPROCESSORS_ONLN)` | `<sys/procfs.h>`, `<unistd.h>` | Report `measurement: null` with reason metadata if system-wide CPU % cannot be safely sampled. |
| `MemoryMonitor` | `devctl(..., DCMD_PROC_MAPINFO, ...)` / `DCMD_PROC_PAGEDATA` / `getrusage(RUSAGE_SELF, ...)` | `<sys/procfs.h>`, `<sys/resource.h>` | Report process RSS or `null` if unavailable. |
| `TelemetryExporter` | POSIX sockets (`socket`, `connect`, `send`, `SO_SNDTIMEO`, `MSG_NOSIGNAL`) | `<sys/socket.h>`, `<netinet/in.h>`, `<arpa/inet.h>` | Bounded ring buffer drops oldest/low-priority samples and increments `dropped_events`. |

---

## 3. Target Build & Execution Plan (Milestone 4)

Once SDP 8.0 (`qnxsdp-env.sh`) is accessible on an x86-64 Linux host:
1. Inspect `$QNX_TARGET/usr/include/sys/neutrino.h`, `sys/procfs.h`, `sys/syspage.h`, `time.h`.
2. Verify compiler (`qcc -V` / `ntoaarch64-gcc` / `ntox86_64-gcc`) and linker flags (`-lsocket` if required by QNX libc/libsocket layout — verify in SDP 8.0!).
3. Build `qnx-agent` and test workloads using CMake toolchain file (`qnx.cmake`) or `qcc` Makefile.
4. Package into QNX QEMU image (`com.qnx.qnx800.quickstart.qemu` or `mkqnximage --type=qemu --arch=x86_64` / `aarch64le`), boot QEMU with hostfwd/network bridge to macOS host engine (`host-engine`), and capture real QNX telemetry.
