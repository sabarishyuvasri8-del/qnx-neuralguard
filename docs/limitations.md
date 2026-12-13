# Known Limitations — QNX NeuralGuard

1. **QNX SDP 8.0 Not Yet Provisioned on Local macOS Host:**
   - The current workspace host is an Apple M4 (`arm64`) running macOS 27.2.1. BlackBerry QNX SDP 8.0 does not natively support macOS hosts (`qcc` requires x86-64 Ubuntu 22.04/24.04, RHEL 9, or Windows 10/11).
   - Therefore, in Milestone 3, all QNX target execution is **pending SDP 8.0 provisioning**, and only the host engine, deterministic deadline/anomaly/diagnostic stack, synthetic simulator (`source_kind: "synthetic"`), and dashboard are verified.
2. **QNX Target Metrics Availability:**
   - Even on QNX 8.0, certain metrics (e.g., global `/proc` thread visibility across non-owned UIDs or microkernel scheduling trace timestamps without `tracelogger` privileges) may be unavailable depending on permissions; NeuralGuard explicitly marks unavailable fields as `null` / `"Unavailable"`.
3. **Statistical Anomaly Detection Is Non-Causal:**
   - Statistical detectors (Z-score, MAD, EWMA, Isolation Forest) highlight deviations from historical distributions and cannot prove causal failure on their own; human engineering inspection is required.
4. **Development Transport Security:**
   - Default NDJSON/TCP transport is cleartext for local loopback/QEMU testing; production deployments require SSH tunneling or TLS termination plus `NEURALGUARD_INGEST_TOKEN`.
5. **Single-Host SQLite Persistence:**
   - Host storage uses SQLite WAL mode, ideal for single-node local monitoring (thousands of events/sec) but not designed for multi-datacenter distributed clustering without swapping the storage backend.
