"""The goal at each "sorry": how /lean/goal asks Lean for it.

Lean reports only "declaration uses 'sorry'", not what is left to prove there. So two
macro rules go into the file after its imports. Newer macro rules are tried first,
so every "sorry", as a tactic or as a term, becomes "trace_state" and then a sorry
proof. trace_state prints the goals as an information message at the position of
the sorry it came from.
"""

from __future__ import annotations

import re
from typing import Any

PRELUDE = (
    "macro_rules | `(tactic| sorry) => `(tactic| (trace_state; exact @sorryAx _ false))\n"
    "macro_rules | `(sorry) => `((by trace_state; exact @sorryAx _ false))\n"
)
PRELUDE_LINES = PRELUDE.count("\n")
_SORRY = re.compile(r"(?<![\w.'])sorry(?![\w'!?])")
_HEADER = re.compile(r"^\s*(?:--.*|(?:public\s+)?(?:meta\s+)?import\b.*|prelude\s*|module\s*)?$")


def sorry_positions(source: str) -> list[tuple[int, int]]:
    """(line, column) of each "sorry" word: lines 1-based, columns 0-based, as Lean counts."""
    positions = []
    for number, line in enumerate(source.split("\n"), start=1):
        positions += [(number, match.start()) for match in _SORRY.finditer(line)]
    return positions


def header_end(source: str) -> int:
    """How many leading lines are the header (imports, blank lines, line comments).

    Block comments end the header here; a file whose imports follow a block comment
    gets the prelude before them, and Lean then reports the misplaced imports.
    """
    count = 0
    lines = source.split("\n")
    for index, line in enumerate(lines):
        if not _HEADER.match(line):
            break
        if line.strip():
            count = index + 1
    return count


def with_prelude(source: str) -> tuple[str, int]:
    """The source with the prelude after its header, and the line the prelude starts on."""
    lines = source.split("\n")
    at = header_end(source)
    return "\n".join(lines[:at] + [PRELUDE.rstrip("\n")] + lines[at:]), at + 1


def shift_back(messages: list[dict[str, Any]], prelude_line: int) -> list[dict[str, Any]]:
    """Message lines as in the caller's source; a message inside the prelude gets line None."""
    shifted = []
    for message in messages:
        line = message.get("line")
        if isinstance(line, int) and line >= prelude_line:
            line = line - PRELUDE_LINES if line >= prelude_line + PRELUDE_LINES else None
        shifted.append({**message, "line": line})
    return shifted


def split_goals(messages: list[dict[str, Any]], sorries: list[tuple[int, int]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The information messages printed at a sorry (the goals), and every other message."""
    places = set(sorries)
    goals, rest = [], []
    for message in messages:
        if message["severity"] == "info" and (message["line"], message["column"]) in places:
            goals.append({"line": message["line"], "column": message["column"], "goal": message["message"]})
        else:
            rest.append(message)
    return goals, rest
