"""Host-side configuration models for QNX NeuralGuard.

All target-side controls remain strictly separated from host-side analytics
and retention configuration so the host never silently alters QNX scheduling.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field


@dataclass(slots=True)
class ThresholdConfig:
    """Explainable statistical anomaly detection parameters."""

    warmup_samples: int = 12
    rolling_window: int = 30
    zscore_warning: float = 3.0
    zscore_critical: float = 5.0
    mad_warning: float = 3.5
    mad_critical: float = 5.5
    ewma_alpha: float = 0.25
    ewma_drift_z: float = 2.8
    min_relative_change: float = 0.15
    consecutive_miss_critical: int = 3
    miss_rate_window: int = 20
    miss_rate_warning: float = 0.15
    memory_growth_window: int = 12
    memory_growth_min_bytes_per_sec: float = 16_384.0
    memory_growth_min_r2: float = 0.70
    telemetry_gap_timeout_sec: float = 5.0
    enable_isolation_forest: bool = True
    isolation_forest_warmup: int = 40
    isolation_forest_contamination: float = 0.05


@dataclass(slots=True)
class HostConfig:
    """Host ingestion, storage, API, and diagnostic runtime settings."""

    db_path: str = field(
        default_factory=lambda: os.environ.get("NEURALGUARD_DB_PATH", "./data/neuralguard.db")
    )
    ingest_host: str = field(
        default_factory=lambda: os.environ.get("NEURALGUARD_INGEST_HOST", "127.0.0.1")
    )
    ingest_port: int = field(
        default_factory=lambda: int(os.environ.get("NEURALGUARD_INGEST_PORT", "9100"))
    )
    api_host: str = field(
        default_factory=lambda: os.environ.get("NEURALGUARD_API_HOST", "127.0.0.1")
    )
    api_port: int = field(
        default_factory=lambda: int(os.environ.get("NEURALGUARD_API_PORT", "8080"))
    )
    ingest_token: str | None = field(
        default_factory=lambda: os.environ.get("NEURALGUARD_INGEST_TOKEN") or None
    )
    max_frame_bytes: int = 65_536
    max_connections: int = 16
    socket_idle_timeout_sec: float = 30.0
    retention_max_events: int = 100_000
    retention_max_age_sec: int = 86_400
    diagnostic_mode: str = "deterministic"  # "deterministic" or optional "advisory_llm"
    thresholds: ThresholdConfig = field(default_factory=ThresholdConfig)
