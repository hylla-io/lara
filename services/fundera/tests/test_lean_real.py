"""Real Lean runs of the statement routes, against the mathlib project in lean-project.

Each test starts one Lean process (about 3 s warm, about 30 s for the first, with
import Mathlib) on a machine many agents share. So they run only when asked, with
FUNDERA_REAL_LEAN=1, and only when Lean, the sandbox and the project's mathlib
build are all there; otherwise each skips and says which is missing.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path

import pytest

from fundera.errors import InputError
from fundera.lean import SANDBOX_EXEC, LeanConfig, LeanService, RunResult, SubprocessRunner
from fundera.lean_skeleton import skeleton

PROJECT = Path(__file__).resolve().parents[1] / "lean-project"
MATHLIB_BUILD = PROJECT / ".lake" / "packages" / "mathlib" / ".lake" / "build" / "lib" / "lean" / "Mathlib.olean"


def _missing() -> str | None:
    if os.environ.get("FUNDERA_REAL_LEAN") != "1":
        return "real Lean runs are heavy; set FUNDERA_REAL_LEAN=1 to run them"
    if shutil.which("lean") is None or shutil.which("lake") is None:
        return "lean or lake is not on PATH (install elan)"
    if not Path(SANDBOX_EXEC).exists():
        return "sandbox-exec is missing (not macOS)"
    if not MATHLIB_BUILD.exists():
        return f"the mathlib build is missing: run 'lake exe cache get' in {PROJECT}"
    return None


pytestmark = pytest.mark.skipif(_missing() is not None, reason=_missing() or "")


class CountingRunner(SubprocessRunner):
    """The real programs, counting the Lean checks (runs given a .lean file)."""

    def __init__(self) -> None:
        self.checks = 0

    def run(self, argv: Sequence[str], *, cwd: Path, timeout: float, env: Mapping[str, str]) -> RunResult:
        if argv and str(argv[-1]).endswith(".lean"):
            self.checks += 1
        return super().run(argv, cwd=cwd, timeout=timeout, env=env)


@pytest.fixture(scope="module")
def runner() -> CountingRunner:
    return CountingRunner()


@pytest.fixture(scope="module")
def work(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("lean-work")


@pytest.fixture(scope="module")
def lean(runner: CountingRunner, work: Path) -> LeanService:
    return LeanService(runner=runner, config=LeanConfig(project_dir=PROJECT, work_root=work))


def test_the_reviewers_attacks_are_refused_before_lean_runs(lean: LeanService, runner: CountingRunner) -> None:
    before = runner.checks
    attacks = [
        f'example : (include_str "{PROJECT.resolve()}/lean-toolchain" : String) = include_str "/etc/hosts"',
        "theorem t : (by set_option maxHeartbeats 0 in decide : 2 ^ 20 = 2 ^ 20) = rfl",
    ]
    for text in attacks:
        for route in (lean.check_statement, lean.try_tactics):
            with pytest.raises(InputError, match="one Lean term"):
                route({"lean": text})
    assert runner.checks == before


def test_the_sandbox_reads_only_the_toolchain_the_build_folders_and_the_checked_file(work: Path) -> None:
    """The second wall, with the filter switched off: what Lean itself can read and do.

    One run, "import Lean" only. Lines 3 and 4 must work; every later line must be refused
    by the sandbox, which Lean reports as "operation not permitted" for that file.
    """
    prefix = subprocess.run(["lean", "--print-prefix"], cwd=PROJECT, capture_output=True, text=True, timeout=30).stdout.strip()
    toolchain = Path(os.path.realpath(prefix))
    neighbour = work / "neighbour.txt"
    neighbour.write_text("another request's file")
    project = PROJECT.resolve()
    service = Path(__file__).resolve().parents[1] / "src" / "fundera" / "lean.py"
    outside = work.parent / "outside.txt"
    outside.write_text("x")
    reads = [
        f"{project}/lean-toolchain",  # the reviewer's read
        f"{project}/lakefile.toml",
        f"{project}/lake-manifest.json",
        f"{project}/.lake/packages/mathlib/Mathlib.lean",  # a package's sources
        f"{toolchain}/include/lean/lean.h",  # the toolchain beyond bin/lean and lib
        str(service),  # fundera's own code
        str(neighbour),
        "/etc/hosts",
    ]
    lines = [
        "import Lean",
        "open Lean Elab Command",
        '#eval (include_str "Check.lean").length',  # the file fundera wrote: readable
        f'#eval (include_str "{project}/.lake/packages/Qq/.lake/build/lib/lean/Qq.ilean").length',  # built files: readable
        *[f'#eval (include_str "{path}").length' for path in reads],
        f'example : (include_str "{project}/lean-toolchain" : String) = include_str "/etc/hosts" := sorry',
        f'#eval IO.FS.writeFile "{outside}" "y"',
        f'#eval IO.FS.writeFile "{work}/written.txt" "y"',
        '#eval IO.Process.output { cmd := "/usr/bin/touch", args := #["/tmp/fundera-touched"] }',
        f'#eval IO.FS.readFile "{neighbour}"',
        f'elab "boom" : command => do IO.FS.writeFile "{outside}" "z"',
        "boom",
    ]
    lean = LeanService(runner=SubprocessRunner(), config=LeanConfig(project_dir=PROJECT, work_root=work / "w", allow_eval=True))
    result = lean.check("\n".join(lines) + "\n", allow_eval=True)
    by_line: dict[int, list[dict]] = {}
    for message in result["messages"]:
        by_line.setdefault(message["line"], []).append(message)
    assert [m["severity"] for m in by_line[3]] == ["info"], by_line.get(3)
    assert [m["severity"] for m in by_line[4]] == ["info"], by_line.get(4)
    for line in range(5, len(lines) + 1):
        if line == len(lines) - 1:
            continue  # the elab line itself only declares; its use on the next line runs it
        texts = [m["message"] for m in by_line.get(line, []) if m["severity"] == "error"]
        assert any("operation not permitted" in t for t in texts), (line, lines[line - 1], by_line.get(line))
    assert outside.read_text() == "x"
    assert not (work / "written.txt").exists()
    assert not Path("/tmp/fundera-touched").exists()
    assert result["sandboxed"] is True


def test_check_statement_elaborates_and_prints_it_back(lean: LeanService) -> None:
    answer = lean.check_statement({"lean": "theorem sq (x : ℝ) : x ^ 2 ≥ 0"})
    assert answer["elaborates"] is True, answer
    assert answer["statement"] == "theorem sq (x : ℝ) : x ^ 2 ≥ 0"
    assert answer["proposition"] == "∀ (x : ℝ), x ^ 2 ≥ 0"
    assert answer["sandboxed"] is True


def test_check_statement_finds_an_unknown_name_at_its_place(lean: LeanService) -> None:
    answer = lean.check_statement({"lean": "∀ x : ℝ,\n  x ^ 2 ≥ foo"})
    assert answer["elaborates"] is False
    assert [(e["line"], e["column"]) for e in answer["errors"]] == [(2, 10)]
    assert "foo" in answer["errors"][0]["message"]


def test_the_truth_attempt_proves_refutes_and_says_unknown(lean: LeanService) -> None:
    verdicts = {
        text: (lean.check_statement({"lean": text, "truth": True})["truth"] or {}).get("verdict")
        for text in ("2 + 2 = 4", "2 + 2 = 5", "theorem t (x : ℝ) : x ^ 2 > 0")
    }
    assert verdicts == {"2 + 2 = 4": "proved", "2 + 2 = 5": "refuted", "theorem t (x : ℝ) : x ^ 2 > 0": "unknown"}


def test_a_skeleton_is_checked_by_ring(lean: LeanService) -> None:
    built = skeleton({"latex": "(a+b)^2 = a^2 + 2ab + b^2", "kind": "identity"})
    answer = lean.try_tactics({"lean": built["lean"], "tactics": ["simp", "ring", "positivity"]})
    assert answer["elaborates"] is True, answer
    assert {t["tactic"]: t["closed"] for t in answer["tactics"]} == {"simp": False, "ring": True, "positivity": False}
    assert answer["checked_by"] == "checked by Lean: ring"
