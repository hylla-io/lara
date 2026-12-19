"""The door to the Lean 4 proof assistant.

Lean source is written to a file in a fresh folder and checked by the toolchain's
lean. With a configured Lake project (mathlib), lean runs with the project's
LEAN_PATH, which "lake env" reports once, outside the sandbox: inside it, lake would
start git. User text only ever goes into that file, never onto a command line.

Lean source can run code (#eval, run_cmd, initialize, ...) with full IO. Two layers
stand against that:
- the wall: on macOS every check runs under sandbox-exec with lean_sandbox.sb, which
  starts from "deny everything" (no network, no system services, no writes, no reads
  but the toolchain's lean and lib, the LEAN_PATH build folders and the checked file,
  no program but lean). With no sandbox-exec the endpoint is off
  (501) unless the server was started with --lean-unsandboxed.
- on the statement routes, an allow-list (lean_term.py): the text must be one term.
- elsewhere, a seat belt: a text filter (lean_filter.py) refuses source with the words that run
  code, unless the request sets "allow_eval": true and the server was started with
  --lean-allow-eval. It is easy to get around and is never the protection on its own.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from . import lean_goal, lean_statement
from .errors import Busy, InputError
from .lean_filter import code_words
from .limits import Gate

MAX_SOURCE_BYTES = 200_000
SANDBOX_EXEC = "/usr/bin/sandbox-exec"
# The readable sandbox profile; see the comments in the file.
SANDBOX_PROFILE = Path(__file__).with_name("lean_sandbox.sb")
INSTALL_HELP = (
    "Lean 4 is not installed on this machine. Install the toolchain manager elan "
    "(https://github.com/leanprover/elan; on macOS: brew install elan-init, then elan default stable). "
    "For mathlib, make a Lake project with mathlib as a dependency, run 'lake exe cache get' in it, "
    "and set FUNDERA_LEAN_PROJECT to its folder. Mathlib and its prebuilt files are a download of "
    "several gigabytes."
)
_PASSED_ENV = ("PATH", "HOME", "ELAN_HOME", "LANG", "TMPDIR")
# The statement the warm-up checks: it needs Mathlib loaded and nothing else.
WARM_STATEMENT = "theorem fundera_warm : True"
# The warm-up may take longer than a check: a cold load of Mathlib took 60 to 70 s on this Mac.
WARM_TIMEOUT_SECONDS = 300.0
_log = logging.getLogger("fundera")
_TEXT_MESSAGE = re.compile(r"^(?P<file>.*?):(?P<line>\d+):(?P<col>\d+): (?P<sev>error|warning|info|information): ?(?P<msg>.*)$")


@dataclass(frozen=True)
class RunResult:
    returncode: int | None
    stdout: str
    stderr: str
    timed_out: bool


class ProcessRunner(Protocol):
    """The edge to real programs; tests use a hand-written fake."""

    def which(self, name: str) -> str | None: ...

    def run(self, argv: Sequence[str], *, cwd: Path, timeout: float, env: Mapping[str, str]) -> RunResult: ...


class SubprocessRunner:
    def which(self, name: str) -> str | None:
        return shutil.which(name)

    def run(self, argv: Sequence[str], *, cwd: Path, timeout: float, env: Mapping[str, str]) -> RunResult:
        try:
            done = subprocess.run(
                list(argv), cwd=cwd, env=dict(env), capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL
            )
        except subprocess.TimeoutExpired as err:
            return RunResult(None, _text(err.stdout), _text(err.stderr), True)
        return RunResult(done.returncode, done.stdout, done.stderr, False)


def _text(data: bytes | str | None) -> str:
    if data is None:
        return ""
    return data.decode(errors="replace") if isinstance(data, bytes) else data


class LeanUnavailable(RuntimeError):
    """Lean is not on PATH, or no sandbox is there (HTTP 501)."""


@dataclass(frozen=True)
class LeanConfig:
    project_dir: Path | None = None
    work_root: Path | None = None
    timeout_seconds: float = 60.0
    # Run lean with no sandbox when sandbox-exec is missing (--lean-unsandboxed).
    unsandboxed: bool = False
    # Let a request with "allow_eval": true past the text filter (--lean-allow-eval).
    allow_eval: bool = False
    # Lean's own memory limit (lean --memory, in MB). Lean checks it itself; the OS does not.
    memory_mb: int | None = 4096
    # One check at a time; at most queue_limit wait, each at most wait_seconds.
    queue_limit: int = 4
    wait_seconds: float = 120.0


class LeanService:
    def __init__(self, *, runner: ProcessRunner, config: LeanConfig) -> None:
        self._runner = runner
        self._config = config
        self._gate = Gate(slots=1, queue_limit=config.queue_limit, wait_seconds=config.wait_seconds, name="Lean")
        self._toolchain: Path | None = None
        self._lean_path: str | None = None
        self._tools: dict[str, Any] | None = None
        self._tools_lock = threading.Lock()
        # "off" (never warmed), "warming", "ready" or "failed"; /health shows it.
        self._warm = "off"
        self._warm_lock = threading.Lock()

    def tools(self) -> dict[str, Any]:
        """What /health shows. Found once (main calls this at start); the programs do not change while it runs.

        "warm" says whether Mathlib has been loaded once: "warming" while the first load runs.
        """
        with self._tools_lock:
            if self._tools is None:
                self._tools = self._find_tools()
            return {**self._tools, "warm": self._warm}

    @property
    def warm_state(self) -> str:
        return self._warm

    def warm(self) -> str:
        """Checks a trivial statement once, with a longer time limit, so Mathlib is loaded and in the
        system's file cache before the first real check, and the toolchain and LEAN_PATH are found.

        A cold first check otherwise runs past FUNDERA_LEAN_TIMEOUT (measured: 71 s against 60 s).
        Returns the new state; never raises. A warm-up already running is not started again.
        """
        with self._warm_lock:
            if self._warm == "warming":
                return self._warm
            self._warm = "warming"
        state = "failed"
        try:
            answer = self._statement({"lean": WARM_STATEMENT}, timeout=max(WARM_TIMEOUT_SECONDS, self._config.timeout_seconds))
            state = "ready" if answer["elaborates"] else "failed"
            if state == "failed":
                _log.warning("lean: the warm-up gave no verdict: %s", answer.get("problem") or "Lean refused the warm-up statement")
        except Exception as err:  # noqa: BLE001 - the warm-up must never take the service down
            _log.warning("lean: the warm-up did not run: %s", type(err).__name__)
        with self._warm_lock:
            self._warm = state
        return state

    def warm_in_background(self) -> threading.Thread:
        """Starts warm() on a daemon thread and returns it."""
        thread = threading.Thread(target=self.warm, name="lean-warm", daemon=True)
        thread.start()
        return thread

    def _find_tools(self) -> dict[str, Any]:
        info: dict[str, Any] = {"project": str(self._config.project_dir) if self._config.project_dir else None}
        for name in ("lean", "lake"):
            path = self._runner.which(name)
            version = None
            if path is not None:
                result = self._runner.run([path, "--version"], cwd=Path(tempfile.gettempdir()), timeout=10, env=_env())
                if result.returncode == 0:
                    version = result.stdout.strip().splitlines()[0] if result.stdout.strip() else None
            info[name] = {"found": path is not None, "version": version}
        sandboxed = self._runner.which(SANDBOX_EXEC) is not None
        info["sandbox"] = "sandbox-exec" if sandboxed else ("none" if self._config.unsandboxed else "missing")
        info["allow_eval"] = self._config.allow_eval
        return info

    def check(self, source: object, *, allow_eval: bool = False) -> dict[str, Any]:
        return self._check(self._admit(source, allow_eval))

    def goal(self, source: object, *, allow_eval: bool = False) -> dict[str, Any]:
        """The goals left at each "sorry" in the source; see lean_goal for how."""
        text = self._admit(source, allow_eval)
        sorries = lean_goal.sorry_positions(text)
        if not sorries:
            raise InputError('put "sorry" where you want to see the goal')
        patched, prelude_line = lean_goal.with_prelude(text)
        result = self._check(patched)
        messages = lean_goal.shift_back(result["messages"], prelude_line)
        goals, rest = lean_goal.split_goals(messages, sorries)
        result["messages"] = rest
        result["goals"] = goals
        return result

    def check_statement(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """Whether a statement elaborates with "sorry" as its proof; see lean_statement.

        A check that ran past its time limit starts a warm-up in the background: the system has
        likely dropped Mathlib from its file cache, and the next check should not be slow too.
        """
        answer = self._statement(payload)
        if answer["timed_out"] and self._warm != "warming":
            self.warm_in_background()
        if payload.get("truth") is True:
            answer["truth"] = self._truth(payload) if answer["elaborates"] else None
        return answer

    def _truth(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """After the statement elaborates: does a fixed short tactic list prove it, or prove its negation.

        A second Lean run of its own, so a slow tactic can never cost the elaboration verdict: each
        copy has its own heartbeat cap and the whole run the service's time limit. The negation is
        tried only for a closed statement (lean_statement.is_closed). A busy Lean, a time-out or no
        closing tactic is "unknown", never a guess.
        """
        statement, imports, opens = lean_statement.read_request(payload)
        tactics = lean_statement.TACTICS
        negate = lean_statement.is_closed(statement)
        layout = lean_statement.try_layout(statement, imports, opens, tactics, negate=negate)
        try:
            result = self._check(layout.source)
        except Busy:
            return {"verdict": "unknown", "by": None, "reason": "Lean was busy", "tried": [], "negation_tried": False,
                    "heartbeats_per_tactic": lean_statement.TRY_HEARTBEATS, "tactics": [], "negation": []}
        return lean_statement.read_truth(result, layout, statement, tactics, negate=negate)

    def _statement(self, payload: Mapping[str, Any], *, timeout: float | None = None) -> dict[str, Any]:
        statement, imports, opens = lean_statement.read_request(payload)
        self._admit(statement.text, False)
        layout = lean_statement.statement_layout(statement, imports, opens)
        result = self._check(layout.source, timeout=timeout)
        answer = lean_statement.read_statement(result, layout, statement)
        if answer["verdict"] == "none":
            # Lean's own words go to this service's log only: they name files on this Mac.
            _log.warning("lean: no verdict (exit %s): %s", result.get("exit_code"), lean_statement.no_verdict_words(result, layout)[:500])
        return answer

    def try_tactics(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """Which tactics of a fixed short list each close the statement alone, in one Lean run."""
        statement, imports, opens = lean_statement.read_request(payload)
        tactics = lean_statement.read_tactics(payload)
        self._admit(statement.text, False)
        layout = lean_statement.try_layout(statement, imports, opens, tactics)
        return lean_statement.read_try(self._check(layout.source), layout, statement, tactics)

    def _admit(self, source: object, allow_eval: bool) -> str:
        if not isinstance(source, str) or not source.strip():
            raise InputError("source must be a non-empty string")
        if len(source.encode()) > MAX_SOURCE_BYTES:
            raise InputError(f"source is larger than {MAX_SOURCE_BYTES} bytes")
        words = code_words(source)
        if words and not (allow_eval and self._config.allow_eval):
            raise InputError(
                "the source uses " + ", ".join(words) + ", which can run code; this needs \"allow_eval\": true "
                "in the request and a server started with --lean-allow-eval"
            )
        return source

    def _check(self, source: str, *, timeout: float | None = None) -> dict[str, Any]:
        lean = self._runner.which("lean")
        if lean is None:
            raise LeanUnavailable(INSTALL_HELP)
        project = self._config.project_dir
        lake = self._runner.which("lake") if project is not None else None
        if project is not None and lake is None:
            raise LeanUnavailable("FUNDERA_LEAN_PROJECT is set but lake is not on PATH. " + INSTALL_HELP)
        sandbox = self._runner.which(SANDBOX_EXEC)
        if sandbox is None and not self._config.unsandboxed:
            raise LeanUnavailable(
                "Lean checks run only inside the macOS sandbox (sandbox-exec), and it is not on this machine. "
                "Start fundera with --lean-unsandboxed to run them without one."
            )
        with self._gate.enter():
            return self._run(source, lean=lean, lake=lake, project=project, sandbox=sandbox, timeout=timeout or self._config.timeout_seconds)

    def _run(self, source: str, *, lean: str, lake: str | None, project: Path | None, sandbox: str | None, timeout: float) -> dict[str, Any]:
        toolchain = self._find_toolchain(lean, project)
        if toolchain is not None:
            lean = str(toolchain / "bin" / "lean")
            lake = str(toolchain / "bin" / "lake") if lake else None
        elif sandbox is not None:
            raise LeanUnavailable("could not find the Lean toolchain folder (lean --print-prefix failed). " + INSTALL_HELP)
        lean_path = self._find_lean_path(lake, project) if lake and project else None
        root = self._config.work_root or Path(tempfile.gettempdir()) / "fundera-lean"
        root.mkdir(parents=True, exist_ok=True)
        folder = Path(os.path.realpath(tempfile.mkdtemp(prefix="check-", dir=root)))
        try:
            path = folder / "Check.lean"
            path.write_text(source, encoding="utf-8")
            flags = ["--json"] + ([f"--memory={self._config.memory_mb}"] if self._config.memory_mb else [])
            argv = [lean, *flags, str(path)]
            if sandbox is not None:
                assert toolchain is not None
                params = ["-D", f"TOOLCHAIN={toolchain}", "-D", f"WORK={folder}"]
                for index, library in enumerate(sandbox_libraries(lean_path, toolchain)):
                    params += ["-D", f"LIB{index}={library}"]
                argv = [sandbox, "-f", str(SANDBOX_PROFILE), *params, *argv]
            env = {**_env(), "TMPDIR": str(folder)}
            if lean_path is not None:
                env["LEAN_PATH"] = lean_path
            result = self._runner.run(argv, cwd=folder, timeout=timeout, env=env)
        finally:
            shutil.rmtree(folder, ignore_errors=True)
        messages = parse_messages(result.stdout, str(path)) + parse_messages(result.stderr, str(path))
        errors = [m for m in messages if m["severity"] == "error"]
        return {
            "checked": result.returncode == 0 and not result.timed_out and not errors,
            "timed_out": result.timed_out,
            # Lean's exit: negative is a signal (-6: Lean aborted, as on its memory limit); None after a time-out.
            "exit_code": result.returncode,
            "uses_sorry": any("sorry" in m["message"] for m in messages if m["severity"] == "warning"),
            "messages": messages,
            "sandboxed": sandbox is not None,
            "network_denied": sandbox is not None,
        }

    def _find_lean_path(self, lake: str, project: Path) -> str:
        """The project's LEAN_PATH (mathlib's built files), from "lake env" run once outside the sandbox."""
        if self._lean_path is not None:
            return self._lean_path
        result = self._runner.run([lake, "env", "printenv", "LEAN_PATH"], cwd=project, timeout=60, env=_env())
        value = result.stdout.strip().splitlines()[-1] if result.returncode == 0 and result.stdout.strip() else ""
        if not value:
            raise LeanUnavailable(
                "could not read the Lake project's LEAN_PATH (lake env failed); run 'lake exe cache get' in "
                "FUNDERA_LEAN_PROJECT. " + INSTALL_HELP
            )
        self._lean_path = value
        return value

    def _find_toolchain(self, lean: str, project: Path | None) -> Path | None:
        """The real toolchain folder, from "lean --print-prefix" run outside the sandbox.

        The lean on PATH is often elan's proxy, which reads elan's own files; the
        sandbox runs the toolchain's lean directly instead.
        """
        if self._toolchain is not None:
            return self._toolchain
        result = self._runner.run(
            [lean, "--print-prefix"], cwd=project or Path(tempfile.gettempdir()), timeout=30, env=_env()
        )
        prefix = result.stdout.strip().splitlines()[-1] if result.returncode == 0 and result.stdout.strip() else ""
        if not prefix or not os.path.isabs(prefix):
            return None
        self._toolchain = Path(os.path.realpath(prefix))
        return self._toolchain


# How many build folders the sandbox profile can open (its LIB0 ... LIB23).
MAX_SANDBOX_LIBRARIES = 24
_BUILD_FOLDER = "/.lake/build/lib/lean"


def sandbox_libraries(lean_path: str | None, toolchain: Path) -> list[str]:
    """The LEAN_PATH folders the sandbox lets lean read, as real paths.

    Only Lake build folders (".../.lake/build/lib/lean", which hold built files and no
    sources) pass; the toolchain's own lib/lean is open already. Anything else on
    LEAN_PATH (the project folder, a source folder) would open more than lean needs to
    load modules, so it makes the check unavailable instead of widening the sandbox.
    """
    if not lean_path:
        return []
    core = str(toolchain / "lib")
    found: list[str] = []
    for entry in lean_path.split(":"):
        if not entry:
            continue
        real = os.path.realpath(entry)
        if real == core or real.startswith(core + "/"):
            continue
        if not real.endswith(_BUILD_FOLDER):
            raise LeanUnavailable(f"LEAN_PATH holds {entry!r}, which is not a Lake build folder (.lake/build/lib/lean)")
        if real not in found:
            found.append(real)
    if len(found) > MAX_SANDBOX_LIBRARIES:
        raise LeanUnavailable(f"LEAN_PATH holds {len(found)} build folders; the sandbox profile opens at most {MAX_SANDBOX_LIBRARIES}")
    return found


def _env() -> dict[str, str]:
    return {key: os.environ[key] for key in _PASSED_ENV if key in os.environ}


def parse_messages(output: str, source_path: str) -> list[dict[str, Any]]:
    """Reads Lean's --json lines, and plain "file:line:col: severity: text" lines as a fallback.

    Lines are 1-based and columns 0-based, as Lean reports them.
    """
    messages: list[dict[str, Any]] = []
    for raw in output.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("{"):
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                item = None
            if isinstance(item, dict) and "severity" in item:
                pos = item.get("pos") or {}
                messages.append({
                    "severity": _severity(str(item.get("severity"))),
                    "line": pos.get("line"),
                    "column": pos.get("column"),
                    "message": str(item.get("data", "")).replace(source_path, "Check.lean"),
                })
                continue
        match = _TEXT_MESSAGE.match(line)
        if match:
            messages.append({
                "severity": _severity(match["sev"]),
                "line": int(match["line"]),
                "column": int(match["col"]),
                "message": match["msg"].replace(source_path, "Check.lean"),
            })
        elif messages:
            messages[-1]["message"] += "\n" + raw
        else:
            messages.append({"severity": "info", "line": None, "column": None, "message": raw})
    return messages


def _severity(value: str) -> str:
    return "info" if value == "information" else value
