"""The seat belt on /lean/check and /lean/goal: code that runs at elaboration is refused.

Found by review: "attribute [command_elab …] f" passed the filter. The filter now reads
the text through lean_lex, the same tokeniser as the statement routes' allow-list.
"""

from pathlib import Path

import pytest
from conftest import FakeRunner

from fundera.errors import InputError
from fundera.lean import LeanConfig, LeanService
from fundera.lean_filter import code_words
from fundera.lean_lex import ELABORATION_PREFIXES, ELABORATION_WORDS, blank_comments
from fundera.lean_term import refusals

# (source, a piece of the reason the filter names)
ATTACKS = [
    # The reviewer's finding and its spellings.
    ("attribute [command_elab Lean.Parser.Command.check] myElab", "command_elab"),
    ("attribute [local command_elab foo] f", "command_elab"),
    ("attribute [term_elab foo] f", "term_elab"),
    ("attribute [macro foo] f", "macro"),
    ("attribute [tactic foo] f", "tactic"),
    ("attribute [builtin_command_elab foo] f", "builtin_command_elab"),
    ("attribute [init] f", "init"),
    ("attribute [simproc] p", "simproc"),
    ("attribute [delab app.f] d", "delab"),
    ("attribute [command_parser] p", "command_parser"),
    ("attribute/- hidden -/[command_elab foo] f", "command_elab"),
    ("attribute -- a line comment\n  [command_elab foo] f", "command_elab"),
    ("attribute [simp, /- ] -/ command_elab foo] f", "command_elab"),
    ("attribute [«command_elab» foo] f", "command_elab"),
    ("«attribute» [command_elab foo] f", "command_elab"),
    ("attribute [command\u200b_elab foo] f", "U+200B"),
    ("attribute [\uff43\uff4f\uff4d\uff4d\uff41\uff4e\uff44_elab foo] f", "command_elab"),
    ("attribute [c\u043emmand_elab foo] f", "U+043E"),
    ("local attribute [command_elab foo] f", "command_elab"),
    ("@[term_elab foo] def f := 1", "term_elab"),
    ("@[scoped tactic foo] def t := 1", "tactic"),
    ("@[norm_num _ + _] def e := 1", "norm_num"),
    ("@[aesop safe tactic] def t := 1", "tactic"),
    ("@[implemented_by g] def f := 1", "implemented_by"),
    ('@[extern "c_f"] opaque f : Nat', "extern"),
    # Commands that define or run elaboration-time code.
    ('elab "x" : term => pure q', "elab"),
    ("elab_rules : term | _ => pure q", "elab_rules"),
    ('macro "m" : term => `(1)', "macro"),
    ("macro_rules | `(m) => `(2)", "macro_rules"),
    ('syntax (name := s) "s" : term', "syntax"),
    ("declare_syntax_cat thing", "declare_syntax_cat"),
    ("simproc reduceFoo (foo _) := fun _ => pure .continue", "simproc"),
    ("run_cmd pure ()", "run_cmd"),
    ("run_elab pure ()", "run_elab"),
    ("run_meta pure ()", "run_meta"),
    ("example : True := by run_tac pure ()", "run_tac"),
    ("#eval 1", "#eval"),
    ("#eval! 1", "#eval!"),
    ("#exit", "#exit"),
    ("#guard 1 = 1", "#guard"),
    ("initialize counter : Nat ← pure 1", "initialize"),
    ("builtin_initialize pure ()", "builtin_initialize"),
    ("unsafe def u : Nat := 1", "unsafe"),
    ('example : include_str "/etc/hosts" = "" := rfl', "include_str"),
    ("def b := include_bytes x", "include_bytes"),
    ("def t : Nat := by_elab pure q", "by_elab"),
    ("def t : Nat := eval% 1 + 1", "eval%"),
    ("theorem t : 2 ^ 10 = 1024 := by native_decide", "native_decide"),
    ("theorem t : 2 ^ 10 = 1024 := by decide +native", "native"),
    ("open IO in def x := 1", "IO"),
    # Look-alikes and invisible characters.
    ("#ev\u200bal 1", "U+200B"),
    ("#\uff45val 1", "#eval"),
    ("\u202e#eval 1", "U+202E"),
    ("«run_cmd» x", "run_cmd"),
    # Text the lexer must read as Lean does: a raw string or a character literal that holds
    # a quote must not open a "comment" that hides the attribute from the comment-free view.
    ('def s := r#"a"--"# attribute/- -/[command_elab foo] f', "command_elab"),
    ("def c := '\"' def s := \"--\" attribute/- -/[command_elab foo] f", "command_elab"),
]

HONEST = [
    "theorem add_zero' (n : ℕ) : n + 0 = n := by simp",
    "import Mathlib.Tactic\n\ntheorem sq (a b : ℤ) : (a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2 := by ring",
    "example (x y : ℕ) (h : x < y) : x + 1 ≤ y := by omega",
    "theorem sum_id (n : ℕ) : 2 * (Finset.range (n + 1)).sum id = n * (n + 1) := by\n"
    "  induction n with\n  | zero => simp\n  | succ n ih =>\n    rw [Finset.sum_range_succ, mul_add, ih]\n    ring",
    "example (a b c : ℝ) (h₁ : a ≤ b) (h₂ : b ≤ c) : a ≤ c := calc\n  a ≤ b := h₁\n  _ ≤ c := h₂",
    "open Real in\ntheorem pi_pos' : 0 < π := by positivity",
    "open Finset in\nexample (n : ℕ) : ∑ i ∈ range n, (0 : ℕ) = 0 := by simp",
    "notation:50 a \" ≺ \" b => a < b\nexample : (1 : ℕ) ≺ 2 := by decide",
    "local attribute [simp] lemma_name",
    "attribute [local simp] mul_comm\nattribute [simp, norm_cast] foo",
    "@[simp] theorem f_zero : f 0 = 0 := rfl\n@[elab_as_elim, macro_inline] def g := 1",
    "theorem t (s : Set ℝ) (hs : IsOpen s) : IsClosed sᶜ := by\n  exact isClosed_compl_iff.mpr ‹IsOpen s›",
    "theorem smul' (a : ℝ) (v : ℝ × ℝ) : a • v = a • v := rfl",
    "set_option maxHeartbeats 400000 in\ntheorem big : True := by\n  · trivial",
    "#check Nat.add_comm\n#print axioms Nat.add_comm",
    "example (p : Polynomial ℚ) : Polynomial.eval 0 p = p.coeff 0 := by simp [Polynomial.coeff_zero_eq_eval_zero]",
    "example : 'a' = 'a' := rfl\nexample : \"ab\".length = 2 := by decide",
    "/-- A doc comment with Erdős and a non-ASCII name. -/\ntheorem tendsto' : Filter.Tendsto (fun x : ℝ => x) (𝓝 0) (𝓝 0) := by\n  exact Filter.tendsto_id",
]


@pytest.mark.parametrize(("source", "named"), ATTACKS)
def test_attacks_are_refused(source: str, named: str) -> None:
    found = code_words(source)
    assert any(named in word for word in found), found


def test_the_case_table_is_large_enough() -> None:
    assert len(ATTACKS) >= 25 and len(HONEST) >= 10


@pytest.mark.parametrize("source", HONEST)
def test_honest_proofs_pass(source: str) -> None:
    assert code_words(source) == []


@pytest.mark.parametrize("word", sorted(ELABORATION_WORDS))
def test_both_filters_refuse_every_elaboration_word(word: str) -> None:
    # One list, read by one tokeniser, for the old routes and the statement routes.
    assert word in code_words(f"def x := {word} y")
    assert any(repr(word) in reason for reason in refusals(f"{word} y = z"))


@pytest.mark.parametrize("prefix", ELABORATION_PREFIXES)
def test_both_filters_refuse_every_elaboration_prefix(prefix: str) -> None:
    assert code_words(f"def x := {prefix}Thing") != []
    assert refusals(f"{prefix}Thing y = z") != []


def test_raw_strings_and_character_literals_open_no_comment() -> None:
    assert blank_comments('r#"a"--"# x', strict=False) == 'r#"a"--"# x'
    assert blank_comments("'\"' \"--\" x", strict=False) == "'\"' \"--\" x"
    assert blank_comments("x' -- c") == "x'     "
    assert blank_comments("/- open", strict=False) == "       "


@pytest.mark.parametrize("route", ["check", "goal"])
def test_old_routes_refuse_the_attribute_without_allow_eval(work_root: Path, route: str) -> None:
    runner = FakeRunner(programs={"lean": "/bin/lean"})
    lean = LeanService(runner=runner, config=LeanConfig(work_root=work_root, unsandboxed=True, allow_eval=False))
    source = "attribute [command_elab Lean.Parser.Command.check] myElab\ntheorem t : True := sorry"
    with pytest.raises(InputError, match="command_elab"):
        getattr(lean, route)(source, allow_eval=True)
    assert runner.runs == []
