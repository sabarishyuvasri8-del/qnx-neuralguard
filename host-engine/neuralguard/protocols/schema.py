"""Strict telemetry event schema and safe frame parsing."""

from __future__ import annotations

import json
import math
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

MAX_FRAME_BYTES = 65_536
SUPPORTED_MAJOR_VERSION = 1
MAX_METADATA_DEPTH = 4
MAX_METADATA_KEYS = 64

_SEMVER_RE = re.compile(r"^(\d+)\.(\d+)(?:\.(\d+))?$")
_ID_RE = re.compile(r"^[A-Za-z0-9_.:@/-]{1,128}$")

SourceKind = Literal["qnx_target", "synthetic"]
Severity = Literal["info", "warning", "anomaly", "critical"]
EventType = Literal[
    "task_activation",
    "deadline_violation",
    "execution_overrun",
    "cpu_sample",
    "memory_sample",
    "process_snapshot",
    "thread_snapshot",
    "scheduling_sample",
    "agent_heartbeat",
    "agent_error",
    "connection_event",
]
MeasurementUnit = Literal["ns", "us", "ms", "bytes", "percent", "count", "bool", "none"]


class SchemaValidationError(ValueError):
    """Raised when an incoming raw frame fails framing, JSON, or schema rules."""

    def __init__(self, reason: str, detail: str = "") -> None:
        self.reason = reason
        self.detail = detail
        super().__init__(f"{reason}: {detail}" if detail else reason)


def _reject_non_finite_constant(token: str) -> Any:
    raise ValueError(f"Non-finite JSON numeric constant rejected: {token}")


def _validate_metadata_structure(obj: Any, depth: int = 0) -> int:
    """Validate bounded nesting depth, key count, and finite numeric leaves."""
    if depth > MAX_METADATA_DEPTH:
        raise ValueError(f"metadata exceeds maximum nesting depth ({MAX_METADATA_DEPTH})")
    if isinstance(obj, float):
        if not math.isfinite(obj):
            raise ValueError("metadata contains non-finite float")
        return 0
    if isinstance(obj, dict):
        if len(obj) > MAX_METADATA_KEYS:
            raise ValueError(f"metadata dict exceeds key limit ({MAX_METADATA_KEYS})")
        total_keys = len(obj)
        for key, value in obj.items():
            if not isinstance(key, str) or len(key) > 128:
                raise ValueError("metadata keys must be strings <= 128 chars")
            total_keys += _validate_metadata_structure(value, depth + 1)
            if total_keys > MAX_METADATA_KEYS * 2:
                raise ValueError("metadata exceeds total key budget")
        return total_keys
    if isinstance(obj, list):
        if len(obj) > 256:
            raise ValueError("metadata list exceeds 256 items")
        total = 0
        for item in obj:
            total += _validate_metadata_structure(item, depth + 1)
        return total
    return 0


class TaskActivationMeta(BaseModel):
    """Structured metadata required for `task_activation` events.

    Note: `start_ns < release_ns` or `completion_ns < start_ns` are intentionally
    permitted through schema decoding so the DeadlineEvaluator can flag them as
    explicit `clock_measurement_error` diagnostics instead of dropping them silently.
    """

    model_config = ConfigDict(extra="allow")

    activation_id: int = Field(ge=0)
    release_ns: int = Field(gt=0)
    start_ns: int = Field(gt=0)
    completion_ns: int = Field(gt=0)
    relative_deadline_ns: int = Field(gt=0)
    period_ns: int | None = Field(default=None, gt=0)
    nominal_release_ns: int | None = Field(default=None, gt=0)
    execution_budget_ns: int | None = Field(default=None, gt=0)
    cpu_time_ns: int | None = Field(default=None, ge=0)
    priority: int | None = Field(default=None, ge=0, le=255)
    sched_policy: str | None = Field(default=None, max_length=32)
    cpu_core: int | None = Field(default=None, ge=0, le=1024)


class TelemetryEvent(BaseModel):
    """Canonical versioned telemetry event envelope."""

    model_config = ConfigDict(extra="ignore")

    schema_version: str = Field(min_length=3, max_length=16)
    event_id: str = Field(min_length=1, max_length=128)
    sequence_num: int | None = Field(default=None, ge=0)
    timestamp_monotonic_ns: int = Field(gt=0)
    timestamp_wall_utc: str | None = Field(default=None, max_length=64)
    source_id: str = Field(min_length=1, max_length=128)
    source_kind: SourceKind
    process_id: int = Field(ge=0)
    thread_id: int = Field(ge=0)
    event_type: EventType
    task_name: str = Field(min_length=1, max_length=128)
    measurement: float | None = None
    measurement_unit: MeasurementUnit
    severity: Severity
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("schema_version")
    @classmethod
    def validate_schema_version(cls, value: str) -> str:
        match = _SEMVER_RE.match(value)
        if not match:
            raise ValueError(f"Invalid semantic version '{value}'")
        major = int(match.group(1))
        if major != SUPPORTED_MAJOR_VERSION:
            raise ValueError(
                f"Unsupported schema major version {major}; expected {SUPPORTED_MAJOR_VERSION}.x"
            )
        return value

    @field_validator("event_id", "source_id", "task_name")
    @classmethod
    def validate_identifier(cls, value: str) -> str:
        if not _ID_RE.match(value):
            raise ValueError(f"Identifier contains invalid characters or length: {value!r}")
        return value

    @field_validator("measurement")
    @classmethod
    def validate_finite_measurement(cls, value: float | None) -> float | None:
        if value is not None and not math.isfinite(value):
            raise ValueError("measurement must be finite")
        return value

    @field_validator("metadata")
    @classmethod
    def validate_metadata(cls, value: dict[str, Any]) -> dict[str, Any]:
        _validate_metadata_structure(value)
        return value

    def parse_activation_meta(self) -> TaskActivationMeta:
        """Validate and return typed activation metadata for `task_activation` events."""
        if self.event_type != "task_activation":
            raise ValueError("Event is not a task_activation")
        return TaskActivationMeta.model_validate(self.metadata)


def parse_telemetry_frame(
    raw_frame: bytes | str,
    *,
    max_bytes: int = MAX_FRAME_BYTES,
) -> TelemetryEvent:
    """Decode and strictly validate a single NDJSON telemetry frame."""
    if isinstance(raw_frame, bytes):
        if len(raw_frame) > max_bytes:
            raise SchemaValidationError(
                "frame_too_large", f"{len(raw_frame)} bytes exceeds max {max_bytes}"
            )
        try:
            text = raw_frame.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise SchemaValidationError("invalid_utf8", str(exc)) from exc
    else:
        encoded = raw_frame.encode("utf-8", errors="surrogatepass")
        if len(encoded) > max_bytes:
            raise SchemaValidationError(
                "frame_too_large", f"{len(encoded)} bytes exceeds max {max_bytes}"
            )
        text = raw_frame

    stripped = text.strip()
    if not stripped:
        raise SchemaValidationError("empty_frame", "Blank telemetry frame")

    try:
        payload = json.loads(stripped, parse_constant=_reject_non_finite_constant)
    except (json.JSONDecodeError, ValueError) as exc:
        raise SchemaValidationError("malformed_json", str(exc)) from exc

    if not isinstance(payload, dict):
        raise SchemaValidationError("invalid_root_type", "Telemetry frame must be a JSON object")

    try:
        event = TelemetryEvent.model_validate(payload)
        if event.event_type == "task_activation":
            event.parse_activation_meta()
        return event
    except ValidationError as exc:
        raise SchemaValidationError("schema_validation_failed", str(exc)) from exc
