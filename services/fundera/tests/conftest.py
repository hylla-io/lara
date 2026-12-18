"""Hand-written fakes for the two slow edges: worker processes and Lean."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest

from fundera.errors import ComputeTimeout
from fundera.lean import LeanConfig, LeanService, RunResult
from fundera.ops import run_operation


class InlineEngine:
    """Runs operations in this process; records calls; can pretend to time out."""

    def __init__(self, *, time_out: bool = False) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.time_out = time_out

    def run(self, operation: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        self.calls.append((operation, dict(payload)))
        if self.time_out:
            raise ComputeTimeout("stopped after the time limit of 1 seconds")
        return run_operation(operation, payload)


@dataclass
class FakeRunner:
    """Pretends to be the programs on PATH. Records each run and what Lean was given."""

    programs: dict[str, str] = field(default_factory=dict)
    versions: dict[str, str] = field(default_factory=dict)
    lean_result: RunResult = field(default_factory=lambda: RunResult(0, "", "", False))
    # What "lean --print-prefix" prints; None makes it fail.
    prefix: str | None = None
    # What "lake env printenv LEAN_PATH" prints; None makes it fail.
    lean_path: str | None = None
    runs: list[dict[str, Any]] = field(default_factory=list)

    def which(self, name: str) -> str | None:
        return self.programs.get(name)

    def run(self, argv: Sequence[str], *, cwd: Path, timeout: float, env: Mapping[str, str]) -> RunResult:
        record: dict[str, Any] = {"argv": list(argv), "cwd": cwd, "timeout": timeout, "env": dict(env)}
        if argv[-1] == "--version":
            self.runs.append(record)
            return RunResult(0, self.versions.get(argv[0], "") + "\n", "", False)
        if list(argv[-3:]) == ["env", "printenv", "LEAN_PATH"]:
            self.runs.append(record)
            return RunResult(0, self.lean_path + "\n", "", False) if self.lean_path else RunResult(1, "", "no", False)
        if argv[-1] == "--print-prefix":
            self.runs.append(record)
            return RunResult(0, self.prefix + "\n", "", False) if self.prefix else RunResult(1, "", "no", False)
        source = Path(argv[-1])
        record["source"] = source.read_text(encoding="utf-8")
        record["folder_existed"] = source.parent.is_dir()
        self.runs.append(record)
        return self.lean_result


SECRET = "s" * 40
PORT = 8791
GOOD_HEADERS = {"Host": f"127.0.0.1:{PORT}", "Content-Type": "application/json", "X-Fundera-Secret": SECRET}


@pytest.fixture
def lean_absent() -> LeanService:
    return LeanService(runner=FakeRunner(), config=LeanConfig())


@pytest.fixture
def work_root(tmp_path: Path) -> Path:
    return tmp_path / "lean-work"
