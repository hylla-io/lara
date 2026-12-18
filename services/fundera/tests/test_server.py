"""The real HTTP handler, driven through an in-memory connection (no socket)."""

import io
import json

from conftest import PORT, SECRET, FakeRunner, InlineEngine

from fundera.app import App, loopback_hosts
from fundera.lean import LeanConfig, LeanService
from fundera.server import LimitedServer, make_handler


class MemoryConnection:
    def __init__(self, data: bytes) -> None:
        self._incoming = io.BytesIO(data)
        self.sent = bytearray()
        self.timeouts: list[object] = []
        self.closed = False

    def makefile(self, mode: str, *_: object) -> io.BytesIO:
        return self._incoming

    def sendall(self, data: bytes) -> None:
        self.sent.extend(data)

    def settimeout(self, value: object) -> None:
        self.timeouts.append(value)

    def shutdown(self, _: object) -> None:
        pass

    def close(self) -> None:
        self.closed = True


def make_app() -> App:
    lean = LeanService(runner=FakeRunner(), config=LeanConfig())
    return App(engine=InlineEngine(), lean=lean, secret=SECRET, allowed_hosts=loopback_hosts(PORT))


def parse(sent: bytes) -> tuple[int, dict]:
    head, _, body = sent.partition(b"\r\n\r\n")
    return int(head.split(b" ")[1]), json.loads(body)


def exchange(raw: bytes, *, socket_timeout: float = 15.0) -> tuple[int, dict, MemoryConnection]:
    connection = MemoryConnection(raw)
    make_handler(make_app(), socket_timeout=socket_timeout)(connection, ("127.0.0.1", 50000), object())
    status, body = parse(bytes(connection.sent))
    return status, body, connection


def request(method: str, path: str, body: bytes = b"", content_type: str = "application/json") -> bytes:
    return (
        f"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nContent-Length: {len(body)}\r\n"
        f"Content-Type: {content_type}\r\nX-Fundera-Secret: {SECRET}\r\nConnection: close\r\n\r\n"
    ).encode() + body


def test_post_through_http() -> None:
    status, body, _ = exchange(request("POST", "/factor", b'{"expr": "x**2 - 4"}'))
    assert status == 200
    assert body["result"] == {"sympy": "(x - 2)*(x + 2)", "latex": r"\left(x - 2\right) \left(x + 2\right)"}


def test_get_health_through_http() -> None:
    status, body, _ = exchange(request("GET", "/health"))
    assert status == 200
    assert body["status"] == "ok"


def test_text_plain_post_through_http_is_refused() -> None:
    status, _, _ = exchange(request("POST", "/factor", b'{"expr": "x**2 - 4"}', content_type="text/plain"))
    assert status == 415


def test_preflight_through_http_is_refused() -> None:
    status, _, _ = exchange(request("OPTIONS", "/factor"))
    assert status == 403


def test_oversized_content_length_is_refused_before_reading() -> None:
    raw = b"POST /simplify HTTP/1.1\r\nContent-Length: 999999999\r\nConnection: close\r\n\r\n"
    status, _, _ = exchange(raw)
    assert status == 413


def test_socket_timeout_is_set() -> None:
    _, _, connection = exchange(request("GET", "/health"), socket_timeout=3.5)
    assert connection.timeouts == [3.5]


def test_connection_over_the_cap_gets_503_and_no_thread() -> None:
    handled: list[object] = []

    class Recorder:
        def __init__(self, request: object, *_: object) -> None:
            handled.append(request)

    server = LimitedServer(("127.0.0.1", 0), Recorder, max_connections=1, bind_and_activate=False)
    try:
        assert server.slots.acquire(blocking=False)  # one connection is being served
        extra = MemoryConnection(b"")
        server.process_request(extra, ("127.0.0.1", 50001))
        status, body = parse(bytes(extra.sent))
        assert status == 503
        assert "busy" in body["error"]
        assert extra.closed
        assert handled == []
        server.slots.release()
        served = MemoryConnection(b"")
        assert server.slots.acquire(blocking=False)  # what process_request does before the thread
        server.process_request_thread(served, ("127.0.0.1", 50002))
        assert handled == [served]
        assert server.slots.acquire(blocking=False)  # the slot came back after the request
    finally:
        server.server_close()
