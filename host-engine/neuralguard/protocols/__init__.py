"""Versioned telemetry schemas and transport abstractions."""

from .schema import (
    MAX_FRAME_BYTES,
    MAX_METADATA_DEPTH,
    MAX_METADATA_KEYS,
    SUPPORTED_MAJOR_VERSION,
    EventType,
    MeasurementUnit,
    SchemaValidationError,
    Severity,
    SourceKind,
    TaskActivationMeta,
    TelemetryEvent,
    parse_telemetry_frame,
)
from .transport import InMemoryTransport, TcpNdjsonServer, TelemetryTransport

__all__ = [
    "EventType",
    "InMemoryTransport",
    "MAX_FRAME_BYTES",
    "MAX_METADATA_DEPTH",
    "MAX_METADATA_KEYS",
    "MeasurementUnit",
    "SUPPORTED_MAJOR_VERSION",
    "SchemaValidationError",
    "Severity",
    "SourceKind",
    "TaskActivationMeta",
    "TcpNdjsonServer",
    "TelemetryEvent",
    "TelemetryTransport",
    "parse_telemetry_frame",
]
