"""The statement routes' allow-list: one term, nothing that runs, reads or escapes."""

import pytest

from fundera.errors import InputError
from fundera.lean_term import admit_term, blank_comments, refusals

PLAIN = [
    "x ^ 2 ≥ 0",
    "∀ x : ℝ, x ≤ x",
    " (x : ℝ) (h : 0 < x) : Real.sqrt (x ^ 2) = x",
    "IsOpen s → IsClosed sᶜ",
    "Polynomial.eval 2 p = 0",
    "a % b < b",
    "#[1, 2].size = 2",
    "x' + x₁ = y",
    "‖v‖ ≤ 1 ∧ ⟨a, b⟩ = p",
    "Filter.Tendsto f (𝓝 0) (𝓝 0)",
    "∃ ε > 0, ∀ δ, δ < ε → δ ∈ Set.Ioo 0 1",
    "(a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2 -- the identity",
    "/- nested /- comment -/ still -/ 1 + 1 = 2",
    "decide (2 < 3) = true",
    "theorems_are_fun = 1",
    "x ∈ insert 1 s",
]


@pytest.mark.parametrize("text", PLAIN)
def test_plain_terms_pass(text: str) -> None:
    assert refusals(text) == []


# The reviewer's attack and its spellings: comments between tokens, nested comments, «»
# names, Unicode look-alikes and invisible characters. Each is refused before Lean runs.
ATTACKS = [
    ('(include_str "/p/lean-project/lean-toolchain" : String) = include_str "/etc/hosts"', "include_str"),
    ("include_str/- a comment -/ x", "include_str"),
    ("include_str /- /- nested -/ -/ x", "include_str"),
    ("(include_bytes x).size = 0", "include_bytes"),
    ("«include_str» x = y", "include_str"),
    ("«IO».FS.readFile = f", "IO"),
    ("\u0456nclude_str x = y", "U+0456"),  # Cyrillic і
    ("\uff49nclude_str x = y", "U+FF49"),  # fullwidth i
    ("𝐈𝐎.FS.readFile = f", "'IO'"),  # mathematical bold letters fold to IO
    ("include\u200b_str x = y", "U+200B"),  # zero-width space
    ("x = \u202ey", "U+202E"),  # right-to-left override
    ('s!"{x}" = t', "string"),
    ('"text".length = 4', "string"),
    ("'a' = c", "character"),
    ("#eval 1", "#eval"),
    ("#print axioms foo", "#print"),
    ("#check Nat", "#check"),
    ("#exit", "#exit"),
    ("run_cmd x", "run_cmd"),
    ("run_elab x", "run_elab"),
    ("run_meta x", "run_meta"),
    ("initialize x", "initialize"),
    ("builtin_initialize x", "builtin_initialize"),
    ("macro x", "macro"),
    ("syntax x", "syntax"),
    ("elab x", "elab"),
    ("open Lean in x = y", "open"),
    ("import Mathlib", "import"),
    ("set_option maxHeartbeats 0 in x = y", "set_option"),
    ("set_option/- -/maxHeartbeats 0 in x = y", "set_option"),
    ("attribute [simp] f in x = y", "attribute"),
    ("unsafe x", "unsafe"),
    ("unsafeBaseIO x = y", "unsafeBaseIO"),
    ("@[implemented_by f] x", "attributes"),
    ('@[extern "c"] x', "attributes"),
    ("IO.FS.readFile p = q", "IO"),
    ("System.FilePath.mk p = q", "System"),
    ("FilePath.mk p = q", "FilePath"),
    ("by_elab x", "by_elab"),
    ("eval% (1 + 1) = 2", "%"),
    ("decl_name% = n", "%"),
    ("Lean.ofReduceBool a b h", "Lean"),
    ("`(1) = x", "quotations"),
    ("f $x = y", "antiquotations"),
    # The per-tactic cap dodge: the caller's own tactic block.
    ("(by set_option maxHeartbeats 0 in decide : 2 ^ 64 = 2 ^ 64) = rfl", "'by'"),
    ("(by decide : True) = trivial", "'by'"),
    ("(show True by trivial) = trivial", "'by'"),
    # Leaving the term: closing fundera's bracket, or a command after the statement.
    ("True)\n#eval 1\nexample : (True", "#eval"),
    ("True) (h : False", "closes nothing"),
    ("(True", "never closed"),
    ("/- never closed\n True", "never closed"),
    ("True\ntheorem t : False", "'theorem'"),
]


@pytest.mark.parametrize(("text", "named"), ATTACKS)
def test_attacks_are_refused_by_token(text: str, named: str) -> None:
    reasons = refusals(text)
    assert reasons, text
    assert any(named in reason for reason in reasons), reasons
    with pytest.raises(InputError, match="one Lean term"):
        admit_term(text)


def test_words_match_whole_tokens_not_parts_of_names() -> None:
    assert refusals("IsOpen s ∧ my_IO_thing = byte ∧ Polynomial.eval x p = include_strength") == []
    assert refusals("x = y -- by the way: #eval, include_str and IO in a comment") == []


def test_comments_become_spaces_in_place() -> None:
    text = 'a /- x\n /- y -/ -/ b -- c\nd'
    blanked = blank_comments(text)
    assert len(blanked) == len(text)
    assert blanked == "a" + " " * 5 + "\n" + " " * 12 + "b" + " " * 5 + "\nd"
    assert admit_term("x = y -- note") == "x = y        "
