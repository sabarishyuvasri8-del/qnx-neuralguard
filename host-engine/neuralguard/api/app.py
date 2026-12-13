"""FastAPI host engine server exposing telemetry, diagnostics, and WebSocket stream."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import sys
import time
import urllib.request
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from ..collectors.telemetry_collector import TelemetryCollector
from ..config import HostConfig, ThresholdConfig
from ..protocols.transport import TcpNdjsonServer
from ..storage.sqlite_store import SQLiteStore


class HostConfigUpdateRequest(BaseModel):
    """Host-side configuration update (never mutates target scheduling)."""

    zscore_warning: float | None = Field(default=None, ge=1.0, le=20.0)
    zscore_critical: float | None = Field(default=None, ge=1.5, le=30.0)
    mad_warning: float | None = Field(default=None, ge=1.0, le=20.0)
    ewma_alpha: float | None = Field(default=None, gt=0.01, lt=1.0)
    consecutive_miss_critical: int | None = Field(default=None, ge=1, le=100)
    telemetry_gap_timeout_sec: float | None = Field(default=None, ge=0.5, le=300.0)
    enable_isolation_forest: bool | None = None
    retention_max_events: int | None = Field(default=None, ge=100, le=5_000_000)


class TaskOverrideRequest(BaseModel):
    """Host-side deadline evaluation threshold override."""

    task_name: str = Field(min_length=1, max_length=128)
    relative_deadline_ns: int | None = Field(default=None, gt=0)
    execution_budget_ns: int | None = Field(default=None, gt=0)


class SimulatorRunRequest(BaseModel):
    reset_first: bool = True
    source_id: str | None = None
    simulate_gap_sec: float | None = Field(default=None, ge=0.0, le=120.0)


class TraceReplayRequest(BaseModel):
    ndjson: str = Field(min_length=1, max_length=2_000_000)
    reset_first: bool = True


class DiagnosticBriefRequest(BaseModel):
    use_llm: bool = False


def _load_simulator_module():
    repo_root = Path(__file__).resolve().parents[3]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    from simulator import scenarios  # type: ignore import-not-found

    return scenarios


def create_app(
    config: HostConfig | None = None,
    *,
    enable_tcp_server: bool = True,
    enable_gap_watchdog: bool = True,
) -> FastAPI:
    cfg = config or HostConfig()
    store = SQLiteStore(cfg.db_path)
    collector = TelemetryCollector(cfg, store)

    tcp_server = TcpNdjsonServer(
        host=cfg.ingest_host,
        port=cfg.ingest_port,
        on_frame=collector.ingest_raw_frame,
        on_disconnect=collector.handle_peer_disconnect,
        max_frame_bytes=cfg.max_frame_bytes,
        max_connections=cfg.max_connections,
        idle_timeout_sec=cfg.socket_idle_timeout_sec,
    )

    ws_clients: set[WebSocket] = set()
    watchdog_task: asyncio.Task[None] | None = None

    async def _ws_broadcast(payload: dict[str, Any]) -> None:
        if not ws_clients:
            return
        text = json.dumps(payload, default=str)
        dead: list[WebSocket] = []
        for ws in list(ws_clients):
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        for ws in dead:
            ws_clients.discard(ws)

    collector.subscribe(_ws_broadcast)

    async def _gap_watchdog_loop() -> None:
        while True:
            await asyncio.sleep(1.0)
            await collector.check_telemetry_gaps()

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI):
        nonlocal watchdog_task
        if enable_tcp_server:
            await tcp_server.start()
        if enable_gap_watchdog:
            watchdog_task = asyncio.create_task(_gap_watchdog_loop())
        try:
            yield
        finally:
            if watchdog_task is not None:
                watchdog_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await watchdog_task
            if enable_tcp_server:
                await tcp_server.stop()
            store.close()

    app = FastAPI(
        title="QNX NeuralGuard Host Engine",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ],
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT"],
        allow_headers=["Content-Type"],
    )

    app.state.config = cfg
    app.state.store = store
    app.state.collector = collector
    app.state.tcp_server = tcp_server

    @app.get("/api/health")
    def get_health() -> dict[str, Any]:
        return {
            "status": "ok",
            "tcp_ingest": {
                "enabled": enable_tcp_server,
                "host": cfg.ingest_host,
                "port": tcp_server.bound_port if enable_tcp_server else cfg.ingest_port,
                "stats": asdict(tcp_server.stats),
            },
            "collector_metrics": asdict(collector.metrics),
            "db_size_bytes": store.get_db_size_bytes(),
            "counts": store.get_counts(),
        }

    @app.get("/api/overview")
    def get_overview(source_id: str | None = None) -> dict[str, Any]:
        sources = store.list_sources()
        selected_sources = (
            [s for s in sources if s["source_id"] == source_id] if source_id else sources
        )
        summaries = collector.deadline_engine.list_summaries(source_id=source_id)
        counts = store.get_counts()
        series = store.query_system_series(source_id=source_id, limit=1)
        latest_cpu = series["cpu"][-1]["measurement"] if series["cpu"] else None
        latest_mem = series["memory"][-1]["measurement"] if series["memory"] else None

        primary_source = selected_sources[0] if selected_sources else None
        demo_mode_active = any(s["source_kind"] == "synthetic" for s in selected_sources)
        qnx_connected = any(
            s["source_kind"] == "qnx_target" and s["status"] == "connected"
            for s in selected_sources
        )

        return {
            "host_status": "online",
            "target_connected": any(s["status"] == "connected" for s in selected_sources),
            "qnx_target_connected": qnx_connected,
            "demo_mode_active": demo_mode_active,
            "sources": selected_sources,
            "primary_source": {
                "source_id": primary_source["source_id"],
                "source_kind": primary_source["source_kind"],
                "status": primary_source["status"],
                "target_os": primary_source["target_os"],
                "target_arch": primary_source["target_arch"],
                "qnx_version": primary_source["qnx_version"],
                "last_seen_utc": primary_source["last_seen_utc"],
                "last_monotonic_ns": primary_source["last_monotonic_ns"],
                "agent_cpu_percent": primary_source["agent_cpu_percent"],
                "agent_rss_bytes": primary_source["agent_rss_bytes"],
                "ring_buffer_occupancy": primary_source["ring_buffer_occupancy"],
                "dropped_events": primary_source["dropped_events"],
            }
            if primary_source
            else None,
            "cpu_utilization_percent": latest_cpu,
            "memory_utilization_bytes": latest_mem,
            "active_monitored_tasks": len(summaries),
            "total_deadline_violations": sum(s.missed_deadlines for s in summaries),
            "total_execution_overruns": sum(s.execution_overruns for s in summaries),
            "active_anomalies": counts["active_anomalies"],
            "total_anomalies": counts["total_anomalies"],
            "diagnostics_count": counts["diagnostics"],
            "quarantined_frames": counts["quarantined_frames"],
            "collector_metrics": asdict(collector.metrics),
        }

    @app.get("/api/tasks")
    def get_tasks(source_id: str | None = None) -> dict[str, Any]:
        summaries = [
            asdict(s) for s in collector.deadline_engine.list_summaries(source_id=source_id)
        ]
        return {"tasks": summaries}

    @app.get("/api/activations")
    def get_activations(
        source_id: str | None = None,
        task_name: str | None = None,
        only_missed: bool = False,
        only_invalid: bool = False,
        limit: int = Query(default=250, ge=1, le=2000),
    ) -> dict[str, Any]:
        rows = store.query_activations(
            source_id=source_id,
            task_name=task_name,
            only_missed=only_missed,
            only_invalid=only_invalid,
            limit=limit,
        )
        return {"activations": rows}

    @app.get("/api/timeseries")
    def get_timeseries(
        source_id: str | None = None,
        limit: int = Query(default=200, ge=1, le=2000),
    ) -> dict[str, Any]:
        return store.query_system_series(source_id=source_id, limit=limit)

    @app.get("/api/anomalies")
    def get_anomalies(
        source_id: str | None = None,
        severity: str | None = None,
        task_name: str | None = None,
        metric_name: str | None = None,
        resolved: bool | None = None,
        limit: int = Query(default=200, ge=1, le=1000),
    ) -> dict[str, Any]:
        rows = store.query_anomalies(
            source_id=source_id,
            severity=severity,
            task_name=task_name,
            metric_name=metric_name,
            resolved=resolved,
            limit=limit,
        )
        return {"anomalies": rows}

    @app.get("/api/diagnostics")
    def get_diagnostics(
        source_id: str | None = None,
        task_name: str | None = None,
        category: str | None = None,
        limit: int = Query(default=100, ge=1, le=500),
    ) -> dict[str, Any]:
        rows = store.query_diagnostics(
            source_id=source_id,
            task_name=task_name,
            category=category,
            limit=limit,
        )
        return {"diagnostics": rows}

    def _find_diagnostic(diagnostic_id: str) -> dict[str, Any]:
        rows = store.query_diagnostics(limit=500)
        for row in rows:
            if row.get("diagnostic_id") == diagnostic_id:
                return row
        raise HTTPException(status_code=404, detail=f"Diagnostic '{diagnostic_id}' not found")

    @app.get("/api/diagnostics/{diagnostic_id}/export")
    def export_diagnostic(
        diagnostic_id: str,
        format: str = Query(default="markdown", pattern="^(markdown|json)$"),
    ):
        diag = _find_diagnostic(diagnostic_id)
        if format == "json":
            return {"report_type": "qnx_neuralguard_post_mortem", "advisory_only": True, "diagnostic": diag}

        lines = [
            f"# QNX NeuralGuard Incident Post-Mortem — `{diag['task_name']}`",
            "",
            f"- **Diagnostic ID:** `{diag['diagnostic_id']}`",
            f"- **Source:** `{diag['source_id']}` (`{diag['source_kind']}`)",
            f"- **Category:** `{diag['category']}` · **Severity:** `{diag['severity']}`",
            f"- **Timestamp (monotonic ns):** `{diag['created_at_ns']}`",
            f"- **Mode:** `{diag['diagnostic_mode']}` (Advisory only — never alters RTOS scheduling)",
            "",
            "## Summary",
            diag["summary"],
            "",
            "## Supporting Measurements",
            "```json",
            json.dumps(diag.get("measurements", {}), indent=2),
            "```",
            "",
            "## Historical Comparison",
            "```json",
            json.dumps(diag.get("historical_comparison", {}), indent=2),
            "```",
            "",
            "## Ranked Hypotheses (Unconfirmed Until Verified on Target)",
        ]
        for hyp in diag.get("hypotheses", []):
            lines.append(f"### #{hyp['rank']}: {hyp['title']} (Likelihood: {hyp['likelihood']})")
            lines.append(hyp["rationale"])
            for step in hyp.get("verification_steps", []):
                lines.append(f"- Verify: {step}")
            lines.append("")

        if diag.get("uncertainty_notes"):
            lines.append("## Confidence & Uncertainty Notes")
            for note in diag["uncertainty_notes"]:
                lines.append(f"- {note}")
            lines.append("")

        if diag.get("supporting_event_ids"):
            lines.append("## Supporting Event IDs")
            lines.append(", ".join(f"`{eid}`" for eid in diag["supporting_event_ids"]))

        return PlainTextResponse(content="\n".join(lines), media_type="text/markdown; charset=utf-8")

    @app.post("/api/diagnostics/{diagnostic_id}/brief")
    def generate_diagnostic_brief(
        diagnostic_id: str,
        body: DiagnosticBriefRequest | None = None,
    ) -> dict[str, Any]:
        req = body or DiagnosticBriefRequest()
        diag = _find_diagnostic(diagnostic_id)

        top_hyp = (diag.get("hypotheses") or [{}])[0]
        deterministic_brief = (
            f"[Advisory Summary · Deterministic] {diag['summary']} "
            f"Top unconfirmed hypothesis: #{top_hyp.get('rank', 1)} {top_hyp.get('title', 'Inspect task contention')} "
            f"({top_hyp.get('likelihood', 'unknown')} likelihood). "
            f"Traceable to {len(diag.get('supporting_event_ids', []))} recorded event(s); "
            f"no scheduling or priority changes were performed."
        )

        api_key = os.environ.get("OPENAI_API_KEY", "").strip()
        if not req.use_llm or not api_key:
            return {
                "diagnostic_id": diagnostic_id,
                "mode": "deterministic_fallback",
                "advisory_only": True,
                "reason": "Optional LLM disabled or OPENAI_API_KEY not set; using deterministic evidence brief.",
                "brief": deterministic_brief,
            }

        prompt_payload = {
            "task_name": diag["task_name"],
            "source_kind": diag["source_kind"],
            "summary": diag["summary"],
            "measurements": diag.get("measurements", {}),
            "historical_comparison": diag.get("historical_comparison", {}),
            "top_hypotheses": diag.get("hypotheses", [])[:3],
            "uncertainty_notes": diag.get("uncertainty_notes", []),
        }
        req_body = json.dumps(
            {
                "model": os.environ.get("NEURALGUARD_LLM_MODEL", "gpt-4o-mini"),
                "temperature": 0.1,
                "max_tokens": 220,
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "You are an advisory embedded systems diagnostic assistant for QNX NeuralGuard. "
                            "Summarize ONLY the provided telemetry evidence in 3 concise sentences. "
                            "Never claim unverified root causes as confirmed, and never recommend automatic scheduling changes."
                        ),
                    },
                    {"role": "user", "content": json.dumps(prompt_payload)},
                ],
            }
        ).encode("utf-8")

        try:
            http_req = urllib.request.Request(
                "https://api.openai.com/v1/chat/completions",
                data=req_body,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                },
                method="POST",
            )
            with urllib.request.urlopen(http_req, timeout=8) as resp:
                parsed = json.loads(resp.read().decode("utf-8"))
                content = parsed["choices"][0]["message"]["content"].strip()
                return {
                    "diagnostic_id": diagnostic_id,
                    "mode": "llm_advisory",
                    "advisory_only": True,
                    "brief": content,
                }
        except Exception as exc:
            return {
                "diagnostic_id": diagnostic_id,
                "mode": "deterministic_fallback",
                "advisory_only": True,
                "reason": f"LLM request unavailable ({type(exc).__name__}); fell back to deterministic brief.",
                "brief": deterministic_brief,
            }

    @app.get("/api/benchmark")
    def get_overhead_benchmark() -> dict[str, Any]:
        bench_path = Path(__file__).resolve().parents[3] / "test-results" / "overhead-benchmark.json"
        if not bench_path.exists():
            return {"available": False}
        try:
            data = json.loads(bench_path.read_text(encoding="utf-8"))
            return {"available": True, **data}
        except Exception:
            return {"available": False}

    @app.get("/api/traces/export")
    def export_trace_ndjson(limit: int = Query(default=500, ge=1, le=5000)) -> PlainTextResponse:
        rows = list(reversed(store.query_events(limit=limit)))
        host_derived = {"deadline_violation", "anomaly_detected", "telemetry_interruption"}
        seen_ids: set[str] = set()
        lines = []
        for row in rows:
            if row["event_type"] in host_derived or row["event_id"] in seen_ids:
                continue
            seen_ids.add(row["event_id"])
            lines.append(
                json.dumps(
                    {
                        "schema_version": row.get("schema_version", "1.0"),
                        "event_id": row["event_id"],
                        "sequence_num": row.get("sequence_num"),
                        "timestamp_monotonic_ns": row["timestamp_monotonic_ns"],
                        "source_id": row["source_id"],
                        "source_kind": row["source_kind"],
                        "process_id": row.get("process_id"),
                        "thread_id": row.get("thread_id"),
                        "event_type": row["event_type"],
                        "task_name": row.get("task_name"),
                        "measurement": row.get("measurement"),
                        "measurement_unit": row.get("measurement_unit"),
                        "severity": row.get("severity", "info"),
                        "metadata": row.get("metadata", {}),
                    }
                )
            )
        return PlainTextResponse(content="\n".join(lines) + ("\n" if lines else ""), media_type="application/x-ndjson")

    @app.post("/api/traces/replay")
    async def replay_trace_ndjson(body: TraceReplayRequest) -> dict[str, Any]:
        raw_lines = [ln.strip() for ln in body.ndjson.splitlines() if ln.strip()]
        if len(raw_lines) > 5000:
            raise HTTPException(status_code=400, detail="Trace replay capped at 5000 frames")
        if body.reset_first:
            collector.reset_state()
        accepted = 0
        rejected = 0
        for ln in raw_lines:
            res = await collector.ingest_raw_frame(ln, peer="trace-replay")
            if res.get("accepted"):
                accepted += 1
            else:
                rejected += 1
        return {
            "frames_total": len(raw_lines),
            "events_accepted": accepted,
            "events_rejected": rejected,
            "counts": store.get_counts(),
        }

    @app.get("/api/processes")
    def get_processes(source_id: str | None = None) -> dict[str, Any]:
        procs = store.query_latest_snapshots("process_snapshot", source_id=source_id)
        threads = store.query_latest_snapshots("thread_snapshot", source_id=source_id)
        return {"processes": procs, "threads": threads}

    @app.get("/api/events")
    def get_events(
        source_id: str | None = None,
        event_type: str | None = None,
        severity: str | None = None,
        task_name: str | None = None,
        search: str | None = None,
        limit: int = Query(default=200, ge=1, le=2000),
    ) -> dict[str, Any]:
        rows = store.query_events(
            source_id=source_id,
            event_type=event_type,
            severity=severity,
            task_name=task_name,
            search=search,
            limit=limit,
        )
        return {"events": rows}

    @app.get("/api/config")
    def get_config() -> dict[str, Any]:
        return {
            "host_only": True,
            "note": "Settings affect host-side analysis and retention only. Target QNX scheduling is never altered by the host.",
            "db_path": cfg.db_path,
            "ingest_host": cfg.ingest_host,
            "ingest_port": cfg.ingest_port,
            "auth_enabled": bool(cfg.ingest_token),
            "diagnostic_mode": cfg.diagnostic_mode,
            "retention_max_events": cfg.retention_max_events,
            "thresholds": asdict(cfg.thresholds),
            "task_overrides": collector.deadline_engine.get_task_overrides(),
        }

    @app.put("/api/config")
    def update_config(body: HostConfigUpdateRequest) -> dict[str, Any]:
        th: ThresholdConfig = cfg.thresholds
        for field_name in (
            "zscore_warning",
            "zscore_critical",
            "mad_warning",
            "ewma_alpha",
            "consecutive_miss_critical",
            "telemetry_gap_timeout_sec",
            "enable_isolation_forest",
        ):
            val = getattr(body, field_name)
            if val is not None:
                setattr(th, field_name, val)
        if body.retention_max_events is not None:
            cfg.retention_max_events = body.retention_max_events
        collector.anomaly_engine.update_thresholds(th)
        return get_config()

    @app.put("/api/config/task-override")
    def update_task_override(body: TaskOverrideRequest) -> dict[str, Any]:
        collector.deadline_engine.set_task_override(
            body.task_name,
            relative_deadline_ns=body.relative_deadline_ns,
            execution_budget_ns=body.execution_budget_ns,
        )
        return {"task_overrides": collector.deadline_engine.get_task_overrides()}

    @app.post("/api/telemetry/ingest")
    async def ingest_http_event(payload: dict[str, Any]) -> dict[str, Any]:
        raw = json.dumps(payload).encode("utf-8")
        res = await collector.ingest_raw_frame(raw, peer="http-api")
        if not res.get("accepted"):
            raise HTTPException(status_code=400, detail=res)
        return res

    @app.get("/api/simulator/scenarios")
    def list_simulator_scenarios() -> dict[str, Any]:
        mod = _load_simulator_module()
        return {"scenarios": mod.SCENARIO_CATALOG}

    @app.post("/api/simulator/run/{scenario}")
    async def run_simulator_scenario(
        scenario: str,
        body: SimulatorRunRequest | None = None,
    ) -> dict[str, Any]:
        req = body or SimulatorRunRequest()
        mod = _load_simulator_module()
        code = scenario.upper().strip()
        if code not in mod.SCENARIO_CATALOG:
            raise HTTPException(status_code=404, detail=f"Unknown scenario '{scenario}'")

        if req.reset_first:
            collector.reset_state()

        events = mod.generate_scenario_events(code, source_id=req.source_id)
        accepted = 0
        for evt in events:
            raw = json.dumps(evt)
            res = await collector.ingest_raw_frame(raw, peer="synthetic-simulator")
            if res.get("accepted"):
                accepted += 1

        gaps_triggered = 0
        if code == "F" or req.simulate_gap_sec is not None:
            gap_sec = req.simulate_gap_sec if req.simulate_gap_sec is not None else (
                cfg.thresholds.telemetry_gap_timeout_sec + 1.0
            )
            gaps = await collector.check_telemetry_gaps(now_utc=time.time() + gap_sec)
            gaps_triggered = len(gaps)

        return {
            "scenario": code,
            "source_kind": "synthetic",
            "events_generated": len(events),
            "events_accepted": accepted,
            "gaps_triggered": gaps_triggered,
            "counts": store.get_counts(),
        }

    @app.post("/api/reset")
    def reset_host_state() -> dict[str, Any]:
        collector.reset_state()
        return {"status": "reset", "counts": store.get_counts()}

    @app.websocket("/ws/stream")
    async def websocket_stream(websocket: WebSocket) -> None:
        await websocket.accept()
        ws_clients.add(websocket)
        try:
            await websocket.send_text(
                json.dumps({"type": "hello", "counts": store.get_counts()})
            )
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            ws_clients.discard(websocket)
        except Exception:
            ws_clients.discard(websocket)

    return app


app = create_app()
