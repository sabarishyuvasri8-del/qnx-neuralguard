"""CLI runner to stream deterministic synthetic scenarios over TCP NDJSON."""

from __future__ import annotations

import argparse
import json
import socket
import time

from .scenarios import SCENARIO_CATALOG, generate_scenario_events


def stream_scenario_over_tcp(
    *,
    scenario: str,
    host: str = "127.0.0.1",
    port: int = 9100,
    delay_ms: float = 20.0,
    source_id: str | None = None,
    auth_token: str | None = None,
) -> int:
    """Connect over TCP and stream NDJSON events for the selected scenario."""
    events = generate_scenario_events(scenario, source_id=source_id)
    sent = 0
    with socket.create_connection((host, port), timeout=5.0) as sock:
        for idx, evt in enumerate(events):
            if idx == 0 and auth_token:
                evt = {
                    **evt,
                    "metadata": {**evt.get("metadata", {}), "auth_token": auth_token},
                }
            line = (json.dumps(evt) + "\n").encode("utf-8")
            sock.sendall(line)
            sent += 1
            if delay_ms > 0:
                time.sleep(delay_ms / 1000.0)
    return sent


def main() -> None:
    parser = argparse.ArgumentParser(
        description="QNX NeuralGuard deterministic synthetic telemetry simulator"
    )
    parser.add_argument(
        "--scenario",
        choices=sorted(SCENARIO_CATALOG.keys()),
        default="A",
        help="Scenario identifier (A-H)",
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=9100)
    parser.add_argument("--delay-ms", type=float, default=15.0)
    parser.add_argument("--source-id", default=None)
    parser.add_argument("--auth-token", default=None)
    args = parser.parse_args()

    count = stream_scenario_over_tcp(
        scenario=args.scenario,
        host=args.host,
        port=args.port,
        delay_ms=args.delay_ms,
        source_id=args.source_id,
        auth_token=args.auth_token,
    )
    print(f"Streamed {count} synthetic events for Scenario {args.scenario} to {args.host}:{args.port}")


if __name__ == "__main__":
    main()
