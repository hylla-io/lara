"""The server's connection handling, driven through scripted fake sockets and a fake clock."""

import json

import pytest
from conftest import PORT, SECRET, FakeRunner, InlineEngine
from fakes_net import FakeClock, ScriptedConn

from fundera.app import App, loopback_hosts
from fundera.lean import LeanConfig, LeanService
from fundera.server import LISTEN_BACKLOG, Admission, LimitedServer, Limits, serve_connection

LIMITS = Limits(head_seconds=2.0, request_seconds=15.0, pending=2, max_connections=1)


def make_app(engine: InlineEngine | None = None) -> App:
    lean = LeanService(runner=FakeRunner(), config=LeanConfig())
    return App(engine=engine or InlineEngine(), lean=lean, secret=SECRET, allowed_hosts=loopback_hosts(PORT))


def request(method: str, path: str, body: bytes = b"", *, secret: str | None = SECRET, content_type: str = "application/json") -> bytes:
    lines = [f"{method} {path} HTTP/1.1", f"Host: 127.0.0.1:{PORT}", f"Content-Length: {len(body)}", f"Content-Type: {content_type}"]
    if secret is not None:
        lines.append(f"X-Fundera-Secret: {secret}")
    return ("\r\n".join(lines) + "\r\n\r\n").encode() + body


def run(script, *, app: App | None = None, admission: Admission | None = None, limits: Limits = LIMITS, hang: bool = False):
    clock = FakeClock()
    conn = ScriptedConn(clock, script, hang=hang)
    admission = admission or Admission(pending=limits.pending, max_connections=limits.max_connections)
    admission.enter_pending(conn)
    status = serve_connection(conn, app=app or make_app(), admission=admission, limits=limits, clock=clock)
    return status, conn, clock, admission


def body_of(conn: ScriptedConn) -> dict:
    return json.loads(bytes(conn.sent).partition(b"\r\n\r\n")[2])


def test_post_is_served_and_the_connection_closes() -> None:
    status, conn, _, admission = run([request("POST", "/factor", b'{"expr": "x**2 - 4"}')])
    assert status == 200
    assert body_of(conn)["result"]["sympy"] == "(x - 2)*(x + 2)"
    assert b"Connection: close" in bytes(conn.sent)
    assert admission.counts == (0, 0)


def test_health_and_the_front_checks_through_http() -> None:
    assert run([request("GET", "/health")])[0] == 200
    assert run([request("POST", "/factor", b"{}", content_type="text/plain")])[0] == 415
    assert run([request("OPTIONS", "/factor")])[0] == 403


def test_trickled_headers_are_cut_at_the_total_deadline() -> None:
    # One byte every second: each read is inside any per-read timeout, but not the total.
    raw = request("GET", "/health")
    script: list[bytes | float] = []
    for byte in raw:
        script += [bytes([byte]), 0.9]
    status, conn, clock, admission = run(script)
    assert status == 408
    assert clock.now - 1000.0 <= LIMITS.head_seconds
    assert admission.counts == (0, 0)
    assert max(t for t in conn.timeouts[:-1] if t is not None) <= LIMITS.head_seconds


def test_a_silent_connection_is_closed_at_the_head_deadline() -> None:
    status, _, clock, _ = run([], hang=True)
    assert status == 408
    assert clock.now - 1000.0 == pytest.approx(LIMITS.head_seconds)


def test_no_secret_is_refused_without_a_served_slot() -> None:
    admission = Admission(pending=2, max_connections=1)
    assert admission.enter_served()  # the only served slot is taken
    status, conn, _, _ = run([request("POST", "/factor", b'{"expr": "x"}', secret=None)], admission=admission)
    assert status == 401  # not 503: it never asked for a served slot
    assert "secret" in body_of(conn)["error"]
    assert admission.counts == (0, 1)


def test_unauthenticated_body_is_never_read() -> None:
    engine = InlineEngine()
    status, conn, _, _ = run([request("POST", "/factor", b"", secret="wrong"), 30.0, b'{"expr": "x"}'], app=make_app(engine))
    assert status == 401
    assert engine.calls == []
    assert SECRET not in bytes(conn.sent).decode()


def test_with_the_secret_and_no_served_slot_is_503() -> None:
    admission = Admission(pending=2, max_connections=1)
    assert admission.enter_served()
    status, conn, _, _ = run([request("GET", "/health")], admission=admission)
    assert status == 503
    assert b"Retry-After: 1" in bytes(conn.sent)


def test_trickled_body_is_cut_at_the_request_deadline_and_frees_the_slot() -> None:
    head = request("POST", "/factor", b"x" * 40)[:-40]
    script: list[bytes | float] = [head] + [b"x", 1.0] * 40
    status, _, clock, admission = run(script)
    assert status == 408
    assert clock.now - 1000.0 <= LIMITS.head_seconds + LIMITS.request_seconds
    assert admission.counts == (0, 0)


def test_oversized_body_is_refused_before_reading() -> None:
    raw = (
        f"POST /simplify HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nX-Fundera-Secret: {SECRET}\r\n"
        "Content-Type: application/json\r\nContent-Length: 999999999\r\n\r\n"
    ).encode()
    status, conn, _, _ = run([raw], hang=True)
    assert status == 413
    assert conn.recv_calls == 1


@pytest.mark.parametrize(
    ("raw", "status"),
    [
        (b"GARBAGE\r\n\r\n", 400),
        (b"GET /health HTTP/1.1\r\n folded: x\r\n\r\n", 400),
        (b"GET /health HTTP/1.1\r\nHost: a\r\nHost: b\r\n\r\n", 400),
        (b"POST /x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n", 411),
        (b"GET /health HTTP/1.1\r\nX-Big: " + b"a" * 20_000 + b"\r\n\r\n", 431),
    ],
)
def test_malformed_heads(raw: bytes, status: int) -> None:
    assert run([raw])[0] == status


def test_peer_that_closes_early_gets_nothing() -> None:
    status, conn, _, admission = run([b"GET /hea"])
    assert status is None and conn.sent == bytearray()
    assert admission.counts == (0, 0)


def test_full_pending_pool_drops_its_oldest() -> None:
    clock = FakeClock()
    admission = Admission(pending=2, max_connections=1)
    first, second, third = (ScriptedConn(clock, [], hang=True) for _ in range(3))
    for conn in (first, second, third):
        admission.enter_pending(conn)
    assert first.shut_down and not second.shut_down and not third.shut_down
    assert admission.counts == (2, 0)
    assert admission.leave_pending(first) is False
    assert admission.leave_pending(second) is True


def test_a_dropped_connection_is_not_served() -> None:
    clock = FakeClock()
    admission = Admission(pending=1, max_connections=1)
    dropped = ScriptedConn(clock, [request("GET", "/health")])
    admission.enter_pending(dropped)
    admission.enter_pending(ScriptedConn(clock, [], hang=True))
    status = serve_connection(dropped, app=make_app(), admission=admission, limits=LIMITS, clock=clock)
    assert status is None
    assert admission.counts == (1, 0)


def test_listen_backlog_holds_a_burst() -> None:
    assert LimitedServer.request_queue_size == LISTEN_BACKLOG >= 128


def test_server_admits_to_the_pending_pool_and_serves_on_a_worker() -> None:
    started: list = []
    server = LimitedServer(("127.0.0.1", 0), make_app(), limits=LIMITS, bind_and_activate=False, start=started.append)
    try:
        conn = ScriptedConn(FakeClock(), [request("GET", "/health")])
        server.clock = conn.clock
        server.process_request(conn, ("127.0.0.1", 50000))
        assert server.admission.counts == (1, 0)
        assert len(started) == 1
        started[0]()
        assert conn.status() == 200
        assert server.admission.counts == (0, 0)
    finally:
        server.server_close()
