import json
import threading

import pytest
from conftest import GOOD_HEADERS, PORT, SECRET, FakeRunner, InlineEngine

from fundera.app import App, Request, loopback_hosts
from fundera.errors import Busy
from fundera.lean import LeanConfig, LeanService, RunResult

HOSTS = loopback_hosts(PORT)


def make_app(
    *, secret: str | None = SECRET, engine: InlineEngine | None = None, lean: LeanService | None = None,
    origins: frozenset[str] = frozenset(), lean_off: bool = False,
) -> App:
    if lean is None and not lean_off:
        lean = LeanService(runner=FakeRunner(), config=LeanConfig())
    return App(engine=engine or InlineEngine(), lean=lean, secret=secret, allowed_hosts=HOSTS, allowed_origins=origins)


def req(method: str, path: str, body: bytes = b"", headers: dict[str, str] | None = None, drop: tuple[str, ...] = ()) -> Request:
    merged = {k: v for k, v in GOOD_HEADERS.items() if k not in drop}
    merged.update(headers or {})
    return Request(method, path, merged, body)


def post(app: App, path: str, body: object, headers: dict[str, str] | None = None, drop: tuple[str, ...] = ()):
    return app.handle(req("POST", path, json.dumps(body).encode(), headers, drop))


def test_every_math_route_answers() -> None:
    app = make_app()
    cases = [
        ("/simplify", {"expr": "2*x - x"}),
        ("/expand", {"expr": "(x+1)**2"}),
        ("/factor", {"expr": "x**2 - 1"}),
        ("/diff", {"expr": "x**2"}),
        ("/integrate", {"expr": "x"}),
        ("/solve", {"expr": "x - 1"}),
        ("/limit", {"expr": "x", "point": 1}),
        ("/series", {"expr": "cos(x)"}),
        ("/evaluate", {"expr": "pi"}),
        ("/equal", {"a": "x", "b": "x"}),
        ("/check-steps", {"steps": ["x = 1", "2*x = 2"]}),
        ("/plot-data", {"expr": "x", "start": 0, "end": 1, "samples": 2}),
    ]
    for path, body in cases:
        response = post(app, path, body)
        assert response.status == 200, (path, response.body)


def test_error_statuses() -> None:
    app = make_app()
    cases = [
        ("unknown path", req("POST", "/nope", b"{}"), 404),
        ("GET on math", req("GET", "/simplify"), 405),
        ("POST on health", req("POST", "/health", b"{}"), 405),
        ("not JSON", req("POST", "/simplify", b"x+1"), 400),
        ("not an object", req("POST", "/simplify", b"[1]"), 400),
        ("bad expression", req("POST", "/simplify", b'{"expr": "x.y"}'), 422),
        ("huge field", req("POST", "/simplify", json.dumps({"expr": "x" * 3000}).encode()), 422),
        ("huge nested field", req("POST", "/check-steps", json.dumps({"steps": ["x", "x" * 3000]}).encode()), 422),
        ("too many steps", req("POST", "/check-steps", json.dumps({"steps": ["x"] * 51}).encode()), 422),
        ("huge body", req("POST", "/simplify", b" " * 300_000), 413),
    ]
    for name, request, status in cases:
        assert app.handle(request).status == status, name


def test_oversized_text_never_reaches_the_engine() -> None:
    engine = InlineEngine()
    app = make_app(engine=engine)
    post(app, "/simplify", {"expr": "x" * 3000})
    assert engine.calls == []


def test_timeout_is_504() -> None:
    response = post(make_app(engine=InlineEngine(time_out=True)), "/simplify", {"expr": "x"})
    assert response.status == 504
    assert "time limit" in response.body["error"]


def test_secret_header() -> None:
    app = make_app()
    body = {"expr": "x"}
    assert post(app, "/simplify", body, drop=("X-Fundera-Secret",)).status == 401
    assert post(app, "/simplify", body, {"X-Fundera-Secret": "wrong"}).status == 401
    assert app.handle(req("GET", "/health", drop=("X-Fundera-Secret",))).status == 401
    assert post(app, "/simplify", body).status == 200
    assert post(app, "/simplify", body, {"x-fundera-secret": SECRET}, drop=("X-Fundera-Secret",)).status == 200
    refused = post(app, "/simplify", body, {"X-Fundera-Secret": "wrong"})
    assert SECRET not in json.dumps(refused.body)


def test_health_reports_versions_and_lean() -> None:
    response = make_app().handle(req("GET", "/health"))
    assert response.status == 200
    assert response.body["sympy"] == "1.14.0"
    assert response.body["python"].startswith("3.")
    assert response.body["lean"]["lean"] == {"found": False, "version": None}


def test_lean_absent_is_501_with_install_help() -> None:
    response = post(make_app(), "/lean/check", {"source": "theorem t : 1 = 1 := rfl"})
    assert response.status == 501
    assert "elan" in response.body["error"]
    assert "gigabytes" in response.body["error"]


def test_short_secret_is_refused() -> None:
    with pytest.raises(ValueError, match="32"):
        make_app(secret="s" * 31)


def test_no_secret_means_no_lean() -> None:
    lean = LeanService(runner=FakeRunner(), config=LeanConfig())
    with pytest.raises(ValueError, match="secret"):
        make_app(secret=None, lean=lean)
    app = make_app(secret=None, lean_off=True)
    response = post(app, "/lean/check", {"source": "theorem t : 1 = 1 := rfl"}, drop=("X-Fundera-Secret",))
    assert response.status == 403
    assert "off" in response.body["error"]
    assert post(app, "/simplify", {"expr": "x"}, drop=("X-Fundera-Secret",)).status == 200


def test_post_needs_json_content_type() -> None:
    app = make_app()
    body = {"expr": "x"}
    # A web page can send text/plain (or a form) to 127.0.0.1 with no preflight.
    for content_type in ("text/plain", "application/x-www-form-urlencoded", "multipart/form-data", ""):
        assert post(app, "/simplify", body, {"Content-Type": content_type}).status == 415, content_type
    assert post(app, "/simplify", body, drop=("Content-Type",)).status == 415
    assert post(app, "/simplify", body, {"Content-Type": "Application/JSON; charset=utf-8"}).status == 200


def test_origin_is_refused_unless_allowed() -> None:
    body = {"expr": "x"}
    assert post(make_app(), "/simplify", body, {"Origin": "https://evil.example"}).status == 403
    assert post(make_app(), "/simplify", body, {"Origin": "null"}).status == 403
    allowed = make_app(origins=frozenset({"http://localhost:5173"}))
    assert post(allowed, "/simplify", body, {"Origin": "http://localhost:5173"}).status == 200
    assert post(allowed, "/simplify", body, {"Origin": "http://localhost:5174"}).status == 403


def test_preflight_is_refused() -> None:
    app = make_app()
    response = app.handle(req("OPTIONS", "/simplify", headers={"Origin": "https://evil.example"}))
    assert response.status == 403
    assert app.handle(req("OPTIONS", "/simplify")).status == 403


def test_host_must_be_loopback_with_this_port() -> None:
    app = make_app()
    body = {"expr": "x"}
    for host in (f"localhost:{PORT}", f"127.0.0.1:{PORT}", f"[::1]:{PORT}", f"LOCALHOST:{PORT}"):
        assert post(app, "/simplify", body, {"Host": host}).status == 200, host
    # DNS rebinding: a page at evil.example whose name now points at 127.0.0.1.
    for host in (f"evil.example:{PORT}", "127.0.0.1", "127.0.0.1:9999", "localhost", ""):
        assert post(app, "/simplify", body, {"Host": host}).status == 421, host
    assert post(app, "/simplify", body, drop=("Host",)).status == 421


def test_allow_eval_reaches_lean_only_when_true(work_root) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean", "/usr/bin/sandbox-exec": "/usr/bin/sandbox-exec"}, prefix="/tc")
    config = LeanConfig(work_root=work_root, allow_eval=True)
    app = make_app(lean=LeanService(runner=runner, config=config))
    source = "#eval 1 + 1"
    assert post(app, "/lean/check", {"source": source}).status == 422
    assert post(app, "/lean/check", {"source": source, "allow_eval": "true"}).status == 422
    assert runner.runs == []
    assert post(app, "/lean/check", {"source": source, "allow_eval": True}).status == 200
    assert len([r for r in runner.runs if "source" in r]) == 1


def test_lean_goal_route(work_root) -> None:
    out = json.dumps({"severity": "information", "pos": {"line": 3, "column": 18}, "data": "⊢ True"})
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(0, out, "", False))
    lean = LeanService(runner=runner, config=LeanConfig(work_root=work_root, unsandboxed=True))
    response = post(make_app(lean=lean), "/lean/goal", {"source": "example : True := sorry"})
    assert response.status == 200
    assert response.body["goals"] == [{"line": 1, "column": 18, "goal": "⊢ True"}]
    assert post(make_app(lean=lean), "/lean/goal", {"source": "example : True := trivial"}).status == 422
    assert post(make_app(secret=None, lean_off=True), "/lean/goal", {"source": "x"}, drop=("X-Fundera-Secret",)).status == 403


def test_refusal_reads_only_the_head() -> None:
    app = make_app()
    assert app.refusal(req("POST", "/simplify")) is None
    assert app.refusal(req("POST", "/simplify", drop=("X-Fundera-Secret",))).status == 401
    assert app.refusal(req("POST", "/simplify", headers={"Host": "evil.example"})).status == 421


def test_health_does_not_start_programs_each_call() -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    app = make_app(lean=LeanService(runner=runner, config=LeanConfig()))
    for _ in range(5):
        assert app.handle(req("GET", "/health")).status == 200
    assert len(runner.runs) == 1


def test_busy_is_503() -> None:
    class BusyEngine(InlineEngine):
        def run(self, operation, payload):
            raise Busy("no free math worker within 5 seconds; try again later")

    response = post(make_app(engine=BusyEngine()), "/simplify", {"expr": "x"})
    assert response.status == 503


def test_lean_queue_full_is_503(work_root) -> None:
    started = threading.Event()
    release = threading.Event()

    class SlowRunner(FakeRunner):
        def run(self, argv, *, cwd, timeout, env):
            if argv[-1] not in ("--version", "--print-prefix"):
                started.set()
                release.wait()
            return super().run(argv, cwd=cwd, timeout=timeout, env=env)

    runner = SlowRunner(programs={"lean": "/bin/lean", "/usr/bin/sandbox-exec": "/usr/bin/sandbox-exec"}, prefix="/tc")
    app = make_app(lean=LeanService(runner=runner, config=LeanConfig(work_root=work_root, queue_limit=0)))
    first: list[int] = []
    worker = threading.Thread(target=lambda: first.append(post(app, "/lean/check", {"source": "theorem t : 1 = 1 := rfl"}).status))
    worker.start()
    started.wait()
    try:
        second = post(app, "/lean/check", {"source": "theorem u : 2 = 2 := rfl"})
    finally:
        release.set()
        worker.join()
    assert second.status == 503
    assert first == [200]
