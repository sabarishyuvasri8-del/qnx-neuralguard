# Security Policy & Architecture Boundaries — QNX NeuralGuard

## 1. Threat Model & Assumptions

QNX NeuralGuard monitors real-time embedded workloads. The telemetry channel crosses from an embedded QNX target (or QEMU guest) to an operator host workstation.

### Key Security Principles
1. **Zero Command Execution from Telemetry:** Incoming JSON telemetry is pure passive data. Neither the collector, anomaly engine, nor diagnostic assistant ever evaluates shell commands, Python expressions, or target configuration updates from telemetry payloads.
2. **Advisory-Only AI/Analytics:** The diagnostic engine never modifies QNX scheduling policies, thread priorities, process states, or device configurations.
3. **Least-Privilege Target Operation:** The QNX monitoring agent requires read-only instrumentation/procfs visibility and outbound telemetry TCP socket access only.
4. **Strict Input Validation & Resource Bounds:**
   - Maximum NDJSON frame size: `65,536` bytes.
   - JSON parsed with `allow_nan=False`.
   - Strict Pydantic schema validation with bounded string lengths, bounded metadata depth (`<= 4`), and bounded key counts (`<= 64`).
   - Socket read/idle timeouts and bounded connection concurrency (`max_connections` cap).
   - Malformed packets are quarantined (bounded preview) without crashing the collector.
5. **No Hardcoded Secrets:** Optional ingestion authentication token (`NEURALGUARD_INGEST_TOKEN`) and optional generative AI API keys are read strictly from environment variables and never persisted in source code or logs.
6. **Separation of Synthetic vs. Real Telemetry:** `source_kind` (`"qnx_target"` vs `"synthetic"`) is required on every event and verified throughout storage and UI layers.

## 2. Known Security Limitations (Current Prototype)
- **Plaintext Loopback/LAN TCP Transport:** The default QEMU/development TCP NDJSON transport is unencrypted and should not be exposed to untrusted networks without an SSH tunnel or TLS-terminating proxy.
- **Unauthenticated Local Host API:** The host FastAPI dashboard server binds to `127.0.0.1` by default for local developer use; exposing it beyond localhost requires TLS + authentication middleware.
- **Optional Token Auth:** When `NEURALGUARD_INGEST_TOKEN` is unset (default local QEMU dev mode), any local client able to reach `127.0.0.1:9100` can submit events. Production or shared-network deployments must set `NEURALGUARD_INGEST_TOKEN` and enforce TLS.
