import json
from pathlib import Path

import pytest
from conftest import FakeRunner

from fundera.errors import InputError
from fundera.lean import LeanConfig, LeanService, RunResult
from fundera.lean_goal import PRELUDE, PRELUDE_LINES, header_end, shift_back, sorry_positions, split_goals, with_prelude

SOURCE = "import Mathlib\n\ntheorem t (a b : Nat) (h : a = b) : b = a := by\n  sorry\n"


def info(line: int, column: int, text: str, severity: str = "information") -> str:
    return json.dumps({"severity": severity, "pos": {"line": line, "column": column}, "data": text, "kind": "trace"})


def test_sorry_positions_are_lean_positions() -> None:
    source = "theorem u (n : Nat) : n = n := sorry\nexample : True := by\n  exact sorry\n-- sorryAx and sorry_lemma are not sorries"
    assert sorry_positions(source) == [(1, 31), (3, 8)]
    assert sorry_positions("théorème : ∀ x, x = x := sorry") == [(1, 25)]  # columns count characters


@pytest.mark.parametrize(
    ("source", "end"),
    [
        ("theorem t : True := trivial", 0),
        ("import Mathlib\ntheorem t : True := trivial", 1),
        ("-- a note\nimport Mathlib\n\nimport Mathlib.Tactic\n\ntheorem t", 4),
        ("module\n\npublic import Mathlib\ndef x := 1", 3),
    ],
)
def test_header_end(source: str, end: int) -> None:
    assert header_end(source) == end


def test_prelude_goes_after_the_imports() -> None:
    patched, line = with_prelude(SOURCE)
    lines = patched.split("\n")
    assert line == 2
    assert lines[0] == "import Mathlib"
    assert "\n".join(lines[1 : 1 + PRELUDE_LINES]) + "\n" == PRELUDE
    assert lines[1 + PRELUDE_LINES :] == SOURCE.split("\n")[1:]


def test_shift_back_restores_the_callers_lines() -> None:
    messages = [{"line": 1}, {"line": 2}, {"line": 3}, {"line": 4}, {"line": None}]
    assert [m["line"] for m in shift_back(messages, 2)] == [1, None, None, 2, None]


def test_split_goals_keeps_only_messages_at_a_sorry() -> None:
    messages = [
        {"severity": "info", "line": 4, "column": 2, "message": "a b : Nat\n⊢ b = a"},
        {"severity": "warning", "line": 3, "column": 8, "message": "declaration uses `sorry`"},
        {"severity": "info", "line": 9, "column": 0, "message": "elsewhere"},
    ]
    goals, rest = split_goals(messages, [(4, 2)])
    assert goals == [{"line": 4, "column": 2, "goal": "a b : Nat\n⊢ b = a"}]
    assert [m["message"] for m in rest] == ["declaration uses `sorry`", "elsewhere"]


def test_goal_runs_lean_with_the_prelude_and_returns_the_goal(work_root: Path) -> None:
    # Lean sees the prelude's lines, so it reports the sorry on line 6 (4 + PRELUDE_LINES).
    out = "\n".join([
        info(4 + PRELUDE_LINES, 2, "a b : Nat\nh : a = b\n⊢ b = a"),
        info(3 + PRELUDE_LINES, 8, "declaration uses `sorry`", "warning"),
    ])
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(0, out, "", False))
    lean = LeanService(runner=runner, config=LeanConfig(work_root=work_root, unsandboxed=True, memory_mb=None))
    result = lean.goal(SOURCE)
    given = next(run for run in runner.runs if "source" in run)["source"]
    assert given == with_prelude(SOURCE)[0]
    assert result["goals"] == [{"line": 4, "column": 2, "goal": "a b : Nat\nh : a = b\n⊢ b = a"}]
    assert result["messages"] == [{"severity": "warning", "line": 3, "column": 8, "message": "declaration uses `sorry`"}]
    assert result["uses_sorry"] is True


def test_goal_needs_a_sorry_and_passes_the_filter(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    lean = LeanService(runner=runner, config=LeanConfig(work_root=work_root, unsandboxed=True))
    with pytest.raises(InputError, match="sorry"):
        lean.goal("theorem t : True := trivial")
    with pytest.raises(InputError, match="allow_eval"):
        lean.goal('open IO in elab "x" : command => pure ()\ntheorem t : True := sorry')
    assert runner.runs == []
