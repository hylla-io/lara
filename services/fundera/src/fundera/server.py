"""The HTTP server around App: deadlines, admission, and the listening socket.

Every new connection first sits in a small pending pool and must send its request
line and headers within head_seconds in total. Only then is the secret checked; a
connection that fails is answered (401, 403 or 421) from the pending pool and
closed, so it never counts against the main cap. When the pending pool is full,
the oldest pending connection is dropped to make room: an honest client sends its
headers at once and leaves the pool within milliseconds, so a flood of silent
connections cannot keep it out.
"""

from __future__ import annotations

import json
import logging
import socket
import socketserver
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from .app import MAX_BODY_BYTES, App, Request
from .wire import (
    BadRequest,
    ClosedEarly,
    Clock,
    Conn,
    SystemClock,
    TooSlow,
    content_length,
    parse_head,
    read_body,
    read_head,
    response_bytes,
)

log = logging.getLogger("fundera")

HEAD_SECONDS = 2.0
REQUEST_SECONDS = 15.0
SEND_SECONDS = 5.0
PENDING_CONNECTIONS = 8
MAX_CONNECTIONS = 16
# The kernel's queue of connections not yet accepted; macOS caps it at kern.ipc.somaxconn (128).
LISTEN_BACKLOG = 128


@dataclass(frozen=True)
class Limits:
    head_seconds: float = HEAD_SECONDS
    request_seconds: float = REQUEST_SECONDS
    pending: int = PENDING_CONNECTIONS
    max_connections: int = MAX_CONNECTIONS


class Admission:
    """Counts connections: pending ones (still sending headers) and served ones."""

    def __init__(self, *, pending: int, max_connections: int) -> None:
        if pending < 1 or max_connections < 1:
            raise ValueError("pending and max_connections must be at least 1")
        self._lock = threading.Lock()
        self._pending: dict[int, Any] = {}
        self._pending_cap = pending
        self._served = 0
        self._served_cap = max_connections

    @property
    def counts(self) -> tuple[int, int]:
        with self._lock:
            return len(self._pending), self._served

    def enter_pending(self, conn: Any) -> None:
        """Adds conn; when the pool is full, the oldest pending connection is shut down."""
        with self._lock:
            evicted = None
            if len(self._pending) >= self._pending_cap:
                oldest = next(iter(self._pending))
                evicted = self._pending.pop(oldest)
            self._pending[id(conn)] = conn
        if evicted is not None:
            try:
                evicted.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def leave_pending(self, conn: Any) -> bool:
        """False when conn was dropped from the pool while it was still sending."""
        with self._lock:
            return self._pending.pop(id(conn), None) is not None

    def enter_served(self) -> bool:
        with self._lock:
            if self._served >= self._served_cap:
                return False
            self._served += 1
            return True

    def leave_served(self) -> None:
        with self._lock:
            self._served -= 1


def _json(status: int, body: dict[str, object], extra: tuple[tuple[str, str], ...] = ()) -> bytes:
    return response_bytes(status, json.dumps(body).encode(), extra)


BUSY_RESPONSE = _json(503, {"error": "the service is busy; try again later"}, (("Retry-After", "1"),))


def _send(conn: Conn, data: bytes) -> None:
    try:
        conn.settimeout(SEND_SECONDS)
        conn.sendall(data)
    except OSError:
        pass


def serve_connection(conn: Conn, *, app: App, admission: Admission, limits: Limits, clock: Clock) -> int | None:
    """Serves one request on a connection already in the pending pool. Returns the status sent."""
    in_pending = True
    try:
        start = clock.monotonic()
        try:
            raw, rest = read_head(conn, deadline=start + limits.head_seconds, clock=clock)
            head = parse_head(raw)
        except TooSlow:
            return _reply(conn, 408, {"error": f"send the request line and headers within {limits.head_seconds:g} seconds"})
        except BadRequest as err:
            return _reply(conn, err.status, {"error": err.message})
        except (ClosedEarly, OSError):
            return None
        refusal = app.refusal(Request(head.method, head.path, head.headers))
        in_pending = False
        if not admission.leave_pending(conn):
            return None
        if refusal is not None:
            return _reply(conn, refusal.status, refusal.body)
        if not admission.enter_served():
            _send(conn, BUSY_RESPONSE)
            return 503
        try:
            return _serve_known(conn, head, rest, app=app, limits=limits, clock=clock)
        finally:
            admission.leave_served()
    finally:
        if in_pending:
            admission.leave_pending(conn)


def _serve_known(conn: Conn, head: Any, rest: bytes, *, app: App, limits: Limits, clock: Clock) -> int | None:
    try:
        length = content_length(head.headers, MAX_BODY_BYTES)
        body = read_body(conn, rest, length, deadline=clock.monotonic() + limits.request_seconds, clock=clock)
    except BadRequest as err:
        return _reply(conn, err.status, {"error": err.message})
    except TooSlow:
        return _reply(conn, 408, {"error": f"send the body within {limits.request_seconds:g} seconds"})
    except (ClosedEarly, OSError):
        return None
    response = app.handle(Request(head.method, head.path, head.headers, body))
    return _reply(conn, response.status, response.body)


def _reply(conn: Conn, status: int, body: dict[str, object]) -> int:
    _send(conn, _json(status, body))
    return status


class LimitedServer(socketserver.TCPServer):
    """Accepts connections and serves each on its own thread, within Admission's counts."""

    request_queue_size = LISTEN_BACKLOG
    allow_reuse_address = True

    def __init__(
        self, address: tuple[str, int], app: App, *, limits: Limits = Limits(), clock: Clock | None = None,
        bind_and_activate: bool = True, start: Callable[[Callable[[], None]], None] | None = None,
    ) -> None:
        self.address_family = socket.AF_INET6 if ":" in address[0] else socket.AF_INET
        self.app = app
        self.limits = limits
        self.clock = clock or SystemClock()
        self.admission = Admission(pending=limits.pending, max_connections=limits.max_connections)
        self._start = start or _start_thread
        super().__init__(address, socketserver.BaseRequestHandler, bind_and_activate)

    def process_request(self, request: Any, client_address: Any) -> None:
        self.admission.enter_pending(request)
        self._start(lambda: self._serve(request, client_address))

    def _serve(self, request: Any, client_address: Any) -> None:
        try:
            status = serve_connection(request, app=self.app, admission=self.admission, limits=self.limits, clock=self.clock)
            # Address and status only: the path is the caller's, and headers carry the secret.
            log.info("%s %s", client_address[0] if client_address else "-", status if status is not None else "closed")
        except Exception:
            log.exception("connection failed")
        finally:
            self.shutdown_request(request)


def _start_thread(work: Callable[[], None]) -> None:
    threading.Thread(target=work, daemon=True).start()


def serve(app: App, *, host: str, port: int, limits: Limits = Limits()) -> None:
    server = LimitedServer((host, port), app, limits=limits)
    log.info("fundera listening on http://%s:%d", host, port)
    try:
        server.serve_forever()
    finally:
        server.server_close()
