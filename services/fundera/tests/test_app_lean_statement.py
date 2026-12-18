import json

from conftest import GOOD_HEADERS, PORT, FakeRunner, InlineEngine

from fundera.app import App, Request, loopback_hosts
from fundera.lean import LeanConfig, LeanService
from fundera.lean_statement import TACTICS


def make_app(*, secret: str | None = "s" * 40, lean: LeanService | None = None) -> tuple[App, InlineEngine]:
    engine = InlineEngine()
    return App(engine=engine, lean=lean, secret=secret, allowed_hosts=loopback_hosts(PORT)), engine


def post(app: App, path: str, body: object, *, secret: bool = True):
    headers = dict(GOOD_HEADERS) if secret else {k: v for k, v in GOOD_HEADERS.items() if k != "X-Fundera-Secret"}
    return app.handle(Request("POST", path, headers, json.dumps(body).encode()))


def fake_lean(tmp_path) -> tuple[LeanService, FakeRunner]:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    config = LeanConfig(work_root=tmp_path / "lean", unsandboxed=True, memory_mb=None)
    return LeanService(runner=runner, config=config), runner


def test_check_statement_and_try_answer(tmp_path) -> None:
    lean, runner = fake_lean(tmp_path)
    app, _ = make_app(lean=lean)
    checked = post(app, "/lean/check-statement", {"lean": "1 + 1 = 2"})
    assert checked.status == 200
    assert set(checked.body) >= {"elaborates", "errors", "statement", "proposition", "sandboxed"}
    tried = post(app, "/lean/try", {"lean": "1 + 1 = 2", "tactics": ["norm_num"]})
    assert tried.status == 200
    assert [t["tactic"] for t in tried.body["tactics"]] == ["norm_num"]
    assert len([run for run in runner.runs if "source" in run]) == 2


def test_statement_routes_refuse_bad_input_with_422(tmp_path) -> None:
    lean, runner = fake_lean(tmp_path)
    app, _ = make_app(lean=lean)
    assert post(app, "/lean/check-statement", {"lean": "True := trivial"}).status == 422
    assert post(app, "/lean/try", {"lean": "True", "tactics": ["sorry"]}).status == 422
    assert post(app, "/lean/try", {"lean": "#eval 1"}).status == 422
    assert [run for run in runner.runs if "source" in run] == []


def test_statement_routes_need_lean_and_report_its_absence(tmp_path) -> None:
    app, _ = make_app(lean=LeanService(runner=FakeRunner(), config=LeanConfig()))
    assert post(app, "/lean/check-statement", {"lean": "True"}).status == 501
    off, _ = make_app(secret=None)
    assert post(off, "/lean/try", {"lean": "True"}, secret=False).status == 403


def test_skeleton_runs_in_the_engine_without_lean() -> None:
    app, engine = make_app(secret=None)
    response = post(app, "/lean/skeleton", {"latex": "(a+b)^2 = a^2 + 2ab + b^2", "kind": "identity"}, secret=False)
    assert response.status == 200
    assert response.body["lean"] == "theorem identity (a b : ℝ) : (a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2"
    assert response.body["method"] == "by rule"
    assert engine.calls[0][0] == "lean-skeleton"
    assert post(app, "/lean/skeleton", {"latex": "x", "kind": "nope"}, secret=False).status == 422
    assert post(app, "/lean/skeleton", {"latex": "x" * 3000, "kind": "claim"}, secret=False).status == 422


def test_the_fixed_tactic_list() -> None:
    assert TACTICS == ("rfl", "norm_num", "simp", "ring", "linarith", "nlinarith", "positivity", "decide", "omega")
