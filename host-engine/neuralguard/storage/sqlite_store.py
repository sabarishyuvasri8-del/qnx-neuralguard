"""SQLite WAL time-series and diagnostics storage for QNX NeuralGuard."""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any

from ..analyzers.anomaly import AnomalyRecord
from ..analyzers.deadline import DeadlineEvaluation
from ..diagnostics.engine import DiagnosticReport
from ..protocols.schema import TelemetryEvent


class SQLiteStore:
    """Thread-safe SQLite WAL storage with bounded retention and indexed queries."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            if self.db_path != ":memory:":
                cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")
            cur.execute("PRAGMA foreign_keys=ON;")

            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS sources (
                    source_id TEXT PRIMARY KEY,
                    source_kind TEXT NOT NULL,
                    target_os TEXT,
                    target_arch TEXT,
                    qnx_version TEXT,
                    clock_source TEXT,
                    status TEXT NOT NULL,
                    first_seen_utc REAL NOT NULL,
                    last_seen_utc REAL NOT NULL,
                    last_monotonic_ns INTEGER NOT NULL,
                    last_sequence_num INTEGER,
                    events_received INTEGER NOT NULL DEFAULT 0,
                    duplicate_events INTEGER NOT NULL DEFAULT 0,
                    out_of_order_events INTEGER NOT NULL DEFAULT 0,
                    clock_errors INTEGER NOT NULL DEFAULT 0,
                    sequence_gaps INTEGER NOT NULL DEFAULT 0,
                    agent_cpu_percent REAL,
                    agent_rss_bytes INTEGER,
                    ring_buffer_occupancy INTEGER,
                    dropped_events INTEGER
                );

                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    schema_version TEXT NOT NULL,
                    event_id TEXT NOT NULL,
                    sequence_num INTEGER,
                    timestamp_monotonic_ns INTEGER NOT NULL,
                    timestamp_wall_utc TEXT,
                    received_utc REAL NOT NULL,
                    source_id TEXT NOT NULL,
                    source_kind TEXT NOT NULL,
                    process_id INTEGER NOT NULL,
                    thread_id INTEGER NOT NULL,
                    event_type TEXT NOT NULL,
                    task_name TEXT NOT NULL,
                    measurement REAL,
                    measurement_unit TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    out_of_order INTEGER NOT NULL DEFAULT 0,
                    metadata_json TEXT NOT NULL,
                    UNIQUE(source_id, event_id)
                );
                CREATE INDEX IF NOT EXISTS idx_events_source_ts
                    ON events(source_id, timestamp_monotonic_ns DESC);
                CREATE INDEX IF NOT EXISTS idx_events_type_ts
                    ON events(event_type, received_utc DESC);
                CREATE INDEX IF NOT EXISTS idx_events_task_ts
                    ON events(task_name, timestamp_monotonic_ns DESC);

                CREATE TABLE IF NOT EXISTS task_activations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    source_id TEXT NOT NULL,
                    source_kind TEXT NOT NULL,
                    task_name TEXT NOT NULL,
                    process_id INTEGER NOT NULL,
                    thread_id INTEGER NOT NULL,
                    event_id TEXT NOT NULL,
                    activation_id INTEGER NOT NULL,
                    valid INTEGER NOT NULL,
                    error_reason TEXT,
                    release_ns INTEGER NOT NULL,
                    start_ns INTEGER NOT NULL,
                    completion_ns INTEGER NOT NULL,
                    period_ns INTEGER,
                    nominal_release_ns INTEGER,
                    relative_deadline_ns INTEGER NOT NULL,
                    execution_budget_ns INTEGER,
                    scheduling_latency_ns INTEGER,
                    execution_duration_ns INTEGER,
                    cpu_time_ns INTEGER,
                    preemption_overhead_ns INTEGER,
                    response_time_ns INTEGER,
                    release_jitter_ns INTEGER,
                    abs_release_jitter_ns INTEGER,
                    inter_release_error_ns INTEGER,
                    absolute_deadline_ns INTEGER,
                    slack_ns INTEGER,
                    deadline_met INTEGER,
                    deadline_overrun_ns INTEGER NOT NULL DEFAULT 0,
                    execution_overrun INTEGER NOT NULL DEFAULT 0,
                    execution_budget_overrun_ns INTEGER NOT NULL DEFAULT 0,
                    consecutive_misses INTEGER NOT NULL DEFAULT 0,
                    priority INTEGER,
                    sched_policy TEXT,
                    cpu_core INTEGER,
                    received_utc REAL NOT NULL,
                    UNIQUE(source_id, event_id)
                );
                CREATE INDEX IF NOT EXISTS idx_act_task_release
                    ON task_activations(source_id, task_name, release_ns DESC);

                CREATE TABLE IF NOT EXISTS anomalies (
                    anomaly_id TEXT PRIMARY KEY,
                    detected_at_ns INTEGER NOT NULL,
                    received_utc REAL NOT NULL,
                    source_id TEXT NOT NULL,
                    source_kind TEXT NOT NULL,
                    process_id INTEGER NOT NULL,
                    thread_id INTEGER NOT NULL,
                    task_name TEXT NOT NULL,
                    metric_name TEXT NOT NULL,
                    observed_value REAL NOT NULL,
                    expected_baseline REAL NOT NULL,
                    deviation_magnitude REAL NOT NULL,
                    unit TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    algorithm TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    evidence_json TEXT NOT NULL,
                    supporting_event_ids_json TEXT NOT NULL,
                    investigation_steps_json TEXT NOT NULL,
                    resolved INTEGER NOT NULL DEFAULT 0,
                    resolved_at_ns INTEGER
                );
                CREATE INDEX IF NOT EXISTS idx_anom_active
                    ON anomalies(resolved, detected_at_ns DESC);

                CREATE TABLE IF NOT EXISTS diagnostics (
                    diagnostic_id TEXT PRIMARY KEY,
                    created_at_ns INTEGER NOT NULL,
                    received_utc REAL NOT NULL,
                    source_id TEXT NOT NULL,
                    source_kind TEXT NOT NULL,
                    task_name TEXT NOT NULL,
                    process_id INTEGER NOT NULL,
                    thread_id INTEGER NOT NULL,
                    category TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    measurements_json TEXT NOT NULL,
                    historical_comparison_json TEXT NOT NULL,
                    hypotheses_json TEXT NOT NULL,
                    uncertainty_notes_json TEXT NOT NULL,
                    recommended_steps_json TEXT NOT NULL,
                    supporting_event_ids_json TEXT NOT NULL,
                    diagnostic_mode TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_diag_created
                    ON diagnostics(created_at_ns DESC);

                CREATE TABLE IF NOT EXISTS quarantined_frames (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    received_utc REAL NOT NULL,
                    peer TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    detail TEXT NOT NULL,
                    preview TEXT NOT NULL
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def clear_all(self) -> None:
        """Reset all stored telemetry (useful between isolated demos/tests)."""
        with self._lock:
            cur = self._conn.cursor()
            for table in (
                "events",
                "task_activations",
                "anomalies",
                "diagnostics",
                "sources",
                "quarantined_frames",
            ):
                cur.execute(f"DELETE FROM {table}")
            self._conn.commit()

    def has_event(self, source_id: str, event_id: str) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT 1 FROM events WHERE source_id = ? AND event_id = ? LIMIT 1",
                (source_id, event_id),
            ).fetchone()
            return row is not None

    def upsert_source(
        self,
        *,
        source_id: str,
        source_kind: str,
        monotonic_ns: int,
        sequence_num: int | None,
        status: str = "connected",
        out_of_order: bool = False,
        clock_error: bool = False,
        sequence_gap: bool = False,
        metadata: dict[str, Any] | None = None,
        received_utc: float | None = None,
    ) -> None:
        now = received_utc if received_utc is not None else time.time()
        meta = metadata or {}
        with self._lock:
            existing = self._conn.execute(
                "SELECT * FROM sources WHERE source_id = ?", (source_id,)
            ).fetchone()
            if existing is None:
                self._conn.execute(
                    """
                    INSERT INTO sources (
                        source_id, source_kind, target_os, target_arch, qnx_version,
                        clock_source, status, first_seen_utc, last_seen_utc,
                        last_monotonic_ns, last_sequence_num, events_received,
                        duplicate_events, out_of_order_events, clock_errors, sequence_gaps,
                        agent_cpu_percent, agent_rss_bytes, ring_buffer_occupancy, dropped_events
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        source_id,
                        source_kind,
                        meta.get("target_os"),
                        meta.get("target_arch"),
                        meta.get("qnx_version"),
                        meta.get("clock_source"),
                        status,
                        now,
                        now,
                        monotonic_ns,
                        sequence_num,
                        1 if out_of_order else 0,
                        1 if clock_error else 0,
                        1 if sequence_gap else 0,
                        meta.get("agent_cpu_percent"),
                        meta.get("agent_rss_bytes"),
                        meta.get("ring_buffer_occupancy"),
                        meta.get("dropped_events"),
                    ),
                )
            else:
                new_mono = max(int(existing["last_monotonic_ns"]), monotonic_ns)
                new_seq = (
                    max(int(existing["last_sequence_num"]), sequence_num)
                    if sequence_num is not None and existing["last_sequence_num"] is not None
                    else (
                        sequence_num
                        if sequence_num is not None
                        else existing["last_sequence_num"]
                    )
                )
                self._conn.execute(
                    """
                    UPDATE sources SET
                        source_kind = ?,
                        target_os = COALESCE(?, target_os),
                        target_arch = COALESCE(?, target_arch),
                        qnx_version = COALESCE(?, qnx_version),
                        clock_source = COALESCE(?, clock_source),
                        status = ?,
                        last_seen_utc = ?,
                        last_monotonic_ns = ?,
                        last_sequence_num = ?,
                        events_received = events_received + 1,
                        out_of_order_events = out_of_order_events + ?,
                        clock_errors = clock_errors + ?,
                        sequence_gaps = sequence_gaps + ?,
                        agent_cpu_percent = COALESCE(?, agent_cpu_percent),
                        agent_rss_bytes = COALESCE(?, agent_rss_bytes),
                        ring_buffer_occupancy = COALESCE(?, ring_buffer_occupancy),
                        dropped_events = COALESCE(?, dropped_events)
                    WHERE source_id = ?
                    """,
                    (
                        source_kind,
                        meta.get("target_os"),
                        meta.get("target_arch"),
                        meta.get("qnx_version"),
                        meta.get("clock_source"),
                        status,
                        now,
                        new_mono,
                        new_seq,
                        1 if out_of_order else 0,
                        1 if clock_error else 0,
                        1 if sequence_gap else 0,
                        meta.get("agent_cpu_percent"),
                        meta.get("agent_rss_bytes"),
                        meta.get("ring_buffer_occupancy"),
                        meta.get("dropped_events"),
                        source_id,
                    ),
                )
            self._conn.commit()

    def increment_duplicate(self, source_id: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE sources SET duplicate_events = duplicate_events + 1 WHERE source_id = ?",
                (source_id,),
            )
            self._conn.commit()

    def set_source_status(self, source_id: str, status: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE sources SET status = ? WHERE source_id = ?",
                (status, source_id),
            )
            self._conn.commit()

    def insert_event(
        self,
        event: TelemetryEvent,
        *,
        out_of_order: bool = False,
        received_utc: float | None = None,
    ) -> bool:
        """Persist event; returns False if `(source_id, event_id)` is a duplicate."""
        now = received_utc if received_utc is not None else time.time()
        with self._lock:
            try:
                self._conn.execute(
                    """
                    INSERT INTO events (
                        schema_version, event_id, sequence_num, timestamp_monotonic_ns,
                        timestamp_wall_utc, received_utc, source_id, source_kind,
                        process_id, thread_id, event_type, task_name,
                        measurement, measurement_unit, severity, out_of_order, metadata_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event.schema_version,
                        event.event_id,
                        event.sequence_num,
                        event.timestamp_monotonic_ns,
                        event.timestamp_wall_utc,
                        now,
                        event.source_id,
                        event.source_kind,
                        event.process_id,
                        event.thread_id,
                        event.event_type,
                        event.task_name,
                        event.measurement,
                        event.measurement_unit,
                        event.severity,
                        1 if out_of_order else 0,
                        json.dumps(event.metadata),
                    ),
                )
                self._conn.commit()
                return True
            except sqlite3.IntegrityError:
                return False

    def insert_activation(
        self, evaluation: DeadlineEvaluation, *, received_utc: float | None = None
    ) -> None:
        now = received_utc if received_utc is not None else time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT OR IGNORE INTO task_activations (
                    source_id, source_kind, task_name, process_id, thread_id, event_id,
                    activation_id, valid, error_reason, release_ns, start_ns, completion_ns,
                    period_ns, nominal_release_ns, relative_deadline_ns, execution_budget_ns,
                    scheduling_latency_ns, execution_duration_ns, cpu_time_ns,
                    preemption_overhead_ns, response_time_ns, release_jitter_ns,
                    abs_release_jitter_ns, inter_release_error_ns, absolute_deadline_ns,
                    slack_ns, deadline_met, deadline_overrun_ns, execution_overrun,
                    execution_budget_overrun_ns, consecutive_misses, priority,
                    sched_policy, cpu_core, received_utc
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
                """,
                (
                    evaluation.source_id,
                    evaluation.source_kind,
                    evaluation.task_name,
                    evaluation.process_id,
                    evaluation.thread_id,
                    evaluation.event_id,
                    evaluation.activation_id,
                    1 if evaluation.valid else 0,
                    evaluation.error_reason,
                    evaluation.release_ns,
                    evaluation.start_ns,
                    evaluation.completion_ns,
                    evaluation.period_ns,
                    evaluation.nominal_release_ns,
                    evaluation.relative_deadline_ns,
                    evaluation.execution_budget_ns,
                    evaluation.scheduling_latency_ns,
                    evaluation.execution_duration_ns,
                    evaluation.cpu_time_ns,
                    evaluation.preemption_overhead_ns,
                    evaluation.response_time_ns,
                    evaluation.release_jitter_ns,
                    evaluation.abs_release_jitter_ns,
                    evaluation.inter_release_error_ns,
                    evaluation.absolute_deadline_ns,
                    evaluation.slack_ns,
                    None if evaluation.deadline_met is None else (1 if evaluation.deadline_met else 0),
                    evaluation.deadline_overrun_ns,
                    1 if evaluation.execution_overrun else 0,
                    evaluation.execution_budget_overrun_ns,
                    evaluation.consecutive_misses,
                    evaluation.priority,
                    evaluation.sched_policy,
                    evaluation.cpu_core,
                    now,
                ),
            )
            self._conn.commit()

    def upsert_anomaly(
        self, anomaly: AnomalyRecord, *, received_utc: float | None = None
    ) -> None:
        now = received_utc if received_utc is not None else time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO anomalies (
                    anomaly_id, detected_at_ns, received_utc, source_id, source_kind,
                    process_id, thread_id, task_name, metric_name, observed_value,
                    expected_baseline, deviation_magnitude, unit, severity, algorithm,
                    confidence, evidence_json, supporting_event_ids_json,
                    investigation_steps_json, resolved, resolved_at_ns
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(anomaly_id) DO UPDATE SET
                    detected_at_ns = excluded.detected_at_ns,
                    observed_value = excluded.observed_value,
                    expected_baseline = excluded.expected_baseline,
                    deviation_magnitude = excluded.deviation_magnitude,
                    severity = excluded.severity,
                    algorithm = excluded.algorithm,
                    confidence = excluded.confidence,
                    evidence_json = excluded.evidence_json,
                    supporting_event_ids_json = excluded.supporting_event_ids_json,
                    resolved = excluded.resolved,
                    resolved_at_ns = excluded.resolved_at_ns
                """,
                (
                    anomaly.anomaly_id,
                    anomaly.detected_at_ns,
                    now,
                    anomaly.source_id,
                    anomaly.source_kind,
                    anomaly.process_id,
                    anomaly.thread_id,
                    anomaly.task_name,
                    anomaly.metric_name,
                    anomaly.observed_value,
                    anomaly.expected_baseline,
                    anomaly.deviation_magnitude,
                    anomaly.unit,
                    anomaly.severity,
                    anomaly.algorithm,
                    anomaly.confidence,
                    json.dumps(anomaly.evidence),
                    json.dumps(anomaly.supporting_event_ids),
                    json.dumps(anomaly.investigation_steps),
                    1 if anomaly.resolved else 0,
                    anomaly.resolved_at_ns,
                ),
            )
            self._conn.commit()

    def insert_diagnostic(
        self, report: DiagnosticReport, *, received_utc: float | None = None
    ) -> None:
        now = received_utc if received_utc is not None else time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO diagnostics (
                    diagnostic_id, created_at_ns, received_utc, source_id, source_kind,
                    task_name, process_id, thread_id, category, severity, summary,
                    measurements_json, historical_comparison_json, hypotheses_json,
                    uncertainty_notes_json, recommended_steps_json,
                    supporting_event_ids_json, diagnostic_mode
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report.diagnostic_id,
                    report.created_at_ns,
                    now,
                    report.source_id,
                    report.source_kind,
                    report.task_name,
                    report.process_id,
                    report.thread_id,
                    report.category,
                    report.severity,
                    report.summary,
                    json.dumps(report.measurements),
                    json.dumps(report.historical_comparison),
                    json.dumps([asdict(h) for h in report.hypotheses]),
                    json.dumps(report.uncertainty_notes),
                    json.dumps(report.recommended_steps),
                    json.dumps(report.supporting_event_ids),
                    report.diagnostic_mode,
                ),
            )
            self._conn.commit()

    def record_quarantined_frame(
        self, *, peer: str, reason: str, detail: str, preview: str
    ) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO quarantined_frames (received_utc, peer, reason, detail, preview)
                VALUES (?, ?, ?, ?, ?)
                """,
                (time.time(), peer, reason, detail[:512], preview[:256]),
            )
            self._conn.commit()

    def prune_retention(self, *, max_events: int) -> int:
        """Keep at most `max_events` newest rows in `events` and `task_activations`."""
        deleted = 0
        with self._lock:
            row = self._conn.execute("SELECT COUNT(*) AS c FROM events").fetchone()
            total = int(row["c"]) if row else 0
            if total > max_events:
                excess = total - max_events
                cur = self._conn.execute(
                    "DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY id ASC LIMIT ?)",
                    (excess,),
                )
                deleted += cur.rowcount
            act_row = self._conn.execute("SELECT COUNT(*) AS c FROM task_activations").fetchone()
            act_total = int(act_row["c"]) if act_row else 0
            if act_total > max_events:
                cur = self._conn.execute(
                    "DELETE FROM task_activations WHERE id IN (SELECT id FROM task_activations ORDER BY id ASC LIMIT ?)",
                    (act_total - max_events,),
                )
                deleted += cur.rowcount
            if deleted:
                self._conn.commit()
        return deleted

    def list_sources(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM sources ORDER BY last_seen_utc DESC"
            ).fetchall()
            return [dict(r) for r in rows]

    def query_events(
        self,
        *,
        source_id: str | None = None,
        event_type: str | None = None,
        severity: str | None = None,
        task_name: str | None = None,
        search: str | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if source_id:
            clauses.append("source_id = ?")
            params.append(source_id)
        if event_type:
            clauses.append("event_type = ?")
            params.append(event_type)
        if severity:
            clauses.append("severity = ?")
            params.append(severity)
        if task_name:
            clauses.append("task_name = ?")
            params.append(task_name)
        if search:
            clauses.append("(task_name LIKE ? OR event_type LIKE ? OR metadata_json LIKE ? OR event_id LIKE ?)")
            pattern = f"%{search}%"
            params.extend([pattern, pattern, pattern, pattern])

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM events {where} ORDER BY timestamp_monotonic_ns DESC, id DESC LIMIT ?"
        params.append(min(max(limit, 1), 2000))
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        results: list[dict[str, Any]] = []
        for row in rows:
            d = dict(row)
            d["metadata"] = json.loads(d.pop("metadata_json"))
            d["out_of_order"] = bool(d["out_of_order"])
            results.append(d)
        return results

    def query_activations(
        self,
        *,
        source_id: str | None = None,
        task_name: str | None = None,
        only_invalid: bool = False,
        only_missed: bool = False,
        limit: int = 250,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if source_id:
            clauses.append("source_id = ?")
            params.append(source_id)
        if task_name:
            clauses.append("task_name = ?")
            params.append(task_name)
        if only_invalid:
            clauses.append("valid = 0")
        elif only_missed:
            clauses.append("valid = 1 AND deadline_met = 0")

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM task_activations {where} ORDER BY release_ns DESC LIMIT ?"
        params.append(min(max(limit, 1), 2000))
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["valid"] = bool(d["valid"])
            d["deadline_met"] = None if d["deadline_met"] is None else bool(d["deadline_met"])
            d["execution_overrun"] = bool(d["execution_overrun"])
            out.append(d)
        return list(reversed(out))

    def query_anomalies(
        self,
        *,
        source_id: str | None = None,
        severity: str | None = None,
        task_name: str | None = None,
        metric_name: str | None = None,
        resolved: bool | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if source_id:
            clauses.append("source_id = ?")
            params.append(source_id)
        if severity:
            clauses.append("severity = ?")
            params.append(severity)
        if task_name:
            clauses.append("task_name = ?")
            params.append(task_name)
        if metric_name:
            clauses.append("metric_name = ?")
            params.append(metric_name)
        if resolved is not None:
            clauses.append("resolved = ?")
            params.append(1 if resolved else 0)

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM anomalies {where} ORDER BY detected_at_ns DESC LIMIT ?"
        params.append(min(max(limit, 1), 1000))
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        results = []
        for r in rows:
            d = dict(r)
            d["evidence"] = json.loads(d.pop("evidence_json"))
            d["supporting_event_ids"] = json.loads(d.pop("supporting_event_ids_json"))
            d["investigation_steps"] = json.loads(d.pop("investigation_steps_json"))
            d["resolved"] = bool(d["resolved"])
            results.append(d)
        return results

    def query_diagnostics(
        self,
        *,
        source_id: str | None = None,
        task_name: str | None = None,
        category: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if source_id:
            clauses.append("source_id = ?")
            params.append(source_id)
        if task_name:
            clauses.append("task_name = ?")
            params.append(task_name)
        if category:
            clauses.append("category = ?")
            params.append(category)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM diagnostics {where} ORDER BY created_at_ns DESC LIMIT ?"
        params.append(min(max(limit, 1), 500))
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        results = []
        for r in rows:
            d = dict(r)
            d["measurements"] = json.loads(d.pop("measurements_json"))
            d["historical_comparison"] = json.loads(d.pop("historical_comparison_json"))
            d["hypotheses"] = json.loads(d.pop("hypotheses_json"))
            d["uncertainty_notes"] = json.loads(d.pop("uncertainty_notes_json"))
            d["recommended_steps"] = json.loads(d.pop("recommended_steps_json"))
            d["supporting_event_ids"] = json.loads(d.pop("supporting_event_ids_json"))
            results.append(d)
        return results

    def query_latest_snapshots(
        self, event_type: str, *, source_id: str | None = None
    ) -> list[dict[str, Any]]:
        """Return latest `process_snapshot` or `thread_snapshot` per entity."""
        params: list[Any] = [event_type]
        extra = ""
        if source_id:
            extra = "AND source_id = ?"
            params.append(source_id)
        sql = f"""
            SELECT e.* FROM events e
            INNER JOIN (
                SELECT source_id, process_id, thread_id, task_name, MAX(id) AS max_id
                FROM events
                WHERE event_type = ? {extra}
                GROUP BY source_id, process_id, thread_id, task_name
            ) latest ON e.id = latest.max_id
            ORDER BY e.process_id ASC, e.thread_id ASC
        """
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["metadata"] = json.loads(d.pop("metadata_json"))
            out.append(d)
        return out

    def query_system_series(
        self, *, source_id: str | None = None, limit: int = 200
    ) -> dict[str, list[dict[str, Any]]]:
        cpu_rows = self.query_events(
            source_id=source_id, event_type="cpu_sample", limit=limit
        )
        mem_rows = self.query_events(
            source_id=source_id, event_type="memory_sample", limit=limit
        )
        return {
            "cpu": list(reversed(cpu_rows)),
            "memory": list(reversed(mem_rows)),
        }

    def get_counts(self) -> dict[str, int]:
        with self._lock:
            e = self._conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]
            a = self._conn.execute("SELECT COUNT(*) FROM task_activations").fetchone()[0]
            m = self._conn.execute(
                "SELECT COUNT(*) FROM task_activations WHERE valid = 1 AND deadline_met = 0"
            ).fetchone()[0]
            aa = self._conn.execute(
                "SELECT COUNT(*) FROM anomalies WHERE resolved = 0"
            ).fetchone()[0]
            ta = self._conn.execute("SELECT COUNT(*) FROM anomalies").fetchone()[0]
            d = self._conn.execute("SELECT COUNT(*) FROM diagnostics").fetchone()[0]
            q = self._conn.execute("SELECT COUNT(*) FROM quarantined_frames").fetchone()[0]
            return {
                "events": int(e),
                "activations": int(a),
                "deadline_violations": int(m),
                "active_anomalies": int(aa),
                "total_anomalies": int(ta),
                "diagnostics": int(d),
                "quarantined_frames": int(q),
            }

    def get_db_size_bytes(self) -> int:
        if self.db_path == ":memory:" or not os.path.exists(self.db_path):
            return 0
        return os.path.getsize(self.db_path)
