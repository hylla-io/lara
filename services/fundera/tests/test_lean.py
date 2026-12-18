import json
from pathlib import Path

import pytest
from conftest import FakeRunner

from fundera.errors import InputError
from fundera.lean import (
    SANDBOX_EXEC,
    SANDBOX_PROFILE,
    LeanConfig,
    LeanService,
    MAX_SANDBOX_LIBRARIES,
    LeanUnavailable,
    RunResult,
    code_words,
    parse_messages,
    sandbox_libraries,
)

SOURCE = "theorem t : 1 + 1 = 2 := by rfl\n"


def json_line(severity: str, line: int, column: int, text: str) -> str:
    return json.dumps({"severity": severity, "pos": {"line": line, "column": column}, "data": text})


def service(runner: FakeRunner, work_root: Path, project: Path | None = None, **config: object) -> LeanService:
    defaults: dict[str, object] = {"unsandboxed": True, "memory_mb": None}
    defaults.update(config)
    return LeanService(
        runner=runner, config=LeanConfig(project_dir=project, work_root=work_root, timeout_seconds=7, **defaults)  # type: ignore[arg-type]
    )


def sandboxed(**programs: str) -> FakeRunner:
    return FakeRunner(programs={"lean": "/bin/lean", SANDBOX_EXEC: SANDBOX_EXEC, **programs}, prefix="/tc")


def lean_runs(runner: FakeRunner) -> list[dict]:
    return [run for run in runner.runs if "source" in run]


def test_absent_lean_raises_with_install_help(work_root: Path) -> None:
    with pytest.raises(LeanUnavailable, match="elan"):
        service(FakeRunner(), work_root).check(SOURCE)


def test_source_goes_to_a_file_never_the_command_line(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    result = service(runner, work_root).check(SOURCE)
    run = lean_runs(runner)[0]
    assert run["source"] == SOURCE
    assert all(SOURCE.strip() not in arg for arg in run["argv"])
    assert run["argv"][:2] == ["/bin/lean", "--json"]
    assert run["timeout"] == 7
    assert result["checked"] is True
    assert list(work_root.iterdir()) == []  # the temporary folder is removed


def test_project_runs_lean_with_the_lean_path_lake_reports(work_root: Path, tmp_path: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean", "lake": "/bin/lake"}, lean_path="/p/.lake/build/lib/lean")
    lean = service(runner, work_root, project=tmp_path)
    lean.check(SOURCE)
    lean.check(SOURCE)
    runs = lean_runs(runner)
    assert runs[0]["argv"][:2] == ["/bin/lean", "--json"]
    assert runs[0]["env"]["LEAN_PATH"] == "/p/.lake/build/lib/lean"
    assert runs[0]["cwd"] == Path(runs[0]["argv"][-1]).parent  # the request's own folder, not the project
    asked = [run for run in runner.runs if run["argv"][1:] == ["env", "printenv", "LEAN_PATH"]]
    assert len(asked) == 1  # asked once, outside the sandbox
    assert asked[0]["argv"][0] == "/bin/lake" and asked[0]["cwd"] == tmp_path


def test_project_whose_lake_env_fails_is_unavailable(work_root: Path, tmp_path: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean", "lake": "/bin/lake"}, lean_path=None)
    with pytest.raises(LeanUnavailable, match="LEAN_PATH"):
        service(runner, work_root, project=tmp_path).check(SOURCE)
    assert lean_runs(runner) == []


def test_project_without_lake_is_unavailable(work_root: Path, tmp_path: Path) -> None:
    with pytest.raises(LeanUnavailable, match="lake"):
        service(FakeRunner(programs={"lean": "/bin/lean"}), work_root, project=tmp_path).check(SOURCE)


def test_check_runs_under_the_deny_default_profile(work_root: Path) -> None:
    runner = sandboxed()
    result = service(runner, work_root, unsandboxed=False).check(SOURCE)
    argv = lean_runs(runner)[0]["argv"]
    assert argv[:3] == [SANDBOX_EXEC, "-f", str(SANDBOX_PROFILE)]
    assert argv[3:5] == ["-D", "TOOLCHAIN=/tc"]
    assert argv[5] == "-D" and argv[6].startswith("WORK=")
    work = Path(argv[6].removeprefix("WORK="))
    # The toolchain's own lean runs, not the elan proxy on PATH; the file is inside WORK.
    assert argv[7:9] == ["/tc/bin/lean", "--json"]
    assert Path(argv[-1]).parent == work
    assert lean_runs(runner)[0]["env"]["TMPDIR"] == str(work)
    assert (result["sandboxed"], result["network_denied"]) == (True, True)


def test_project_runs_only_lean_inside_the_sandbox(work_root: Path, tmp_path: Path) -> None:
    runner = sandboxed(lake="/bin/lake")
    runner.lean_path = "/p/.lake/packages/m/.lake/build/lib/lean:/tc/lib/lean:/p/.lake/build/lib/lean"
    service(runner, work_root, project=tmp_path, unsandboxed=False).check(SOURCE)
    run = lean_runs(runner)[0]
    argv = run["argv"]
    # The sandbox opens the build folders of LEAN_PATH, never the project folder itself.
    assert argv[7:11] == ["-D", "LIB0=/p/.lake/packages/m/.lake/build/lib/lean", "-D", "LIB1=/p/.lake/build/lib/lean"]
    assert not any(arg.startswith("PROJECT=") or arg == f"LIB2={tmp_path.resolve()}" for arg in argv)
    assert argv[11:13] == ["/tc/bin/lean", "--json"]
    assert "/tc/bin/lake" not in argv
    assert run["env"]["LEAN_PATH"] == runner.lean_path
    # The toolchain is the project's: --print-prefix and lake env ran in the project folder, with its lake.
    prefix_run = next(r for r in runner.runs if r["argv"][-1] == "--print-prefix")
    assert prefix_run["cwd"] == tmp_path
    env_run = next(r for r in runner.runs if r["argv"][-1] == "LEAN_PATH")
    assert env_run["argv"][0] == "/tc/bin/lake"


def test_no_sandbox_is_501_unless_unsandboxed(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    with pytest.raises(LeanUnavailable, match="--lean-unsandboxed"):
        service(runner, work_root, unsandboxed=False).check(SOURCE)
    assert lean_runs(runner) == []
    result = service(runner, work_root, unsandboxed=True).check(SOURCE)
    assert result["sandboxed"] is False


def test_sandbox_without_toolchain_folder_is_501(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean", SANDBOX_EXEC: SANDBOX_EXEC}, prefix=None)
    with pytest.raises(LeanUnavailable, match="toolchain"):
        service(runner, work_root, unsandboxed=False).check(SOURCE)
    assert lean_runs(runner) == []


def test_profile_starts_from_deny_default() -> None:
    rules = [line.strip() for line in SANDBOX_PROFILE.read_text().splitlines() if line.strip() and not line.strip().startswith(";")]
    assert rules[:2] == ["(version 1)", "(deny default)"]
    text = "\n".join(rules)
    assert "(allow default)" not in text
    assert 'import "system.sb"' not in text  # it allows lookup of any XPC service
    allows = [rule for rule in rules if rule.startswith("(allow")]
    assert not any("network" in rule or "mach-lookup" in rule or "process-fork" in rule for rule in allows)
    assert '(deny mach-lookup (global-name-prefix "") (local-name-prefix "") (xpc-service-name-prefix ""))' in rules
    assert any(rule.startswith("(deny network*") for rule in rules)
    # Found by review: the project folder (lean-toolchain, lakefile, sources) and the whole
    # toolchain were readable. Now only lean, the toolchain's lib, the one file fundera
    # wrote and the LEAN_PATH build folders are, and nothing is writable.
    assert '(param "PROJECT")' not in text
    assert "file-write" not in text
    assert '(allow file-read* (subpath (param "TOOLCHAIN")))' not in text
    assert '(subpath (param "WORK"))' not in text
    assert '(allow file-read* (literal (string-append (param "WORK") "/Check.lean")))' in rules
    assert '(subpath (string-append (param "TOOLCHAIN") "/lib")))' in rules
    reads = [rule for rule in rules if "subpath" in rule]
    assert len(reads) == 1 + 24
    execs = [rule for rule in rules if "process-exec" in rule]
    assert execs == ['(allow process-exec (literal (string-append (param "TOOLCHAIN") "/bin/lean")))']


CODE_SOURCES = [
    '#eval IO.FS.writeFile "/tmp/x" "y"',
    "#eval! 1",
    "run_cmd pure ()",
    "run_elab pure ()",
    "run_meta pure ()",
    "initialize foo : IO.Ref Nat ← IO.mkRef 0",
    "builtin_initialize pure ()",
    'def f : IO Unit := do let _ ← IO.Process.output { cmd := "ls" }',
    'def g : IO String := IO.FS.readFile "/etc/passwd"',
    "unsafe def h : Nat := 1",
    '@[extern "system"] opaque sys : Unit',
    "@[implemented_by h] def k : Nat := 0",
    "#exit",
    # Found by review: "open IO" hides IO.FS and IO.Process, and elab runs code with no #eval.
    'open IO in elab "x" : command => do let _ ← FS.writeFile "/tmp/y" "z"',
    'open IO.FS in def w := writeFile "/tmp/y" "z"',
    'elab_rules : command | `(foo) => pure ()',
    'macro "m" : term => `(1)',
    'macro_rules | `(m) => `(2)',
    'syntax "boom" : command',
    "declare_syntax_cat thing",
    "example : True := by run_tac pure ()",
    "@[command_elab foo] def e : Lean.Elab.Command.CommandElab := fun _ => pure ()",
    "@[tactic foo] def t : Lean.Elab.Tactic.Tactic := fun _ => pure ()",
    "def r : Nat := unsafeBaseIO (pure 1)",
    "def s : BaseIO Unit := pure ()",
    "def u : EIO String Unit := pure ()",
    "def v := «IO».FS.readFile",
    # Found by review: include_str reads a file into the term while it is elaborated.
    'example : (include_str "/etc/hosts" : String) = ""',
    "def b := include_bytes x",
]


@pytest.mark.parametrize("source", CODE_SOURCES)
def test_code_words_are_refused_by_default(work_root: Path, source: str) -> None:
    runner = sandboxed()
    with pytest.raises(InputError, match="allow_eval"):
        service(runner, work_root, unsandboxed=False, allow_eval=True).check(source)
    with pytest.raises(InputError, match="lean-allow-eval"):
        service(runner, work_root, unsandboxed=False, allow_eval=False).check(source, allow_eval=True)
    assert lean_runs(runner) == []


def test_code_words_pass_with_both_switches(work_root: Path) -> None:
    runner = sandboxed()
    service(runner, work_root, unsandboxed=False, allow_eval=True).check("#eval 1 + 1", allow_eval=True)
    assert len(lean_runs(runner)) == 1


def test_plain_proofs_pass_the_filter() -> None:
    assert code_words("theorem t (n : Nat) : n + 0 = n := by simp\nexample : True := trivial") == []
    assert code_words("#eval 1 #eval 2 run_cmd x") == ["#eval", "run_cmd"]


def test_memory_limit_goes_to_lean(work_root: Path) -> None:
    runner = sandboxed()
    service(runner, work_root, unsandboxed=False, memory_mb=1024).check(SOURCE)
    assert "--memory=1024" in lean_runs(runner)[0]["argv"]


def test_secret_env_is_not_passed(work_root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FUNDERA_SECRET", "hidden")
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    service(runner, work_root).check(SOURCE)
    assert "FUNDERA_SECRET" not in lean_runs(runner)[0]["env"]


def test_errors_and_sorry_are_reported(work_root: Path) -> None:
    out = "\n".join([json_line("error", 3, 4, "type mismatch"), json_line("warning", 5, 0, "declaration uses 'sorry'")])
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(1, out, "", False))
    result = service(runner, work_root).check(SOURCE)
    assert result["checked"] is False
    assert result["uses_sorry"] is True
    assert result["messages"][0] == {"severity": "error", "line": 3, "column": 4, "message": "type mismatch"}


def test_timeout_is_not_checked(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(None, "", "", True))
    result = service(runner, work_root).check(SOURCE)
    assert (result["checked"], result["timed_out"]) == (False, True)


def test_bad_source_is_input_error(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    for bad in ("", "  ", None, "x" * 300_000):
        with pytest.raises(InputError):
            service(runner, work_root).check(bad)


def test_text_messages_fallback() -> None:
    out = "/tmp/a/Check.lean:2:6: error: unknown identifier 'foo'\n  more detail\n"
    messages = parse_messages(out, "/tmp/a/Check.lean")
    assert messages == [{"severity": "error", "line": 2, "column": 6, "message": "unknown identifier 'foo'\n  more detail"}]


def test_tools_are_found_once() -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean", "lake": "/bin/lake"})
    lean = LeanService(runner=runner, config=LeanConfig())
    first = lean.tools()
    first["lean"] = "changed by a caller"
    for _ in range(3):
        assert lean.tools()["lean"]["found"] is True
    assert len([run for run in runner.runs if run["argv"][-1] == "--version"]) == 2


def test_tools_reports_versions() -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"}, versions={"/bin/lean": "Lean (version 4.20.0)"})
    info = LeanService(runner=runner, config=LeanConfig()).tools()
    assert info["lean"] == {"found": True, "version": "Lean (version 4.20.0)"}
    assert info["lake"] == {"found": False, "version": None}


def test_sandbox_opens_only_lake_build_folders() -> None:
    lean_path = "/p/.lake/packages/a/.lake/build/lib/lean::/tc/lib/lean:/p/.lake/build/lib/lean:/p/.lake/build/lib/lean"
    assert sandbox_libraries(lean_path, Path("/tc")) == ["/p/.lake/packages/a/.lake/build/lib/lean", "/p/.lake/build/lib/lean"]
    assert sandbox_libraries(None, Path("/tc")) == []
    for wide in ("/p", "/p/.lake/packages/mathlib", "/", "/p/.lake/build/lib/lean/../../../.."):
        with pytest.raises(LeanUnavailable, match="not a Lake build folder"):
            sandbox_libraries(wide, Path("/tc"))
    many = ":".join(f"/p{i}/.lake/build/lib/lean" for i in range(MAX_SANDBOX_LIBRARIES + 1))
    with pytest.raises(LeanUnavailable, match="at most"):
        sandbox_libraries(many, Path("/tc"))


def test_a_wide_lean_path_makes_lean_unavailable_without_running_it(work_root: Path, tmp_path: Path) -> None:
    runner = sandboxed(lake="/bin/lake")
    runner.lean_path = str(tmp_path)
    with pytest.raises(LeanUnavailable, match="not a Lake build folder"):
        service(runner, work_root, project=tmp_path, unsandboxed=False).check(SOURCE)
    assert lean_runs(runner) == []
