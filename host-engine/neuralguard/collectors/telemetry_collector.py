"""Host-side telemetry collector orchestrating validation, storage, and analysis."""

from __future__ import annotations

import asyncio
import hmac
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass, field
from typing import Any

from ..analyzers.anomaly import AnomalyDetectionEngine, AnomalyRecord
from ..analyzers.deadline import DeadlineEvaluation, DeadlineMonitorEngine
from ..config import HostConfig
from ..diagnostics.engine import DiagnosticEngine, DiagnosticReport
from ..protocols.schema import SchemaValidationError, TelemetryEvent, parse_telemetry_frame
from ..storage.sqlite_store import SQLiteStore

Subscriber = Callable[[dict[str, Any]], Awaitable[None]]


@dataclass(slots=True)
class CollectorMetrics:
    frames_processed: int = 0
    events_accepted: int = 0
    malformed_frames: int = 0
    auth_failures: int = 0
    duplicate_events: int = 0
    out_of_order_events: int = 0
    clock_errors: int = 0
    sequence_gaps: int = 0
    anomalies_detected: int = 0
    diagnostics_created: int = 0


@dataclass
class _SourceRuntimeState:
    source_id: str
    source_kind: str
    last_monotonic_ns: int = 0
    last_sequence_num: int | None = None
    last_seen_utc: float = field(default_factory=time.time)
    last_event_id: str | None = None
    status: str = "connected"
    latest_cpu_pct: float | None = None
    authenticated: bool = False


class TelemetryCollector:
    """Central host ingestion and real-time deterministic analysis coordinator."""

    def __init__(self, config: HostConfig, store: SQLiteStore) -> None:
        self.config = config
        self.store = store
        self.deadline_engine = DeadlineMonitorEngine(
            recent_miss_window=config.thresholds.miss_rate_window
        )
        self.anomaly_engine = AnomalyDetectionEngine(config.thresholds)
        self.diagnostic_engine = DiagnosticEngine(mode=config.diagnostic_mode)
        self.metrics = CollectorMetrics()
        self._sources: dict[str, _SourceRuntimeState] = {}
        self._authenticated_peers: set[str] = set()
        self._subscribers: set[Subscriber] = set()
        self._ingest_lock = asyncio.Lock()

    def subscribe(self, cb: Subscriber) -> None:
        self._subscribers.add(cb)

    def unsubscribe(self, cb: Subscriber) -> None:
        self._subscribers.discard(cb)

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        if not self._subscribers:
            return
        for cb in list(self._subscribers):
            try:
                await cb(payload)
            except Exception:
                self._subscribers.discard(cb)

    async def ingest_raw_frame(self, raw_frame: bytes | str, peer: str = "local") -> dict[str, Any]:
        """Parse, authenticate, validate, deduplicate, persist, and analyze one frame."""
        self.metrics.frames_processed += 1
        try:
            event = parse_telemetry_frame(raw_frame, max_bytes=self.config.max_frame_bytes)
        except SchemaValidationError as exc:
            self.metrics.malformed_frames += 1
            preview = (
                raw_frame[:200].decode("utf-8", errors="replace")
                if isinstance(raw_frame, bytes)
                else raw_frame[:200]
            )
            self.store.record_quarantined_frame(
                peer=peer,
                reason=exc.reason,
                detail=exc.detail,
                preview=preview,
            )
            return {"accepted": False, "reason": exc.reason, "detail": exc.detail}

        if not self._check_auth(event, peer):
            self.metrics.auth_failures += 1
            self.store.record_quarantined_frame(
                peer=peer,
                reason="auth_failed",
                detail="Missing or invalid NEURALGUARD_INGEST_TOKEN",
                preview=f"source_id={event.source_id} event_id={event.event_id}",
            )
            return {"accepted": False, "reason": "auth_failed"}

        return await self.ingest_event(event)

    def _check_auth(self, event: TelemetryEvent, peer: str) -> bool:
        expected = self.config.ingest_token
        if not expected:
            return True
        if peer in self._authenticated_peers:
            return True
        token = event.metadata.get("auth_token")
        if isinstance(token, str) and hmac.compare_digest(token, expected):
            self._authenticated_peers.add(peer)
            return True
        return False

    async def ingest_event(self, event: TelemetryEvent) -> dict[str, Any]:
        """Process a validated TelemetryEvent through storage, deadline, anomaly, and diagnostic layers."""
        async with self._ingest_lock:
            now_utc = time.time()
            src = self._sources.get(event.source_id)
            out_of_order = False
            seq_gap = False

            if src is None:
                src = _SourceRuntimeState(
                    source_id=event.source_id,
                    source_kind=event.source_kind,
                    last_monotonic_ns=event.timestamp_monotonic_ns,
                    last_sequence_num=event.sequence_num,
                    last_seen_utc=now_utc,
                    last_event_id=event.event_id,
                    status="connected",
                )
                self._sources[event.source_id] = src
            else:
                if event.timestamp_monotonic_ns < src.last_monotonic_ns:
                    out_of_order = True
                    self.metrics.out_of_order_events += 1
                else:
                    src.last_monotonic_ns = event.timestamp_monotonic_ns

                if (
                    event.sequence_num is not None
                    and src.last_sequence_num is not None
                    and event.sequence_num > src.last_sequence_num + 1
                ):
                    seq_gap = True
                    self.metrics.sequence_gaps += 1

                if event.sequence_num is not None and (
                    src.last_sequence_num is None or event.sequence_num > src.last_sequence_num
                ):
                    src.last_sequence_num = event.sequence_num

                src.last_seen_utc = now_utc
                src.last_event_id = event.event_id

            # Deduplication check before running stateful math
            inserted = self.store.insert_event(
                event, out_of_order=out_of_order, received_utc=now_utc
            )
            if not inserted:
                self.metrics.duplicate_events += 1
                self.store.increment_duplicate(event.source_id)
                return {"accepted": False, "reason": "duplicate_event", "event_id": event.event_id}

            self.metrics.events_accepted += 1

            # Resolve previous telemetry interruption if source resumed
            resumed_anomaly = self.anomaly_engine.resolve_telemetry_gap(
                event.source_id, event.timestamp_monotonic_ns
            )
            if resumed_anomaly is not None:
                self.store.upsert_anomaly(resumed_anomaly, received_utc=now_utc)
                await self._broadcast(
                    {"type": "anomaly_resolved", "anomaly": asdict(resumed_anomaly)}
                )

            if src.status != "connected":
                src.status = "connected"

            if event.event_type == "cpu_sample" and event.measurement is not None:
                src.latest_cpu_pct = float(event.measurement)

            evaluation: DeadlineEvaluation | None = None
            new_anomalies: list[AnomalyRecord] = []
            resolved_anomalies: list[AnomalyRecord] = []
            diagnostics: list[DiagnosticReport] = []
            clock_error = False

            if event.event_type == "task_activation":
                evaluation = self.deadline_engine.evaluate_activation(event)
                self.store.insert_activation(evaluation, received_utc=now_utc)
                if not evaluation.valid:
                    clock_error = True
                    self.metrics.clock_errors += 1
                summary = self.deadline_engine.get_summary(event.source_id, event.task_name)

                # Deterministic diagnosis on invalid clock, deadline miss, or execution overrun
                diag = self.diagnostic_engine.diagnose_deadline_evaluation(
                    evaluation, summary, latest_cpu_pct=src.latest_cpu_pct
                )
                if diag is not None:
                    self.store.insert_diagnostic(diag, received_utc=now_utc)
                    self.metrics.diagnostics_created += 1
                    diagnostics.append(diag)

                # Emit synthetic host-side violation event record when target didn't emit separate one
                if evaluation.valid and not evaluation.deadline_met:
                    violation_evt = TelemetryEvent(
                        schema_version=event.schema_version,
                        event_id=f"{event.event_id}:dl_miss",
                        timestamp_monotonic_ns=evaluation.completion_ns,
                        source_id=event.source_id,
                        source_kind=event.source_kind,
                        process_id=event.process_id,
                        thread_id=event.thread_id,
                        event_type="deadline_violation",
                        task_name=event.task_name,
                        measurement=float(evaluation.deadline_overrun_ns),
                        measurement_unit="ns",
                        severity="critical",
                        metadata={
                            "activation_id": evaluation.activation_id,
                            "response_time_ns": evaluation.response_time_ns,
                            "execution_duration_ns": evaluation.execution_duration_ns,
                            "scheduling_latency_ns": evaluation.scheduling_latency_ns,
                            "relative_deadline_ns": evaluation.relative_deadline_ns,
                            "consecutive_misses": evaluation.consecutive_misses,
                            "derived_by": "host_deadline_engine",
                        },
                    )
                    self.store.insert_event(violation_evt, received_utc=now_utc)

                emitted, resolved = self.anomaly_engine.evaluate_activation(event, evaluation)
                new_anomalies.extend(emitted)
                resolved_anomalies.extend(resolved)
            else:
                emitted, resolved = self.anomaly_engine.evaluate_event(event)
                new_anomalies.extend(emitted)
                resolved_anomalies.extend(resolved)

            summary_for_task = self.deadline_engine.get_summary(event.source_id, event.task_name)
            for anom in new_anomalies:
                self.store.upsert_anomaly(anom, received_utc=now_utc)
                self.metrics.anomalies_detected += 1
                diag = self.diagnostic_engine.diagnose_anomaly(anom, summary_for_task)
                self.store.insert_diagnostic(diag, received_utc=now_utc)
                self.metrics.diagnostics_created += 1
                diagnostics.append(diag)

            for res in resolved_anomalies:
                self.store.upsert_anomaly(res, received_utc=now_utc)

            # Update source metadata
            meta_for_source = event.metadata if event.event_type == "agent_heartbeat" else {}
            self.store.upsert_source(
                source_id=event.source_id,
                source_kind=event.source_kind,
                monotonic_ns=event.timestamp_monotonic_ns,
                sequence_num=event.sequence_num,
                status="connected",
                out_of_order=out_of_order,
                clock_error=clock_error,
                sequence_gap=seq_gap,
                metadata=meta_for_source,
                received_utc=now_utc,
            )

            prune_interval = min(500, max(50, self.config.retention_max_events // 5))
            if self.metrics.events_accepted % prune_interval == 0:
                self.store.prune_retention(max_events=self.config.retention_max_events)

            result_payload: dict[str, Any] = {
                "accepted": True,
                "event_id": event.event_id,
                "source_id": event.source_id,
                "event_type": event.event_type,
                "out_of_order": out_of_order,
                "sequence_gap": seq_gap,
                "clock_error": clock_error,
                "deadline_evaluation": asdict(evaluation) if evaluation else None,
                "anomalies": [asdict(a) for a in new_anomalies],
                "resolved_anomalies": [asdict(r) for r in resolved_anomalies],
                "diagnostics": [asdict(d) for d in diagnostics],
            }
            await self._broadcast({"type": "telemetry_update", **result_payload})
            return result_payload

    async def handle_peer_disconnect(self, peer: str, reason: str) -> None:
        self._authenticated_peers.discard(peer)
        await self._broadcast(
            {"type": "connection_event", "peer": peer, "reason": reason, "utc": time.time()}
        )

    async def check_telemetry_gaps(self, *, now_utc: float | None = None) -> list[AnomalyRecord]:
        """Detect sources that stopped transmitting beyond configured timeout."""
        now = now_utc if now_utc is not None else time.time()
        timeout = self.config.thresholds.telemetry_gap_timeout_sec
        triggered: list[AnomalyRecord] = []

        async with self._ingest_lock:
            for src in self._sources.values():
                silence = now - src.last_seen_utc
                if src.status == "connected" and silence >= timeout:
                    src.status = "interrupted"
                    self.store.set_source_status(src.source_id, "interrupted")
                    anom = self.anomaly_engine.report_telemetry_gap(
                        source_id=src.source_id,
                        source_kind=src.source_kind,
                        detected_at_ns=src.last_monotonic_ns + int(silence * 1e9),
                        silence_sec=silence,
                        last_event_id=src.last_event_id,
                    )
                    self.store.upsert_anomaly(anom, received_utc=now)
                    self.metrics.anomalies_detected += 1
                    diag = self.diagnostic_engine.diagnose_anomaly(anom)
                    self.store.insert_diagnostic(diag, received_utc=now)
                    self.metrics.diagnostics_created += 1

                    conn_evt = TelemetryEvent(
                        schema_version="1.0",
                        event_id=f"conn-gap-{uuid.uuid4().hex[:10]}",
                        timestamp_monotonic_ns=max(1, src.last_monotonic_ns + int(silence * 1e9)),
                        source_id=src.source_id,
                        source_kind="synthetic" if src.source_kind == "synthetic" else "qnx_target",
                        process_id=0,
                        thread_id=0,
                        event_type="connection_event",
                        task_name="telemetry_link",
                        measurement=round(silence, 3),
                        measurement_unit="count",
                        severity="critical",
                        metadata={"status": "interrupted", "silence_sec": round(silence, 3)},
                    )
                    self.store.insert_event(conn_evt, received_utc=now)
                    triggered.append(anom)
                    await self._broadcast(
                        {
                            "type": "telemetry_gap",
                            "source_id": src.source_id,
                            "anomaly": asdict(anom),
                            "diagnostic": asdict(diag),
                        }
                    )
        return triggered

    def reset_state(self) -> None:
        """Clear runtime and persisted telemetry state (used for isolated scenario runs)."""
        self.store.clear_all()
        self.deadline_engine = DeadlineMonitorEngine(
            recent_miss_window=self.config.thresholds.miss_rate_window
        )
        self.anomaly_engine = AnomalyDetectionEngine(self.config.thresholds)
        self.diagnostic_engine = DiagnosticEngine(mode=self.config.diagnostic_mode)
        self.metrics = CollectorMetrics()
        self._sources.clear()
        self._authenticated_peers.clear()
