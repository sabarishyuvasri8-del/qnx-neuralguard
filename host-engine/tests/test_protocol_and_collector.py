"""Protocol validation, collector edge-cases, and TCP transport tests."""

from __future__ import annotations

import asyncio
import json

import pytest

from neuralguard.collectors.telemetry_collector import TelemetryCollector
from neuralguard.config import HostConfig
from neuralguard.protocols.schema import MAX_FRAME_BYTES, SchemaValidationError, parse_telemetry_frame
from neuralguard.protocols.transport import TcpNdjsonServer
from neuralguard.storage.sqlite_store import SQLiteStore


def _valid_payload(event_id: str = "ev-1", seq: int = 1, ts: int = 1_000_000) -> dict:
    return {
        "schema_version": "1.0",
        "event_id": event_id,
        "sequence_num": seq,
        "timestamp_monotonic_ns": ts,
        "source_id": "test-node",
        "source_kind": "synthetic",
        "process_id": 10,
        "thread_id": 1,
        "event_type": "cpu_sample",
        "task_name": "system",
        "measurement": 33.5,
        "measurement_unit": "percent",
        "severity": "info",
        "metadata": {"core": 0},
    }


def test_schema_backward_compatible_minor_version_and_extra_metadata() -> None:
    payload = _valid_payload()
    payload["schema_version"] = "1.2"
    payload["metadata"]["future_qnx_field"] = "sched_aps_partition_0"
    payload["unknown_top_level"] = "ignored_gracefully"
    evt = parse_telemetry_frame(json.dumps(payload))
    assert evt.schema_version == "1.2"
    assert evt.metadata["future_qnx_field"] == "sched_aps_partition_0"


@pytest.mark.parametrize(
    "bad_raw,expected_reason",
    [
        (b"", "empty_frame"),
        (b"{bad json", "malformed_json"),
        (b'{"measurement": NaN}', "malformed_json"),
        (b'{"measurement": Infinity}', "malformed_json"),
        (b'["not", "an", "object"]', "invalid_root_type"),
        (b"\xff\xfe\xfd", "invalid_utf8"),
        (b"A" * (MAX_FRAME_BYTES + 1), "frame_too_large"),
    ],
)
def test_schema_rejects_malformed_and_oversized_frames(
    bad_raw: bytes, expected_reason: str
) -> None:
    with pytest.raises(SchemaValidationError) as exc_info:
        parse_telemetry_frame(bad_raw)
    assert exc_info.value.reason == expected_reason


def test_schema_rejects_unsupported_major_version_and_deep_metadata() -> None:
    p1 = _valid_payload()
    p1["schema_version"] = "2.0"
    with pytest.raises(SchemaValidationError):
        parse_telemetry_frame(json.dumps(p1))

    p2 = _valid_payload()
    p2["metadata"] = {"a": {"b": {"c": {"d": {"e": 1}}}}}  # depth 5 > 4
    with pytest.raises(SchemaValidationError):
        parse_telemetry_frame(json.dumps(p2))


async def test_collector_dedup_out_of_order_and_sequence_gaps() -> None:
    cfg = HostConfig(db_path=":memory:")
    store = SQLiteStore(":memory:")
    collector = TelemetryCollector(cfg, store)

    # 1. Valid event seq=1, ts=2000
    r1 = await collector.ingest_raw_frame(json.dumps(_valid_payload("e1", seq=1, ts=2_000_000)))
    assert r1["accepted"] is True

    # 2. Duplicate event_id
    r_dup = await collector.ingest_raw_frame(json.dumps(_valid_payload("e1", seq=1, ts=2_000_000)))
    assert r_dup["accepted"] is False
    assert r_dup["reason"] == "duplicate_event"
    assert collector.metrics.duplicate_events == 1

    # 3. Out-of-order monotonic timestamp + sequence gap (seq=5 after 1, ts=1_500_000 < 2_000_000)
    r_ooo = await collector.ingest_raw_frame(json.dumps(_valid_payload("e2", seq=5, ts=1_500_000)))
    assert r_ooo["accepted"] is True
    assert r_ooo["out_of_order"] is True
    assert r_ooo["sequence_gap"] is True
    assert collector.metrics.out_of_order_events == 1
    assert collector.metrics.sequence_gaps == 1

    # 4. Malformed frame quarantined without crashing
    r_bad = await collector.ingest_raw_frame(b"{broken")
    assert r_bad["accepted"] is False
    assert store.get_counts()["quarantined_frames"] == 1
    store.close()


async def test_collector_enforces_optional_ingest_token() -> None:
    cfg = HostConfig(db_path=":memory:", ingest_token="super-secret-dev-token")
    store = SQLiteStore(":memory:")
    collector = TelemetryCollector(cfg, store)

    bad = await collector.ingest_raw_frame(json.dumps(_valid_payload("e1")), peer="127.0.0.1:5000")
    assert bad["accepted"] is False
    assert bad["reason"] == "auth_failed"

    auth_payload = _valid_payload("e2")
    auth_payload["metadata"]["auth_token"] = "super-secret-dev-token"
    ok = await collector.ingest_raw_frame(json.dumps(auth_payload), peer="127.0.0.1:5000")
    assert ok["accepted"] is True

    # Subsequent event on same authenticated peer succeeds
    ok2 = await collector.ingest_raw_frame(
        json.dumps(_valid_payload("e3", seq=2, ts=3_000_000)), peer="127.0.0.1:5000"
    )
    assert ok2["accepted"] is True
    store.close()


async def test_tcp_ndjson_server_streams_and_handles_disconnect() -> None:
    cfg = HostConfig(db_path=":memory:", ingest_host="127.0.0.1", ingest_port=0)
    store = SQLiteStore(":memory:")
    collector = TelemetryCollector(cfg, store)
    server = TcpNdjsonServer(
        host="127.0.0.1",
        port=0,
        on_frame=collector.ingest_raw_frame,
        on_disconnect=collector.handle_peer_disconnect,
        max_frame_bytes=MAX_FRAME_BYTES,
    )
    await server.start()
    port = server.bound_port
    try:
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        for i in range(1, 6):
            line = json.dumps(_valid_payload(f"tcp-{i}", seq=i, ts=i * 1_000_000)) + "\n"
            writer.write(line.encode("utf-8"))
        await writer.drain()
        writer.close()
        await writer.wait_closed()
        await asyncio.sleep(0.05)

        assert collector.metrics.events_accepted == 5
        assert server.stats.total_connections == 1
        assert server.stats.active_connections == 0
    finally:
        await server.stop()
        store.close()


async def test_high_volume_ingestion_and_retention_pruning() -> None:
    cfg = HostConfig(db_path=":memory:", retention_max_events=250)
    store = SQLiteStore(":memory:")
    collector = TelemetryCollector(cfg, store)

    for i in range(1, 601):
        payload = {
            "schema_version": "1.0",
            "event_id": f"hv-{i}",
            "sequence_num": i,
            "timestamp_monotonic_ns": i * 1_000_000,
            "source_id": "burst-src",
            "source_kind": "synthetic",
            "process_id": 50,
            "thread_id": 1,
            "event_type": "task_activation",
            "task_name": "fast_loop",
            "measurement": 500_000.0,
            "measurement_unit": "ns",
            "severity": "info",
            "metadata": {
                "activation_id": i,
                "release_ns": i * 1_000_000,
                "start_ns": i * 1_000_000 + 20_000,
                "completion_ns": i * 1_000_000 + 500_000,
                "period_ns": 1_000_000,
                "relative_deadline_ns": 900_000,
            },
        }
        await collector.ingest_raw_frame(json.dumps(payload))

    assert collector.metrics.events_accepted == 600
    assert store.get_counts()["events"] <= 250
    store.close()


def test_empty_dataset_queries_safe() -> None:
    store = SQLiteStore(":memory:")
    cfg = HostConfig(db_path=":memory:")
    collector = TelemetryCollector(cfg, store)

    assert store.list_sources() == []
    assert store.query_events() == []
    assert store.query_activations() == []
    assert store.query_anomalies() == []
    assert store.query_diagnostics() == []
    assert collector.deadline_engine.list_summaries() == []
    store.close()
