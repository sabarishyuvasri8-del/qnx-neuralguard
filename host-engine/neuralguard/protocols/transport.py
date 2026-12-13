"""Transport abstractions and bounded TCP NDJSON server."""

from __future__ import annotations

import asyncio
import contextlib
from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from .schema import MAX_FRAME_BYTES

FrameCallback = Callable[[bytes, str], Awaitable[None]]
DisconnectCallback = Callable[[str, str], Awaitable[None]]


@dataclass(slots=True)
class TransportStats:
    active_connections: int = 0
    total_connections: int = 0
    frames_received: int = 0
    bytes_received: int = 0
    oversized_frames: int = 0
    idle_timeouts: int = 0


class TelemetryTransport(ABC):
    """Abstract telemetry transport so TCP, TLS, UART, or in-memory feeds share one pipeline."""

    @abstractmethod
    async def start(self) -> None:
        """Start listening or pumping frames."""

    @abstractmethod
    async def stop(self) -> None:
        """Gracefully close transport and wait for active connections."""


class InMemoryTransport(TelemetryTransport):
    """Deterministic in-process transport used in tests and embedded simulator pipelines."""

    def __init__(self, on_frame: FrameCallback) -> None:
        self._on_frame = on_frame
        self._running = False
        self.stats = TransportStats()

    async def start(self) -> None:
        self._running = True

    async def stop(self) -> None:
        self._running = False

    async def push(self, frame: bytes | str, peer: str = "in-memory") -> None:
        if not self._running:
            raise RuntimeError("InMemoryTransport is not running")
        raw = frame.encode("utf-8") if isinstance(frame, str) else frame
        self.stats.frames_received += 1
        self.stats.bytes_received += len(raw)
        await self._on_frame(raw, peer)


class TcpNdjsonServer(TelemetryTransport):
    """Bounded async TCP server accepting newline-delimited JSON telemetry frames.

    Protects against unbounded line buffering, slowloris/idle connections, and
    excessive concurrent sockets.
    """

    def __init__(
        self,
        host: str,
        port: int,
        on_frame: FrameCallback,
        *,
        on_disconnect: DisconnectCallback | None = None,
        max_frame_bytes: int = MAX_FRAME_BYTES,
        max_connections: int = 16,
        idle_timeout_sec: float = 30.0,
    ) -> None:
        self.host = host
        self.port = port
        self._on_frame = on_frame
        self._on_disconnect = on_disconnect
        self._max_frame_bytes = max_frame_bytes
        self._max_connections = max_connections
        self._idle_timeout_sec = idle_timeout_sec
        self._server: asyncio.AbstractServer | None = None
        self._client_tasks: set[asyncio.Task[None]] = set()
        self.stats = TransportStats()

    @property
    def bound_port(self) -> int:
        if self._server and self._server.sockets:
            return int(self._server.sockets[0].getsockname()[1])
        return self.port

    async def start(self) -> None:
        if self._server is not None:
            return
        self._server = await asyncio.start_server(
            self._handle_client,
            host=self.host,
            port=self.port,
            limit=self._max_frame_bytes,
        )

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None
        for task in list(self._client_tasks):
            task.cancel()
        if self._client_tasks:
            await asyncio.gather(*self._client_tasks, return_exceptions=True)
        self._client_tasks.clear()

    async def _handle_client(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        peer_info = writer.get_extra_info("peername")
        peer = f"{peer_info[0]}:{peer_info[1]}" if peer_info else "unknown"

        if self.stats.active_connections >= self._max_connections:
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()
            return

        current_task = asyncio.current_task()
        if current_task is not None:
            self._client_tasks.add(current_task)
        self.stats.active_connections += 1
        self.stats.total_connections += 1
        disconnect_reason = "eof"

        try:
            while True:
                try:
                    raw_line = await asyncio.wait_for(
                        reader.readuntil(b"\n"),
                        timeout=self._idle_timeout_sec,
                    )
                except asyncio.TimeoutError:
                    self.stats.idle_timeouts += 1
                    disconnect_reason = "idle_timeout"
                    break
                except asyncio.LimitOverrunError:
                    self.stats.oversized_frames += 1
                    await self._on_frame(b"X" * (self._max_frame_bytes + 1), peer)
                    disconnect_reason = "oversized_frame"
                    break
                except asyncio.IncompleteReadError as exc:
                    if exc.partial:
                        self.stats.frames_received += 1
                        self.stats.bytes_received += len(exc.partial)
                        await self._on_frame(exc.partial, peer)
                    disconnect_reason = "eof"
                    break

                line = raw_line.rstrip(b"\r\n")
                if not line:
                    continue
                self.stats.frames_received += 1
                self.stats.bytes_received += len(line)
                if len(line) > self._max_frame_bytes:
                    self.stats.oversized_frames += 1
                await self._on_frame(line, peer)
        except asyncio.CancelledError:
            disconnect_reason = "server_shutdown"
        except Exception:
            disconnect_reason = "socket_error"
        finally:
            self.stats.active_connections -= 1
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()
            if current_task is not None:
                self._client_tasks.discard(current_task)
            if self._on_disconnect is not None:
                with contextlib.suppress(Exception):
                    await self._on_disconnect(peer, disconnect_reason)
