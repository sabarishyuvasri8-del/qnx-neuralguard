"""End-to-end tests for Scenarios A-H, FastAPI endpoints, and WebSocket stream."""

from __future__ import annotations

import json
import time

from fastapi.testclient import TestClient

from neuralguard.api.app import create_app
from neuralguard.config import HostConfig


def _new_client(tmp_path) -> TestClient:
    cfg = HostConfig(db_path=str(tmp_path / "test.db"))
    app = create_app(cfg, enable_tcp_server=False, enable_gap_watchdog=False)
    return TestClient(app)


def test_scenario_a_normal_workload(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        res = client.post("/api/simulator/run/A", json={"reset_first": True})
        assert res.status_code == 200
        overview = client.get("/api/overview").json()
        assert overview["demo_mode_active"] is True
        assert overview["qnx_target_connected"] is False
        assert overview["total_deadline_violations"] == 0
        assert overview["active_anomalies"] == 0
        assert overview["active_monitored_tasks"] == 2


def test_scenario_b_execution_overrun_and_diagnostics(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        res = client.post("/api/simulator/run/B", json={"reset_first": True})
        assert res.status_code == 200
        overview = client.get("/api/overview").json()
        assert overview["total_execution_overruns"] == 9  # 3 budget-only + 6 deadline misses
        assert overview["total_deadline_violations"] == 6
        assert overview["active_anomalies"] >= 1

        diags = client.get("/api/diagnostics").json()["diagnostics"]
        assert any(d["category"] == "execution_overrun" for d in diags)
        assert any(d["category"] == "deadline_violation" for d in diags)


def test_scenario_c_deadline_miss_streak(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        client.post("/api/simulator/run/C", json={"reset_first": True})
        tasks = client.get("/api/tasks").json()["tasks"]
        ctrl = next(t for t in tasks if t["task_name"] == "control_loop")
        assert ctrl["missed_deadlines"] == 6
        assert ctrl["max_consecutive_misses"] == 6

        anoms = client.get("/api/anomalies", params={"resolved": False}).json()["anomalies"]
        assert any(a["algorithm"] == "deadline_escalation" for a in anoms)


def test_scenario_d_gradual_degradation(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        client.post("/api/simulator/run/D", json={"reset_first": True})
        anoms = client.get("/api/anomalies").json()["anomalies"]
        assert any(
            a["metric_name"] in ("execution_duration_ns", "response_time_ns")
            for a in anoms
        )


def test_scenario_e_memory_growth(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        client.post("/api/simulator/run/E", json={"reset_first": True})
        anoms = client.get("/api/anomalies", params={"metric_name": "memory_rss_bytes"}).json()[
            "anomalies"
        ]
        assert len(anoms) >= 1
        assert anoms[0]["algorithm"] == "linear_trend_growth"
        assert anoms[0]["evidence"]["r_squared"] > 0.90

        diags = client.get("/api/diagnostics", params={"category": "resource_growth"}).json()[
            "diagnostics"
        ]
        assert len(diags) >= 1


def test_scenario_f_telemetry_interruption(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        res = client.post("/api/simulator/run/F", json={"reset_first": True})
        assert res.json()["gaps_triggered"] == 1
        overview = client.get("/api/overview").json()
        assert overview["target_connected"] is False
        assert overview["primary_source"]["status"] == "interrupted"
        anoms = client.get("/api/anomalies", params={"metric_name": "telemetry_interruption_sec"}).json()[
            "anomalies"
        ]
        assert len(anoms) == 1


def test_scenario_g_cpu_contention_attribution(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        client.post("/api/simulator/run/G", json={"reset_first": True})
        diags = client.get("/api/diagnostics", params={"category": "deadline_violation"}).json()[
            "diagnostics"
        ]
        assert len(diags) >= 1
        assert any(
            "scheduling contention" in d["hypotheses"][0]["title"].lower()
            for d in diags
        )


def test_scenario_h_recovery_resolves_anomalies(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        client.post("/api/simulator/run/H", json={"reset_first": True})
        active = client.get("/api/anomalies", params={"resolved": False}).json()["anomalies"]
        resolved = client.get("/api/anomalies", params={"resolved": True}).json()["anomalies"]
        assert len(resolved) >= 1
        assert not any(a["metric_name"] == "consecutive_deadline_misses" for a in active)


def test_api_endpoints_config_processes_events_and_websocket(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        client.post("/api/simulator/run/B", json={"reset_first": True})
        procs = client.get("/api/processes").json()
        assert len(procs["processes"]) >= 1
        assert len(procs["threads"]) >= 1

        acts = client.get("/api/activations", params={"only_missed": True}).json()["activations"]
        assert len(acts) == 6

        evts = client.get("/api/events", params={"search": "sensor_pipeline"}).json()["events"]
        assert len(evts) >= 1

        cfg_get = client.get("/api/config").json()
        assert cfg_get["host_only"] is True

        cfg_put = client.put("/api/config", json={"zscore_warning": 3.5}).json()
        assert cfg_put["thresholds"]["zscore_warning"] == 3.5

        # Test WebSocket stream receives real-time update on HTTP telemetry ingest
        with client.websocket_connect("/ws/stream") as ws:
            hello = json.loads(ws.receive_text())
            assert hello["type"] == "hello"

            live_evt = {
                "schema_version": "1.0",
                "event_id": f"ws-live-{time.time_ns()}",
                "sequence_num": 9999,
                "timestamp_monotonic_ns": 99_000_000_000,
                "source_id": "sim-scenario-b",
                "source_kind": "synthetic",
                "process_id": 4100,
                "thread_id": 1,
                "event_type": "cpu_sample",
                "task_name": "system",
                "measurement": 45.0,
                "measurement_unit": "percent",
                "severity": "info",
                "metadata": {},
            }
            post_res = client.post("/api/telemetry/ingest", json=live_evt)
            assert post_res.status_code == 200
            msg = json.loads(ws.receive_text())
            assert msg["type"] == "telemetry_update"
            assert msg["event_id"] == live_evt["event_id"]


def test_simulator_runner_streams_over_real_tcp_socket(tmp_path) -> None:
    import sys
    from pathlib import Path

    repo_root = str(Path(__file__).resolve().parents[2])
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)
    from simulator.runner import stream_scenario_over_tcp

    cfg = HostConfig(
        db_path=str(tmp_path / "tcp_e2e.db"),
        ingest_host="127.0.0.1",
        ingest_port=0,
    )
    app = create_app(cfg, enable_tcp_server=True, enable_gap_watchdog=False)
    with TestClient(app) as client:
        tcp_port = app.state.tcp_server.bound_port
        sent = stream_scenario_over_tcp(
            scenario="B",
            host="127.0.0.1",
            port=tcp_port,
            delay_ms=0.0,
            source_id="sim-tcp-e2e",
        )
        assert sent > 0
        # Allow asyncio event loop brief tick to drain buffered lines
        time.sleep(0.15)
        overview = client.get("/api/overview").json()
        assert overview["demo_mode_active"] is True
        assert overview["total_deadline_violations"] == 6
        assert overview["primary_source"]["source_id"] == "sim-tcp-e2e"


def test_showcase_scenario_populates_all_views(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        res = client.post("/api/simulator/run/SHOWCASE", json={"reset_first": True})
        assert res.status_code == 200
        overview = client.get("/api/overview").json()
        assert overview["demo_mode_active"] is True
        assert overview["active_monitored_tasks"] == 3
        assert overview["total_deadline_violations"] == 6
        assert overview["total_execution_overruns"] == 9
        assert overview["active_anomalies"] >= 2

        anoms = client.get("/api/anomalies").json()["anomalies"]
        assert any(a["metric_name"] == "memory_rss_bytes" for a in anoms)
        assert any(a["metric_name"] == "execution_duration_ns" for a in anoms)

        procs = client.get("/api/processes").json()
        assert len(procs["processes"]) >= 3
        assert len(procs["threads"]) >= 4


def test_postmortem_export_ai_brief_benchmark_and_trace_replay(tmp_path) -> None:
    with _new_client(tmp_path) as client:
        res = client.post("/api/simulator/run/B", json={"reset_first": True})
        assert res.status_code == 200

        diags = client.get("/api/diagnostics").json()["diagnostics"]
        assert len(diags) >= 1
        diag_id = diags[0]["diagnostic_id"]

        md_resp = client.get(f"/api/diagnostics/{diag_id}/export?format=markdown")
        assert md_resp.status_code == 200
        assert "QNX NeuralGuard Incident Post-Mortem" in md_resp.text
        assert diag_id in md_resp.text

        json_resp = client.get(f"/api/diagnostics/{diag_id}/export?format=json")
        assert json_resp.status_code == 200
        assert json_resp.json()["advisory_only"] is True

        brief_resp = client.post(f"/api/diagnostics/{diag_id}/brief", json={"use_llm": False})
        assert brief_resp.status_code == 200
        brief_data = brief_resp.json()
        assert brief_data["mode"] == "deterministic_fallback"
        assert brief_data["advisory_only"] is True
        assert len(brief_data["brief"]) > 20

        bench_resp = client.get("/api/benchmark")
        assert bench_resp.status_code == 200
        assert "available" in bench_resp.json()

        trace_resp = client.get("/api/traces/export?limit=100")
        assert trace_resp.status_code == 200
        ndjson = trace_resp.text
        assert len(ndjson.splitlines()) > 0

        replay_resp = client.post("/api/traces/replay", json={"ndjson": ndjson, "reset_first": True})
        assert replay_resp.status_code == 200
        replay_data = replay_resp.json()
        assert replay_data["events_accepted"] > 0
        assert replay_data["events_rejected"] == 0
