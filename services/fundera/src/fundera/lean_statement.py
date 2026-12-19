"""Lean statements: does one elaborate, and does a short fixed tactic list prove it.

A statement is either a declaration header without a proof ("theorem name (x : ℝ) :
x ^ 2 ≥ 0", also "lemma" or "example") or a bare proposition ("∀ x : ℝ, x ^ 2 ≥ 0").
fundera puts it into a file of its own making under an internal name, adds the proof
("sorry" for /lean/check-statement, one tactic per copy for /lean/try), and reads
Lean's messages back with lines and columns as in the caller's text.

The file turns autoImplicit off: otherwise an unknown name such as "foo" in
"x ≥ foo" silently becomes a variable and the statement looks fine.
/lean/try counts a tactic as closing the goal only when its copy has no error and
"#print axioms" names no axiom beyond the three standard ones, so a "sorry" hidden
in the statement can never come back as proved.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, replace
from typing import Any

from .errors import InputError
from .lean_term import REFUSED_PREFIXES, REFUSED_WORDS, admit_term

MAX_STATEMENT_CHARS = 20_000
MAX_IMPORTS = 20
DEFAULT_IMPORTS = ("Mathlib",)
STATEMENT_NAME = "fundera_statement"
TRY_PREFIX = "fundera_try_"
# The copies that try to prove the statement's negation: only for a closed statement (see is_closed).
NEG_PREFIX = "fundera_neg_"
# The fixed list /lean/try runs, in this order, each alone on its own copy.
TACTICS = ("rfl", "norm_num", "simp", "ring", "linarith", "nlinarith", "positivity", "decide", "omega")
# Each tactic gets this many heartbeats (Lean's deterministic work counter; its default is 200000).
TRY_HEARTBEATS = 100_000
STANDARD_AXIOMS = frozenset({"propext", "Classical.choice", "Quot.sound"})

_MODULE = re.compile(r"(?:Mathlib|Batteries|Std|Init|Aesop|Qq|Plausible)(?:\.[A-Za-z_][A-Za-z0-9_]*)*\Z")
_NAMESPACE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*\Z")
_DECL = re.compile(r"(?P<lead>\s*)(?P<kw>theorem|lemma|example)(?![\w'.!?])")
_NAME = re.compile(r"\s+[^\s(\[{:⦃]+")
_ASSIGN = re.compile(r":=")
_PLAIN_NAME = re.compile(r"[^\W\d][\w'.!?₀-₉]*\Z")
# A string literal in Lean's output; its content is never sent back (see _redact).
_STRING = re.compile(r'"(?:[^"\\\n]|\\.)*"')
_AXIOMS = re.compile(r"'(?P<name>[^']+)' (?:depends on axioms: \[(?P<list>[^\]]*)\]|does not depend on any axioms)")
_HEADER_OPTIONS = (
    "set_option autoImplicit false",
    "set_option relaxedAutoImplicit false",
    "set_option linter.unusedTactic false",
    "set_option linter.unusedVariables false",
)


@dataclass(frozen=True)
class Statement:
    """The caller's text split into its name and the part after the name."""

    text: str
    name: str | None
    # The part kept after the keyword and name: binders, a colon and the type.
    rest: str
    # How many characters of the caller's first line come before "rest".
    lead: int
    # A bare proposition: fundera writes " : " in front of it.
    bare: bool = False

    @property
    def lines(self) -> int:
        """How many lines of the generated file are the caller's."""
        return self.rest.count("\n") + 1


@dataclass(frozen=True)
class Layout:
    """Where the caller's text sits in the generated file."""

    source: str
    # For each copy of the statement: (first line, last line of the caller's text, characters
    # fundera wrote before "rest" on the first line, characters of the caller's text before "rest").
    blocks: tuple[tuple[int, int, int, int], ...]
    check_lines: tuple[int, ...]
    axiom_lines: tuple[int, ...]


def read_request(payload: Mapping[str, Any]) -> tuple[Statement, tuple[str, ...], tuple[str, ...]]:
    """The statement, its imports and its opened namespaces, checked."""
    text = payload.get("lean")
    if not isinstance(text, str) or not text.strip():
        raise InputError("lean must be a non-empty string: a statement without a proof")
    text = text.replace("\r\n", "\n")
    if len(text) > MAX_STATEMENT_CHARS:
        raise InputError(f"lean is {len(text)} characters; the limit is {MAX_STATEMENT_CHARS}")
    if _ASSIGN.search(text):
        raise InputError('give the statement without a proof: no ":="')
    imports = _names(payload, "imports", DEFAULT_IMPORTS, _MODULE, "a module of Mathlib, Batteries, Std, Init, Aesop, Qq or Plausible")
    opens = _names(payload, "open", (), _NAMESPACE, "a namespace such as Real")
    for name in opens:
        if any(part in REFUSED_WORDS or part.startswith(REFUSED_PREFIXES) for part in name.split(".")):
            raise InputError(f"open: {name!r} is a namespace of code with side effects or of metaprogramming")
    return admit_statement(split_statement(text)), imports, opens


def admit_statement(statement: Statement) -> Statement:
    """The statement after the allow-list of lean_term: its name a plain name, the rest one term.

    The kept part has its comments blanked out, so the file fundera writes holds none of them.
    """
    if statement.name is not None and (
        not _PLAIN_NAME.match(statement.name)
        or any(part in REFUSED_WORDS or part.startswith(REFUSED_PREFIXES) for part in statement.name.split("."))
    ):
        raise InputError(f"the name {statement.name!r} is not a plain Lean name")
    if statement.bare:
        kept = admit_term(statement.rest[3:])
        return replace(statement, rest=" : " + kept)
    return replace(statement, rest=admit_term(statement.rest))


def _names(payload: Mapping[str, Any], key: str, default: tuple[str, ...], pattern: re.Pattern[str], what: str) -> tuple[str, ...]:
    value = payload.get(key)
    if value is None:
        return default
    if not isinstance(value, list) or len(value) > MAX_IMPORTS or not all(isinstance(v, str) for v in value):
        raise InputError(f"{key} must be a list of at most {MAX_IMPORTS} names")
    for name in value:
        if not pattern.match(name):
            raise InputError(f"{key}: {name!r} is not {what}")
    return tuple(value)


def split_statement(text: str) -> Statement:
    """Finds the keyword and name of a declaration header; a bare proposition has neither."""
    match = _DECL.match(text)
    if match is None:
        lead = len(text) - len(text.lstrip(" \t"))
        return Statement(text, None, " : " + text[lead:], lead, bare=True)
    end = match.end()
    name = None
    if match["kw"] != "example":
        found = _NAME.match(text, end)
        if found is None:
            raise InputError(f"{match['kw']} needs a name")
        name, end = found.group().strip(), found.end()
    if "\n" in text[:end]:
        raise InputError("put the keyword and the name on the first line")
    return Statement(text, name, text[end:], end)


def _header(imports: tuple[str, ...], opens: tuple[str, ...]) -> list[str]:
    lines = [f"import {name}" for name in imports]
    lines += list(_HEADER_OPTIONS)
    if opens:
        lines.append("open " + " ".join(opens))
    return lines + [""]


def _block(lines: list[str], decl: str, statement: Statement, proof: list[str], options: list[str]) -> tuple[int, int, int, int]:
    lines.extend(options)
    first = len(lines) + 1
    prefix = f"theorem {decl}"
    # A bare proposition goes inside parentheses fundera writes, so it is read as one term:
    # its brackets are balanced (lean_term), so it cannot close them early.
    rest = " : (" + statement.rest[3:] + ")" if statement.bare else statement.rest
    rest_lines = rest.split("\n")
    lines.append(prefix + rest_lines[0])
    lines.extend(rest_lines[1:])
    lines.extend(proof)
    # The " : (" fundera writes before a bare proposition is not the caller's either.
    return first, first + statement.lines - 1, len(prefix) + (4 if statement.bare else 0), statement.lead


def statement_layout(statement: Statement, imports: tuple[str, ...], opens: tuple[str, ...]) -> Layout:
    """The file for /lean/check-statement: the statement with "sorry", then two #check lines."""
    lines = _header(imports, opens)
    block = _block(lines, STATEMENT_NAME, statement, [":= by sorry"], [])
    lines.append(f"#check {STATEMENT_NAME}")
    lines.append(f"#check @{STATEMENT_NAME}")
    count = len(lines)
    return Layout("\n".join(lines) + "\n", (block,), (count - 1, count), ())


def is_closed(statement: Statement) -> bool:
    """No free variables in the header: a bare proposition, or a header with no binders before its colon.

    Only a closed statement has a negation fundera can write as it stands ("¬ (2 + 2 = 5)"); a header
    with binders ("theorem t (x : ℝ) : ...") is tried as stated only.
    """
    return statement.bare or statement.rest.lstrip().startswith(":")


def negated(statement: Statement) -> Statement:
    """A closed statement's negation, "¬ (P)": P is one balanced term (lean_term), so the parentheses hold it."""
    if not is_closed(statement):
        raise ValueError("only a closed statement is negated")
    proposition = statement.rest.lstrip()[1:]
    return Statement(statement.text, None, " : ¬ (" + proposition + ")", statement.lead)


def try_layout(
    statement: Statement, imports: tuple[str, ...], opens: tuple[str, ...], tactics: tuple[str, ...], *, negate: bool = False
) -> Layout:
    """The /lean/try file: the statement with "sorry" (block 0), then one copy per tactic.

    With negate (a closed statement only) the file then holds one copy of "¬ (P)" per tactic,
    named fundera_neg_<i>, each after its own heartbeat cap and with no "intros" (that would
    take P itself as a hypothesis and leave False, a goal most of these tactics cannot see through).
    """
    lines = _header(imports, opens)
    blocks = [_block(lines, STATEMENT_NAME, statement, [":= by sorry"], [])]
    lines.append(f"#check {STATEMENT_NAME}")
    lines.append(f"#check @{STATEMENT_NAME}")
    checks = (len(lines) - 1, len(lines))
    axiom_lines = []
    for index, tactic in enumerate(tactics):
        name = f"{TRY_PREFIX}{index}"
        proof = [":= by", "  intros", f"  {tactic}"]
        blocks.append(_block(lines, name, statement, proof, [f"set_option maxHeartbeats {TRY_HEARTBEATS} in"]))
        lines.append(f"#print axioms {name}")
        axiom_lines.append(len(lines))
    if negate:
        opposite = negated(statement)
        for index, tactic in enumerate(tactics):
            name = f"{NEG_PREFIX}{index}"
            blocks.append(_block(lines, name, opposite, [":= by", f"  {tactic}"], [f"set_option maxHeartbeats {TRY_HEARTBEATS} in"]))
            lines.append(f"#print axioms {name}")
            axiom_lines.append(len(lines))
    return Layout("\n".join(lines) + "\n", tuple(blocks), checks, tuple(axiom_lines))


def read_tactics(payload: Mapping[str, Any]) -> tuple[str, ...]:
    value = payload.get("tactics")
    if value is None:
        return TACTICS
    if not isinstance(value, list) or not value or not all(isinstance(v, str) and v in TACTICS for v in value):
        raise InputError("tactics must be a non-empty list taken from: " + ", ".join(TACTICS))
    return tuple(dict.fromkeys(value))


def _in_block(message: Mapping[str, Any], block: tuple[int, int, int, int]) -> bool:
    line = message.get("line")
    return isinstance(line, int) and block[0] <= line <= block[1]


def _block_of(message: Mapping[str, Any], layout: Layout, index: int) -> bool:
    """The message is in the copy's lines, its proof lines included (up to the next copy or check)."""
    line = message.get("line")
    if not isinstance(line, int):
        return False
    first = layout.blocks[index][0]
    following = [b[0] for b in layout.blocks[index + 1 :]] + [c for c in layout.check_lines if c > first]
    following += [a for a in layout.axiom_lines if a > first]
    end = min(following) if following else line + 1
    # The set_option line of the next copy sits just before it.
    return first <= line < end


def to_caller(message: Mapping[str, Any], layout: Layout, index: int = 0) -> dict[str, Any]:
    """A message with its position in the caller's text; outside that text, line and column are None."""
    first, _last, written, theirs = layout.blocks[index]
    out = {"severity": message["severity"], "line": None, "column": None, "message": message["message"]}
    line, column = message.get("line"), message.get("column")
    if not _in_block(message, layout.blocks[index]) or not isinstance(line, int) or not isinstance(column, int):
        return out
    if line == first:
        column = max(0, column - written) + theirs
    out["line"], out["column"] = line - first + 1, column
    return out


def _redact(text: str) -> str:
    """Lean's text with the content of every string literal left out.

    The statement routes refuse string literals, so any string in Lean's output did not
    come from the caller: whatever it holds is never sent back.
    """
    return _STRING.sub('"…"', text)


def _statement_messages(messages: list[dict[str, Any]], layout: Layout) -> tuple[list[dict[str, Any]], dict[int, str]]:
    """Errors and warnings of copy 0 placed in the caller's text, and what each #check line printed."""
    first = layout.blocks[0][0]
    found, checks = [], {}
    for message in messages:
        line = message.get("line")
        if isinstance(line, int) and line in layout.check_lines:
            if message["severity"] == "info":
                checks[line] = message["message"]
            elif message["severity"] == "error":
                checks.setdefault(-1, message["message"])
            continue
        if not _block_of(message, layout, 0):
            continue
        text = message["message"]
        if message["severity"] == "warning" and line == first and text.startswith("declaration uses") and "sorry" in text:
            continue  # the sorry fundera wrote
        found.append(to_caller(message, layout, 0))
    return found, checks


def _pretty(checks: dict[int, str], layout: Layout, statement: Statement) -> dict[str, str | None]:
    """The statement as Lean prints it: its signature, its proposition and a whole header."""
    signature_line, proposition_line = layout.check_lines
    signature = checks.get(signature_line)
    proposition = checks.get(proposition_line)
    if signature is None or not signature.startswith(STATEMENT_NAME):
        return {"statement": None, "signature": None, "proposition": None}
    signature = signature[len(STATEMENT_NAME) :].strip()
    if proposition is not None and proposition.startswith(STATEMENT_NAME + " :"):
        proposition = proposition[len(STATEMENT_NAME) + 2 :].strip()
    signature = _redact(signature)
    proposition = _redact(proposition) if proposition is not None else None
    return {"statement": f"theorem {statement.name or 'claim'} {signature}", "signature": signature, "proposition": proposition}


def _loose_messages(result: Mapping[str, Any], layout: Layout) -> list[dict[str, Any]]:
    """What Lean said outside the caller's statement that can stop a check: an error in the header
    (an import Lean could not load, at line 1), an error on a #check line, and any text with no
    position (Lean's stderr, such as an abort on its memory limit)."""
    loose = []
    for message in result["messages"]:
        line = message.get("line")
        if line is None:
            loose.append(message)
        elif message["severity"] == "error" and (line in layout.check_lines or not _block_of(message, layout, 0)):
            loose.append(message)
    return loose


def no_verdict_words(result: Mapping[str, Any], layout: Layout) -> str:
    """Lean's own words when it gave no verdict, string contents left out; for the service's log only."""
    return _redact(" ".join(str(m["message"]).strip() for m in _loose_messages(result, layout)).strip())


def no_verdict_reason(result: Mapping[str, Any], layout: Layout) -> str:
    """Why Lean gave no verdict, in plain words that name no file and quote nothing.

    Seen with a real Lean: an import it cannot load is an error at line 1, outside the caller's
    text; an abort on its memory limit is exit -6 with only a line on stderr. Both used to read
    as "no errors and no verdict".
    """
    said = no_verdict_words(result, layout)
    code = result.get("exit_code")
    if "memory" in said and ("excessive" in said or "memory_exception" in said or "out of memory" in said):
        return "Lean ran past its memory limit"
    if "object file" in said or "unknown module" in said or "unknown package" in said:
        return "Lean could not load its library (Mathlib)"
    if isinstance(code, int) and code < 0:
        return f"Lean stopped unexpectedly (signal {-code})"
    if said:
        return "Lean stopped with an error outside the statement"
    if isinstance(code, int) and code != 0:
        return f"Lean ended with exit {code} and said nothing"
    return "Lean ended without printing the statement"


def read_statement(result: Mapping[str, Any], layout: Layout, statement: Statement) -> dict[str, Any]:
    """The /lean/check-statement answer from a Lean run of statement_layout.

    "verdict" is one of: "elaborates" (Lean printed the statement back), "refused" (Lean gave
    errors in the caller's text), "timed-out", or "none": Lean ran but said nothing about the
    statement; "problem" then says why in plain words. Only the first two judge the statement.
    """
    messages, checks = _statement_messages(list(result["messages"]), layout)
    messages = [{**m, "message": _redact(m["message"])} for m in messages]
    errors = [m for m in messages if m["severity"] == "error"]
    pretty = _pretty(checks, layout, statement) if not errors else {"statement": None, "signature": None, "proposition": None}
    elaborates = not errors and not result["timed_out"] and pretty["signature"] is not None
    if result["timed_out"]:
        verdict = "timed-out"
    elif errors:
        verdict = "refused"
    elif elaborates:
        verdict = "elaborates"
    else:
        verdict = "none"
    return {
        "elaborates": elaborates,
        "verdict": verdict,
        "problem": no_verdict_reason(result, layout) if verdict == "none" else None,
        "errors": errors,
        "warnings": [m for m in messages if m["severity"] == "warning"],
        **pretty,
        "name": statement.name,
        "timed_out": result["timed_out"],
        "sandboxed": result["sandboxed"],
        "network_denied": result["network_denied"],
    }


def _axioms_of(messages: list[dict[str, Any]], layout: Layout) -> dict[str, list[str]]:
    """What each "#print axioms" line said: the axioms of each copy's proof, by the copy's name."""
    axioms: dict[str, list[str]] = {}
    for message in messages:
        if message.get("line") in layout.axiom_lines and message["severity"] == "info":
            found = _AXIOMS.search(message["message"])
            if found:
                listed = found["list"]
                axioms[found["name"]] = [a.strip() for a in listed.split(",") if a.strip()] if listed else []
    return axioms


def _outcome(result: Mapping[str, Any], layout: Layout, answer: Mapping[str, Any], axioms: Mapping[str, list[str]], index: int, name: str, tactic: str) -> dict[str, Any]:
    """Whether the copy in block index, named name, closed its goal: no error in it and only the standard axioms."""
    messages = list(result["messages"])
    errors = [m for m in messages if m["severity"] == "error" and _block_of(m, layout, index)]
    used = axioms.get(name)
    closed = bool(
        answer["elaborates"] and not result["timed_out"] and not errors and used is not None
        and set(used) <= STANDARD_AXIOMS
    )
    if not answer["elaborates"]:
        reason = "the statement does not elaborate"
    elif result["timed_out"]:
        reason = "Lean ran past its time limit"
    elif errors:
        reason = _redact(errors[0]["message"])[:300]
    elif used is None:
        reason = "Lean did not report the axioms of this proof"
    elif not set(used) <= STANDARD_AXIOMS:
        reason = "the proof uses " + ", ".join(sorted(set(used) - STANDARD_AXIOMS))
    else:
        reason = None
    return {"tactic": tactic, "closed": closed, "reason": reason, "axioms": used}


def read_try(result: Mapping[str, Any], layout: Layout, statement: Statement, tactics: tuple[str, ...]) -> dict[str, Any]:
    """The /lean/try answer: the statement check, then which tactics closed the goal."""
    answer = read_statement(result, layout, statement)
    axioms = _axioms_of(list(result["messages"]), layout)
    outcomes = [_outcome(result, layout, answer, axioms, index, f"{TRY_PREFIX}{index - 1}", tactic) for index, tactic in enumerate(tactics, start=1)]
    closing = [o["tactic"] for o in outcomes if o["closed"]]
    answer.update({
        "tactics": outcomes,
        "closed_by": closing,
        "checked_by": f"checked by Lean: {closing[0]}" if closing else None,
        "heartbeats_per_tactic": TRY_HEARTBEATS,
    })
    return answer


def read_truth(result: Mapping[str, Any], layout: Layout, statement: Statement, tactics: tuple[str, ...], *, negate: bool) -> dict[str, Any]:
    """Whether Lean proved the statement, or (closed statements only) proved its negation, from a run of
    try_layout(..., negate=negate). Never more than Lean established:

    - "proved": a tactic closed the statement as stated, with only the standard axioms;
    - "refuted": a tactic closed "¬ (P)" the same way;
    - "unknown": neither, or (which a sound Lean never gives) both.
    "by" names the tactic; "tried" the tactics; "negation_tried" whether "¬ (P)" was tried at all.
    """
    answer = read_try(result, layout, statement, tactics)
    axioms = _axioms_of(list(result["messages"]), layout)
    first_neg = 1 + len(tactics)
    against = (
        [_outcome(result, layout, answer, axioms, first_neg + i, f"{NEG_PREFIX}{i}", tactic) for i, tactic in enumerate(tactics)]
        if negate
        else []
    )
    proved = answer["closed_by"]
    refuted = [o["tactic"] for o in against if o["closed"]]
    if proved and not refuted:
        verdict, by = "proved", proved[0]
    elif refuted and not proved:
        verdict, by = "refuted", refuted[0]
    else:
        verdict, by = "unknown", None
    if verdict != "unknown":
        reason = None
    elif proved and refuted:
        reason = "Lean closed both the statement and its negation; nothing is claimed"
    elif result["timed_out"]:
        reason = "Lean ran past its time limit"
    elif not answer["elaborates"]:
        reason = "the statement does not elaborate"
    else:
        reason = "no tactic of the fixed list closed it" + (" or its negation" if negate else "")
    return {
        "verdict": verdict,
        "by": by,
        "reason": reason,
        "tried": list(tactics),
        "negation_tried": negate,
        "heartbeats_per_tactic": TRY_HEARTBEATS,
        "tactics": answer["tactics"],
        "negation": against,
    }
