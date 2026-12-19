import json
from pathlib import Path

import pytest
from conftest import FakeRunner

from fundera.errors import InputError
from fundera.lean import WARM_STATEMENT, LeanConfig, LeanService, RunResult
from fundera.lean_statement import (
    STATEMENT_NAME,
    TACTICS,
    TRY_HEARTBEATS,
    is_closed,
    negated,
    read_request,
    read_statement,
    read_truth,
    read_try,
    split_statement,
    statement_layout,
    try_layout,
)

RUN = {"timed_out": False, "sandboxed": True, "network_denied": True}


def message(severity: str, line: int | None, column: int | None, text: str) -> dict:
    return {"severity": severity, "line": line, "column": column, "message": text}


def json_line(severity: str, line: int, column: int, text: str) -> str:
    return json.dumps({"severity": severity, "pos": {"line": line, "column": column}, "data": text})


@pytest.mark.parametrize(
    ("text", "name", "rest", "lead", "bare"),
    [
        ("theorem t (x : ℝ) : x ^ 2 ≥ 0", "t", " (x : ℝ) : x ^ 2 ≥ 0", 9, False),
        ("  lemma my.name' : True", "my.name'", " : True", 16, False),
        ("example (a : ℕ) : a = a", None, " (a : ℕ) : a = a", 7, False),
        ("∀ x : ℝ, x ≤ x", None, " : ∀ x : ℝ, x ≤ x", 0, True),
        ("  1 + 1 = 2", None, " : 1 + 1 = 2", 2, True),
        ("theorems_are_fun = 1", None, " : theorems_are_fun = 1", 0, True),
    ],
)
def test_split_statement(text: str, name: str | None, rest: str, lead: int, bare: bool) -> None:
    statement = split_statement(text)
    assert (statement.name, statement.rest, statement.lead, statement.bare) == (name, rest, lead, bare)


@pytest.mark.parametrize(
    ("payload", "words"),
    [
        ({}, "non-empty"),
        ({"lean": "   "}, "non-empty"),
        ({"lean": "theorem t : True := trivial"}, "without a proof"),
        ({"lean": "x" * 20_001}, "limit"),
        ({"lean": "theorem"}, "needs a name"),
        ({"lean": "True", "imports": ["Lean.Elab"]}, "not a module"),
        ({"lean": "True", "imports": "Mathlib"}, "list"),
        ({"lean": "True", "imports": ["Mathlib\n#eval 1"]}, "not a module"),
        ({"lean": "True", "open": ["Real in #eval"]}, "namespace"),
    ],
)
def test_bad_requests_are_refused(payload: dict, words: str) -> None:
    with pytest.raises(InputError, match=words):
        read_request(payload)


def test_request_defaults_to_mathlib_and_reads_opens() -> None:
    statement, imports, opens = read_request({"lean": "π > 3", "open": ["Real"]})
    assert (statement.rest, imports, opens) == (" : π > 3", ("Mathlib",), ("Real",))
    _, imports, _ = read_request({"lean": "True", "imports": ["Mathlib.Analysis.SpecialFunctions.Pow.Real"]})
    assert imports == ("Mathlib.Analysis.SpecialFunctions.Pow.Real",)


def test_statement_file_turns_auto_implicit_off_and_checks_twice() -> None:
    statement = split_statement("theorem t (x : ℝ) :\n  x ^ 2 ≥ 0")
    layout = statement_layout(statement, ("Mathlib",), ("Real",))
    lines = layout.source.split("\n")
    assert lines[0] == "import Mathlib"
    assert "set_option autoImplicit false" in lines
    assert "open Real" in lines
    first = layout.blocks[0][0]
    assert lines[first - 1] == f"theorem {STATEMENT_NAME} (x : ℝ) :"
    assert lines[first] == "  x ^ 2 ≥ 0"
    assert lines[first + 1] == ":= by sorry"
    assert [lines[n - 1] for n in layout.check_lines] == [f"#check {STATEMENT_NAME}", f"#check @{STATEMENT_NAME}"]


def test_statement_answer_reads_the_check_lines_and_drops_fundera_sorry() -> None:
    statement = split_statement("theorem sq (x : ℝ) : x ^ 2 ≥ 0")
    layout = statement_layout(statement, ("Mathlib",), ())
    first = layout.blocks[0][0]
    messages = [
        message("warning", first, 8, "declaration uses `sorry`"),
        message("info", layout.check_lines[0], 0, f"{STATEMENT_NAME} (x : ℝ) : x ^ 2 ≥ 0"),
        message("info", layout.check_lines[1], 0, f"{STATEMENT_NAME} : ∀ (x : ℝ), x ^ 2 ≥ 0"),
    ]
    answer = read_statement({**RUN, "messages": messages}, layout, statement)
    assert answer["elaborates"] is True
    assert answer["errors"] == [] and answer["warnings"] == []
    assert answer["statement"] == "theorem sq (x : ℝ) : x ^ 2 ≥ 0"
    assert answer["signature"] == "(x : ℝ) : x ^ 2 ≥ 0"
    assert answer["proposition"] == "∀ (x : ℝ), x ^ 2 ≥ 0"


@pytest.mark.parametrize(
    ("text", "at", "expected"),
    [
        # A bare proposition: fundera wrote "theorem fundera_statement : (" in front of it.
        ("x ≥ foo", (0, len(f"theorem {STATEMENT_NAME} : (") + 4), (1, 4)),
        # A declaration: fundera's name is longer than "t"; columns move with it.
        ("theorem t (x : ℝ) : x ≥ foo", (0, len(f"theorem {STATEMENT_NAME} (x : ℝ) : x ≥ ")), (1, 24)),
        # Later lines keep their columns.
        ("∀ x : ℝ,\n  x ≥ foo", (1, 6), (2, 6)),
        # Leading spaces of a bare proposition count in the caller's columns.
        ("   x ≥ foo", (0, len(f"theorem {STATEMENT_NAME} : (") + 4), (1, 7)),
    ],
)
def test_errors_come_back_at_the_callers_line_and_column(text: str, at: tuple[int, int], expected: tuple[int, int]) -> None:
    statement = split_statement(text)
    layout = statement_layout(statement, ("Mathlib",), ())
    first = layout.blocks[0][0]
    messages = [
        message("error", first + at[0], at[1], "Unknown identifier `foo`"),
        message("error", layout.check_lines[0], 7, f"Unknown identifier '{STATEMENT_NAME}'"),
    ]
    answer = read_statement({**RUN, "messages": messages}, layout, statement)
    assert answer["elaborates"] is False
    assert [(e["line"], e["column"]) for e in answer["errors"]] == [expected]
    assert answer["statement"] is None


def test_an_error_after_the_callers_text_has_no_position() -> None:
    statement = split_statement("(1 + 1 = 2")
    layout = statement_layout(statement, ("Mathlib",), ())
    first = layout.blocks[0][0]
    messages = [message("error", first + 1, 0, "unexpected token ':='; expected ')'")]
    answer = read_statement({**RUN, "messages": messages}, layout, statement)
    assert answer["errors"] == [message("error", None, None, "unexpected token ':='; expected ')'")]
    assert answer["elaborates"] is False


def test_a_time_out_never_elaborates() -> None:
    statement = split_statement("True")
    layout = statement_layout(statement, ("Mathlib",), ())
    answer = read_statement({**RUN, "timed_out": True, "messages": []}, layout, statement)
    assert answer["elaborates"] is False


def try_case(text: str, tactics: tuple[str, ...]):
    statement = split_statement(text)
    layout = try_layout(statement, ("Mathlib",), (), tactics)
    checks = [
        message("info", layout.check_lines[0], 0, f"{STATEMENT_NAME} (a : ℝ) : a + a = 2 * a"),
        message("info", layout.check_lines[1], 0, f"{STATEMENT_NAME} : ∀ (a : ℝ), a + a = 2 * a"),
    ]
    return statement, layout, checks


def axioms(layout, index: int, names: str | None) -> dict:
    text = f"'fundera_try_{index}' " + (f"depends on axioms: [{names}]" if names is not None else "does not depend on any axioms")
    return message("info", layout.axiom_lines[index], 0, text)


def test_try_file_runs_each_tactic_alone_with_a_heartbeat_cap() -> None:
    _, layout, _ = try_case("theorem t (a : ℝ) : a + a = 2 * a", ("simp", "ring"))
    source = layout.source
    assert source.count(f"set_option maxHeartbeats {TRY_HEARTBEATS} in") == 2
    assert "theorem fundera_try_0 (a : ℝ) : a + a = 2 * a\n:= by\n  intros\n  simp\n#print axioms fundera_try_0" in source
    assert "theorem fundera_try_1 (a : ℝ) : a + a = 2 * a\n:= by\n  intros\n  ring\n#print axioms fundera_try_1" in source


def test_try_reports_which_tactics_close_the_goal() -> None:
    tactics = ("simp", "ring", "decide")
    statement, layout, checks = try_case("theorem t (a : ℝ) : a + a = 2 * a", tactics)
    messages = checks + [
        message("error", layout.blocks[1][0] + 1, 3, "simp made no progress"),
        axioms(layout, 0, "propext, sorryAx, Classical.choice, Quot.sound"),
        axioms(layout, 1, "propext, Classical.choice, Quot.sound"),
        message("error", layout.blocks[3][0] + 3, 2, "failed to synthesize Decidable"),
        axioms(layout, 2, "sorryAx"),
    ]
    answer = read_try({**RUN, "messages": messages}, layout, statement, tactics)
    assert answer["elaborates"] is True
    assert [(t["tactic"], t["closed"]) for t in answer["tactics"]] == [("simp", False), ("ring", True), ("decide", False)]
    assert answer["tactics"][0]["reason"] == "simp made no progress"
    assert answer["closed_by"] == ["ring"]
    assert answer["checked_by"] == "checked by Lean: ring"


@pytest.mark.parametrize(
    ("axiom_message", "reason"),
    [
        ("sorryAx", "the proof uses sorryAx"),  # a sorry hidden in the statement, with no error
        ("propext, Lean.ofReduceBool", "the proof uses Lean.ofReduceBool"),
        (None, "did not report"),
    ],
)
def test_a_tactic_without_errors_still_needs_clean_axioms(axiom_message: str | None, reason: str) -> None:
    statement, layout, checks = try_case("theorem t (a : ℝ) : a + a = 2 * a", ("ring",))
    messages = checks + ([axioms(layout, 0, axiom_message)] if axiom_message else [])
    answer = read_try({**RUN, "messages": messages}, layout, statement, ("ring",))
    assert answer["tactics"][0]["closed"] is False
    assert reason in answer["tactics"][0]["reason"]
    assert answer["checked_by"] is None


def test_try_on_a_statement_that_does_not_elaborate_closes_nothing() -> None:
    statement, layout, _ = try_case("x ≥ foo", ("decide",))
    messages = [
        message("error", layout.blocks[0][0], 30, "Unknown identifier `foo`"),
        axioms(layout, 0, None),  # cannot happen in Lean, and still must not count
    ]
    answer = read_try({**RUN, "messages": messages}, layout, statement, ("decide",))
    assert answer["elaborates"] is False
    assert answer["tactics"][0] == {"tactic": "decide", "closed": False, "reason": "the statement does not elaborate", "axioms": []}


def test_a_proof_free_axiom_list_counts_as_closed() -> None:
    statement, layout, checks = try_case("theorem t (a : ℝ) : a + a = 2 * a", ("decide",))
    answer = read_try({**RUN, "messages": checks + [axioms(layout, 0, None)]}, layout, statement, ("decide",))
    assert answer["tactics"][0]["closed"] is True


# Through the service, with a fake Lean.


def service(runner: FakeRunner, work_root: Path) -> LeanService:
    return LeanService(runner=runner, config=LeanConfig(work_root=work_root, unsandboxed=True, memory_mb=None, timeout_seconds=7))


def test_check_statement_runs_one_lean_on_the_generated_file(work_root: Path) -> None:
    statement = split_statement("1 + 1 = 2")
    layout = statement_layout(statement, ("Mathlib",), ())
    out = "\n".join([
        json_line("warning", layout.blocks[0][0], 8, "declaration uses `sorry`"),
        json_line("information", layout.check_lines[0], 0, f"{STATEMENT_NAME} : 1 + 1 = 2"),
        json_line("information", layout.check_lines[1], 0, f"{STATEMENT_NAME} : 1 + 1 = 2"),
    ])
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(0, out, "", False))
    answer = service(runner, work_root).check_statement({"lean": "1 + 1 = 2"})
    runs = [run for run in runner.runs if "source" in run]
    assert len(runs) == 1
    assert runs[0]["source"] == layout.source
    assert runs[0]["timeout"] == 7
    assert answer["elaborates"] is True
    assert answer["statement"] == "theorem claim : 1 + 1 = 2"


def test_try_runs_every_tactic_in_one_lean_process(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    answer = service(runner, work_root).try_tactics({"lean": "True"})
    runs = [run for run in runner.runs if "source" in run]
    assert len(runs) == 1
    assert [t["tactic"] for t in answer["tactics"]] == list(TACTICS)


def test_try_takes_a_subset_of_the_fixed_list_only(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    lean = service(runner, work_root)
    assert [t["tactic"] for t in lean.try_tactics({"lean": "True", "tactics": ["ring", "simp", "ring"]})["tactics"]] == ["ring", "simp"]
    for bad in (["exact?"], ["ring; sorry"], [], "ring"):
        with pytest.raises(InputError, match="tactics"):
            lean.try_tactics({"lean": "True", "tactics": bad})


@pytest.mark.parametrize("text", ["open IO in True", "theorem t : (by run_tac pure ()) = 1", "#eval 1"])
def test_statement_words_that_run_code_never_reach_lean(text: str, work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    lean = service(runner, work_root)
    for run in (lean.check_statement, lean.try_tactics):
        # Never "allow_eval" here: the statement routes take one term, whatever the server's switches.
        with pytest.raises(InputError, match="one Lean term"):
            run({"lean": text})
    assert runner.runs == []


# The reviewer's attack, as sent: it read the project's lean-toolchain through include_str.
REVIEWER_ATTACK = 'example : (include_str "/p/lean-project/lean-toolchain" : String) = include_str "/etc/hosts"'
# The per-tactic cap dodge: a by-block of the caller's own with its own heartbeat option.
HEARTBEAT_DODGE = "(by set_option maxHeartbeats 0 in decide : 2 ^ 20 = 2 ^ 20) = rfl"


@pytest.mark.parametrize("text", [REVIEWER_ATTACK, HEARTBEAT_DODGE, "theorem t (h : (by exact True)) : True"])
def test_attacks_never_reach_lean_on_either_route(text: str, work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    lean = service(runner, work_root)
    for run in (lean.check_statement, lean.try_tactics):
        with pytest.raises(InputError, match="one Lean term"):
            run({"lean": text})
    assert runner.runs == []


@pytest.mark.parametrize(("payload", "words"), [
    ({"lean": "True", "open": ["Lean"]}, "side effects"),
    ({"lean": "True", "open": ["IO.FS"]}, "side effects"),
    ({"lean": "True", "open": ["System"]}, "side effects"),
    ({"lean": "theorem «include_str» : True"}, "plain Lean name"),
    ({"lean": "theorem IO.x : True"}, "plain Lean name"),
])
def test_opens_and_names_of_code_are_refused(payload: dict, words: str) -> None:
    with pytest.raises(InputError, match=words):
        read_request(payload)


def test_a_bare_proposition_is_written_inside_parentheses_without_its_comments() -> None:
    statement, _, _ = read_request({"lean": "1 + 1 = 2 -- a note\n  ∧ True /- more -/"})
    layout = statement_layout(statement, ("Init",), ())
    first = layout.blocks[0][0]
    lines = layout.source.split("\n")
    assert lines[first - 1] == f"theorem {STATEMENT_NAME} : (1 + 1 = 2" + " " * 10
    assert lines[first] == "  ∧ True" + " " * 11 + ")"
    assert "note" not in layout.source and "more" not in layout.source


def test_the_only_tactic_blocks_in_the_try_file_are_fundera_s_own() -> None:
    statement, imports, opens = read_request({"lean": "theorem t (a b : ℕ) : a + b = b + a"})
    layout = try_layout(statement, imports, opens, TACTICS)
    copies = len(TACTICS) + 1
    assert layout.source.count(" by") == copies  # ":= by sorry" once, ":= by" for each tactic
    assert layout.source.count("set_option maxHeartbeats") == len(TACTICS)
    assert "maxHeartbeats 0" not in layout.source


def test_string_contents_in_lean_output_are_never_sent_back() -> None:
    # Were a string to reach Lean's output anyway (a file read by some other way), its
    # content stays out of every field: the pretty-printed statement and each message.
    statement, _, _ = read_request({"lean": "x = y"})
    layout = statement_layout(statement, ("Mathlib",), ())
    first = layout.blocks[0][0]
    leaked = 'fundera_statement : "leanprover/lean4:v4.37.0\\n" = "127.0.0.1 localhost"'
    messages = [
        message("info", layout.check_lines[0], 0, leaked),
        message("info", layout.check_lines[1], 0, leaked),
        message("warning", first, 30, 'unused "secret line"'),
    ]
    answer = read_statement({**RUN, "messages": messages}, layout, statement)
    text = json.dumps(answer)
    assert "lean4" not in text and "localhost" not in text and "secret line" not in text
    assert answer["proposition"] == '"…" = "…"'
    assert answer["warnings"][0]["message"] == 'unused "…"'


# --- A run with no verdict: what a real Lean printed (services/fundera, 2026-12-19). ---


def _eq_layout():
    statement = split_statement("theorem eq : 2 + 2 = 4")
    return statement, statement_layout(statement, ("Mathlib",), ())


def test_an_import_error_at_line_one_is_no_verdict_not_a_clean_statement() -> None:
    # Real: Lean's one message for an import it cannot load sits at line 1, outside the caller's text.
    statement, layout = _eq_layout()
    lost = message("error", 1, 0, "object file '/x/.lake/build/lib/lean/Mathlib/NoSuchModule.olean' of module Mathlib.NoSuchModule does not exist")
    answer = read_statement({**RUN, "exit_code": 1, "messages": [lost]}, layout, statement)
    assert (answer["elaborates"], answer["verdict"], answer["errors"]) == (False, "none", [])
    assert answer["problem"] == "Lean could not load its library (Mathlib)"


def test_an_abort_on_the_memory_limit_is_no_verdict_with_its_reason() -> None:
    # Real: lean --memory=300 ends with exit -6 and one stderr line, which has no position.
    statement, layout = _eq_layout()
    text = "libc++abi: terminating due to uncaught exception of type lean::memory_exception: excessive memory consumption detected at 'interpreter'"
    answer = read_statement({**RUN, "exit_code": -6, "messages": [message("info", None, None, text)]}, layout, statement)
    assert (answer["verdict"], answer["problem"]) == ("none", "Lean ran past its memory limit")


@pytest.mark.parametrize(
    ("exit_code", "messages", "problem"),
    [
        (0, [], "Lean ended without printing the statement"),
        (1, [], "Lean ended with exit 1 and said nothing"),
        (-9, [], "Lean stopped unexpectedly (signal 9)"),
        (1, [message("info", None, None, "INTERNAL PANIC: something")], "Lean stopped with an error outside the statement"),
    ],
)
def test_every_silent_run_says_why(exit_code: int, messages: list, problem: str) -> None:
    statement, layout = _eq_layout()
    answer = read_statement({**RUN, "exit_code": exit_code, "messages": messages}, layout, statement)
    assert (answer["elaborates"], answer["verdict"], answer["problem"]) == (False, "none", problem)


def test_the_verdict_names_each_outcome() -> None:
    statement, layout = _eq_layout()
    first = layout.blocks[0][0]
    checks = [message("info", layout.check_lines[0], 0, f"{STATEMENT_NAME} : 2 + 2 = 4"), message("info", layout.check_lines[1], 0, f"{STATEMENT_NAME} : 2 + 2 = 4")]
    good = read_statement({**RUN, "exit_code": 0, "messages": checks}, layout, statement)
    bad = read_statement({**RUN, "exit_code": 1, "messages": [message("error", first, 14, "Unknown identifier")]}, layout, statement)
    late = read_statement({**RUN, "timed_out": True, "exit_code": None, "messages": []}, layout, statement)
    assert [(a["verdict"], a["problem"]) for a in (good, bad, late)] == [("elaborates", None), ("refused", None), ("timed-out", None)]


def _warm_output() -> str:
    statement = split_statement(WARM_STATEMENT)
    layout = statement_layout(statement, ("Mathlib",), ())
    return "\n".join([
        json_line("information", layout.check_lines[0], 0, f"{STATEMENT_NAME} : True"),
        json_line("information", layout.check_lines[1], 0, f"{STATEMENT_NAME} : True"),
    ])


def test_the_warm_up_checks_a_trivial_statement_with_a_longer_limit_and_health_shows_it(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(0, _warm_output(), "", False))
    lean = service(runner, work_root)
    assert lean.tools()["warm"] == "off"
    assert lean.warm() == "ready"
    run = [r for r in runner.runs if "source" in r][0]
    assert "theorem fundera_statement : True" in run["source"]
    assert run["timeout"] == 300.0
    assert lean.tools()["warm"] == "ready"


def test_a_warm_up_with_no_verdict_is_failed_and_never_raises(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(-6, "", "lean::memory_exception: excessive memory", False))
    assert service(runner, work_root).warm() == "failed"
    assert service(FakeRunner(), work_root).warm() == "failed"  # no lean at all


def test_a_check_that_timed_out_starts_a_warm_up_in_the_background(work_root: Path) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(None, "", "", True))
    lean = service(runner, work_root)
    started = []
    lean.warm_in_background = lambda: started.append(True)  # type: ignore[method-assign]
    answer = lean.check_statement({"lean": "theorem eq : 2 + 2 = 4"})
    assert (answer["verdict"], started) == ("timed-out", [True])


# The truth attempt: the statement as stated, and for a closed one its negation too.


@pytest.mark.parametrize(
    ("text", "closed"),
    [
        ("2 + 2 = 5", True),
        ("theorem t : 2 + 2 = 4", True),
        ("∀ x : ℝ, x ^ 2 ≥ 0", True),
        ("theorem t (x : ℝ) : x ^ 2 ≥ 0", False),
        ("example {n : ℕ} : n = n", False),
    ],
)
def test_only_a_statement_without_binders_is_closed(text: str, closed: bool) -> None:
    assert is_closed(split_statement(text)) is closed


def test_the_negation_wraps_the_whole_proposition() -> None:
    assert negated(split_statement("theorem t : 2 + 2 = 5")).rest == " : ¬ ( 2 + 2 = 5)"
    assert negated(split_statement("2 + 2 = 5")).rest == " : ¬ ( 2 + 2 = 5)"
    with pytest.raises(ValueError):
        negated(split_statement("theorem t (x : ℝ) : x = x"))


def truth_case(text: str, tactics: tuple[str, ...], negate: bool):
    statement = split_statement(text)
    layout = try_layout(statement, ("Mathlib",), (), tactics, negate=negate)
    checks = [
        message("info", layout.check_lines[0], 0, f"{STATEMENT_NAME} : 2 + 2 = 5"),
        message("info", layout.check_lines[1], 0, f"{STATEMENT_NAME} : 2 + 2 = 5"),
    ]
    return statement, layout, checks


def named_axioms(layout, line_index: int, name: str, names: str | None) -> dict:
    text = f"'{name}' " + (f"depends on axioms: [{names}]" if names is not None else "does not depend on any axioms")
    return message("info", layout.axiom_lines[line_index], 0, text)


def test_the_negation_copies_have_no_intros_and_their_own_cap() -> None:
    _, layout, _ = truth_case("2 + 2 = 5", ("decide",), True)
    assert layout.source.count(f"set_option maxHeartbeats {TRY_HEARTBEATS} in") == 2
    assert "theorem fundera_neg_0 : ¬ ( 2 + 2 = 5)\n:= by\n  decide\n#print axioms fundera_neg_0" in layout.source
    _, plain, _ = truth_case("theorem t (x : ℝ) : x ^ 2 ≥ 0", ("decide",), False)
    assert "fundera_neg_" not in plain.source


def test_a_closed_negation_is_refuted_and_names_its_tactic() -> None:
    tactics = ("norm_num", "decide")
    statement, layout, checks = truth_case("2 + 2 = 5", tactics, True)
    messages = checks + [
        message("error", layout.blocks[1][0] + 2, 2, "norm_num failed"),
        message("error", layout.blocks[2][0] + 2, 2, "decide failed"),
        named_axioms(layout, 0, "fundera_try_0", "propext"),
        named_axioms(layout, 1, "fundera_try_1", None),
        named_axioms(layout, 2, "fundera_neg_0", "propext, Classical.choice, Quot.sound"),
        named_axioms(layout, 3, "fundera_neg_1", None),
    ]
    truth = read_truth({**RUN, "messages": messages}, layout, statement, tactics, negate=True)
    assert (truth["verdict"], truth["by"], truth["reason"]) == ("refuted", "norm_num", None)
    assert [o["closed"] for o in truth["tactics"]] == [False, False]
    assert [o["closed"] for o in truth["negation"]] == [True, True]


def test_a_proof_is_proved_and_a_sorry_in_the_negation_counts_for_nothing() -> None:
    tactics = ("ring",)
    statement, layout, checks = truth_case("2 + 2 = 4", tactics, True)
    messages = checks + [
        named_axioms(layout, 0, "fundera_try_0", "propext"),
        named_axioms(layout, 1, "fundera_neg_0", "sorryAx"),
    ]
    truth = read_truth({**RUN, "messages": messages}, layout, statement, tactics, negate=True)
    assert (truth["verdict"], truth["by"]) == ("proved", "ring")


@pytest.mark.parametrize(
    ("closes", "timed_out", "reason"),
    [
        ((False, False), False, "no tactic of the fixed list closed it or its negation"),
        ((True, True), False, "both"),
        ((False, False), True, "time limit"),
    ],
)
def test_unknown_says_why_and_claims_nothing(closes: tuple[bool, bool], timed_out: bool, reason: str) -> None:
    tactics = ("simp",)
    statement, layout, checks = truth_case("2 + 2 = 5", tactics, True)
    messages = list(checks)
    for index, (name, ok) in enumerate(zip(("fundera_try_0", "fundera_neg_0"), closes)):
        if not ok:
            messages.append(message("error", layout.blocks[index + 1][0] + 1, 2, "simp made no progress"))
        messages.append(named_axioms(layout, index, name, "propext"))
    truth = read_truth({**RUN, "timed_out": timed_out, "messages": messages}, layout, statement, tactics, negate=True)
    assert truth["verdict"] == "unknown"
    assert truth["by"] is None
    assert reason in truth["reason"]


def test_a_statement_with_free_variables_is_tried_only_as_stated() -> None:
    tactics = ("positivity",)
    statement = split_statement("theorem t (x : ℝ) : x ^ 2 > 0")
    layout = try_layout(statement, ("Mathlib",), (), tactics)
    checks = [message("info", line, 0, f"{STATEMENT_NAME} (x : ℝ) : x ^ 2 > 0") for line in layout.check_lines]
    messages = checks + [message("error", layout.blocks[1][0] + 2, 2, "failed to prove positivity"), named_axioms(layout, 0, "fundera_try_0", None)]
    truth = read_truth({**RUN, "messages": messages}, layout, statement, tactics, negate=False)
    assert (truth["verdict"], truth["negation_tried"], truth["negation"]) == ("unknown", False, [])
    assert truth["reason"] == "no tactic of the fixed list closed it"


def test_check_statement_with_truth_runs_a_second_lean_only_after_it_elaborates(work_root: Path) -> None:
    statement = split_statement("1 + 1 = 2")
    layout = statement_layout(statement, ("Mathlib",), ())
    out = "\n".join(json_line("information", line, 0, f"{STATEMENT_NAME} : 1 + 1 = 2") for line in layout.check_lines)
    runner = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(0, out, "", False))
    answer = service(runner, work_root).check_statement({"lean": "1 + 1 = 2", "truth": True})
    runs = [run for run in runner.runs if "source" in run]
    assert len(runs) == 2
    assert "fundera_neg_0" in runs[1]["source"]
    # The fake answers the second file with the first file's lines: nothing closes, so nothing is claimed.
    assert answer["truth"]["verdict"] == "unknown"
    refused = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(1, json_line("error", layout.blocks[0][0], 8, "type mismatch"), "", False))
    answer = service(refused, work_root).check_statement({"lean": "1 + 1 = 2", "truth": True})
    assert answer["truth"] is None
    assert len([run for run in refused.runs if "source" in run]) == 1
    plain = FakeRunner(programs={"lean": "/bin/lean"}, lean_result=RunResult(0, out, "", False))
    assert "truth" not in service(plain, work_root).check_statement({"lean": "1 + 1 = 2"})
