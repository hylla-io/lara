"""The standard-library HTTP server around App."""

from __future__ import annotations

import json
import logging
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .app import MAX_BODY_BYTES, App, Request

log = logging.getLogger("fundera")

# Seconds a connection may sit idle in one read or write before it is closed.
SOCKET_TIMEOUT_SECONDS = 15.0
# Connections served at once; one more is answered 503 at once.
MAX_CONNECTIONS = 16
_BUSY_BODY = json.dumps({"error": "the service is busy; try again later"}).encode()
BUSY_RESPONSE = (
    b"HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\n"
    + f"Content-Length: {len(_BUSY_BODY)}\r\n".encode()
    + b"Connection: close\r\nRetry-After: 1\r\n\r\n"
    + _BUSY_BODY
)


def make_handler(app: App, *, socket_timeout: float = SOCKET_TIMEOUT_SECONDS) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "fundera"
        protocol_version = "HTTP/1.1"
        # StreamRequestHandler sets this on the socket: a stalled client is dropped.
        timeout = socket_timeout

        def do_GET(self) -> None:
            self._serve()

        def do_POST(self) -> None:
            self._serve()

        def do_OPTIONS(self) -> None:
            self._serve()

        def _serve(self) -> None:
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            if length < 0 or length > MAX_BODY_BYTES:
                self._send(413, {"error": f"body must be 0 to {MAX_BODY_BYTES} bytes"})
                self.close_connection = True
                return
            body = self.rfile.read(length) if length else b""
            headers = {key: value for key, value in self.headers.items()}
            response = app.handle(Request(self.command, self.path, headers, body))
            self._send(response.status, response.body)

        def _send(self, status: int, body: dict[str, object]) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: object) -> None:
            # Method, path and status only; headers carry the shared secret.
            log.info("%s %s", self.address_string(), format % args)

    return Handler


class LimitedServer(ThreadingHTTPServer):
    """A ThreadingHTTPServer that serves at most max_connections at once.

    One more connection gets a 503 from the accepting thread and is closed; no
    thread is started for it.
    """

    daemon_threads = True

    def __init__(
        self, address: tuple[str, int], handler: Any, *, max_connections: int = MAX_CONNECTIONS,
        bind_and_activate: bool = True,
    ) -> None:
        self.slots = threading.BoundedSemaphore(max_connections)
        self.address_family = socket.AF_INET6 if ":" in address[0] else socket.AF_INET
        super().__init__(address, handler, bind_and_activate)

    def process_request(self, request: Any, client_address: Any) -> None:
        if not self.slots.acquire(blocking=False):
            try:
                request.settimeout(1.0)
                request.sendall(BUSY_RESPONSE)
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request: Any, client_address: Any) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


def serve(
    app: App, *, host: str, port: int, max_connections: int = MAX_CONNECTIONS,
    socket_timeout: float = SOCKET_TIMEOUT_SECONDS,
) -> None:
    server = LimitedServer((host, port), make_handler(app, socket_timeout=socket_timeout), max_connections=max_connections)
    log.info("fundera listening on http://%s:%d", host, port)
    try:
        server.serve_forever()
    finally:
        server.server_close()
