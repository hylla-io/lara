import pytest

from fundera.errors import InputError
from fundera.lean_skeleton import METHOD, lean_name, skeleton
from fundera.ops import run_operation


def lean_of(**payload: object) -> str | None:
    return skeleton(payload)["lean"]


@pytest.mark.parametrize(
    ("latex", "kind", "lean"),
    [
        (r"(a+b)^2 = a^2 + 2ab + b^2", "identity", "theorem identity (a b : ℝ) : (a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2"),
        # SymPy would read this as "True"; the rules keep what he wrote.
        (r"x + x = 2x", "identity", "theorem identity (x : ℝ) : x + x = 2 * x"),
        (r"a^2 + b^2 \geq 2ab", "inequality", "theorem inequality (a b : ℝ) : a ^ 2 + b ^ 2 ≥ 2 * a * b"),
        (r"\sin^2 x + \cos^{2}(x) = 1", "identity", "theorem identity (x : ℝ) : Real.sin x ^ 2 + Real.cos x ^ 2 = 1"),
        (r"0 < x \le 1", "claim", "theorem claim (x : ℝ) : 0 < x ∧ x ≤ 1"),
        (r"\left| x \right| \ge 0", "inequality", "theorem inequality (x : ℝ) : |x| ≥ 0"),
        (r"|a b| = |a| \cdot |b|", "identity", "theorem identity (a b : ℝ) : |a * b| = |a| * |b|"),
        (r"\sqrt{x^2} = |x|", "identity", "theorem identity (x : ℝ) : Real.sqrt (x ^ 2) = |x|"),
        (r"\frac{a}{b} \cdot \frac{b}{a} = 1", "identity", "theorem identity (a b : ℝ) : a / b * (b / a) = 1"),
        (r"a - (b - c) = a - b + c", "identity", "theorem identity (a b c : ℝ) : a - (b - c) = a - b + c"),
        (r"-x^2 \le 0", "inequality", "theorem inequality (x : ℝ) : -(x ^ 2) ≤ 0"),
        (r"x^{-1} = \frac{1}{x}", "identity", "theorem identity (x : ℝ) : x ^ (-1 : ℤ) = 1 / x"),
        (r"\exp(x) > 0", "inequality", "theorem inequality (x : ℝ) : Real.exp x > 0"),
        (r"\ln(\mathrm{e}) = 1", "identity", "theorem identity : Real.log (Real.exp 1) = 1"),
        (r"\pi > 3", "inequality", "theorem inequality : Real.pi > 3"),
        (r"x_1 + x_{2} \ne \alpha", "claim", "theorem claim (x₁ x₂ α : ℝ) : x₁ + x₂ ≠ α"),
        (r"x' \geq x", "claim", "theorem claim (x' x : ℝ) : x' ≥ x"),
        (r"\lambda > 0", "claim", "theorem claim («λ» : ℝ) : «λ» > 0"),
        # Numbers alone get a type, or Lean would read 1 / 2 as natural-number division.
        (r"1/2 + 1/2 = 1", "identity", "theorem identity : (1 / 2 + 1 / 2 : ℝ) = 1"),
        (r"0.5 \times 2 = 1", "identity", "theorem identity : (0.5 * 2 : ℝ) = 1"),
    ],
)
def test_latex_builds_by_rule(latex: str, kind: str, lean: str) -> None:
    answer = skeleton({"latex": latex, "kind": kind})
    assert answer["unsupported"] == []
    assert answer["lean"] == lean
    assert answer["method"] == METHOD == "by rule"


def test_variable_types_are_guessed_and_listed() -> None:
    answer = skeleton({"latex": r"x^n x^m = x^{n+m}", "kind": "identity"})
    assert answer["lean"] == "theorem identity (x : ℝ) (n m : ℕ) : (x ^ n * x ^ m : ℝ) = x ^ (n + m)"
    assert answer["variables"] == [
        {"name": "x", "lean": "x", "type": "ℝ", "guessed": True, "reason": "a real number, the default"},
        {"name": "n", "lean": "n", "type": "ℕ", "guessed": True, "reason": "appears only as an exponent"},
        {"name": "m", "lean": "m", "type": "ℕ", "guessed": True, "reason": "appears only as an exponent"},
    ]
    assert answer["assumptions"][0] == "x : ℝ (guessed: a real number, the default)"


def test_given_types_win_and_bring_their_notes() -> None:
    answer = skeleton({
        "latex": r"\frac{a - b}{c} = 1", "kind": "claim",
        "variables": [{"name": "a", "type": "Nat"}, {"name": "b", "type": "ℕ"}, {"name": "c", "type": "ℕ"}, {"name": "z", "type": "ℝ"}],
    })
    assert answer["lean"] == "theorem claim (a b c : ℕ) : (a - b) / c = 1"
    assert answer["assumptions"] == ["a : ℕ", "b : ℕ", "c : ℕ"]
    notes = " | ".join(answer["notes"])
    assert "stops at 0" in notes and "rounds down" in notes and "(h : c ≠ 0)" in notes
    assert "left out: z" in notes


def test_a_real_exponent_is_rpow_and_says_so() -> None:
    answer = skeleton({"latex": r"x^{y} > 0", "kind": "claim", "variables": [{"name": "y", "type": "ℝ"}]})
    assert answer["lean"] == "theorem claim (x y : ℝ) : x ^ (y : ℝ) > 0"
    assert any("Real.rpow" in note for note in answer["notes"])


def test_e_alone_is_a_variable_with_a_note() -> None:
    answer = skeleton({"latex": r"e^{2} > 0", "kind": "claim"})
    assert answer["lean"] == "theorem claim (e : ℝ) : e ^ 2 > 0"
    assert any("Euler" in note for note in answer["notes"])


def test_equation_is_a_prop_valued_definition() -> None:
    answer = skeleton({"latex": "x^2 = 4", "kind": "equation", "name": "my_eq"})
    assert answer["lean"] == "def my_eq (x : ℝ) : Prop :=\n  x ^ 2 = 4"
    assert answer["declaration"] == "def"
    assert answer["proposition"] == "x ^ 2 = 4"


@pytest.mark.parametrize(
    ("payload", "lean"),
    [
        ({"latex": "f(x) = a x^2 + 1"}, "noncomputable def f (a x : ℝ) : ℝ :=\n  a * x ^ 2 + 1"),
        ({"latex": r"g\left(s, t\right) = s t"}, "noncomputable def g (s t : ℝ) : ℝ :=\n  s * t"),
        ({"latex": "y = m x + b"}, "noncomputable def y (m x b : ℝ) : ℝ :=\n  m * x + b"),
        ({"sympy": "f(x) = x**2 + c"}, "noncomputable def f (c x : ℝ) : ℝ :=\n  x ^ 2 + c"),
    ],
)
def test_definitions(payload: dict, lean: str) -> None:
    assert lean_of(kind="definition", **payload) == lean


@pytest.mark.parametrize(
    ("payload", "construct"),
    [
        ({"latex": r"\int x \, dx = 1", "kind": "claim"}, r"\int"),
        ({"latex": r"\sum_{i=1}^{n} i = 1", "kind": "claim"}, r"\sum"),
        ({"latex": r"\log(x) = 1", "kind": "claim"}, r"\log"),
        ({"latex": r"\sin 2x = 1", "kind": "claim"}, r"\sin"),
        ({"latex": r"\sqrt[3]{x} = 1", "kind": "claim"}, r"\sqrt[3]"),
        ({"latex": r"x^23 = 1", "kind": "claim"}, "23"),
        ({"latex": r"x! = 1", "kind": "claim"}, "!"),
        ({"latex": r"\bar{x} = 1", "kind": "claim"}, r"\bar"),
        ({"latex": r"f(f) = 1", "kind": "definition"}, "f"),
        ({"latex": r"x + y z = \mathrm{abc}", "kind": "claim"}, r"\mathrm{abc}"),
        ({"latex": r"z = \sin(x)", "kind": "claim", "variables": [{"name": "z", "type": "ℂ"}]}, "ℂ"),
        ({"sympy": "Integral(x, x) = 1", "kind": "claim"}, "Integral"),
        ({"sympy": "x = I", "kind": "claim"}, "ImaginaryUnit"),
        ({"sympy": "x = 0.5", "kind": "claim"}, "0.500000000000000"),
    ],
)
def test_unknown_constructs_are_reported_never_guessed(payload: dict, construct: str) -> None:
    answer = skeleton(payload)
    assert answer["lean"] is None
    assert [u["construct"] for u in answer["unsupported"]] == [construct]


def test_deep_nesting_is_reported() -> None:
    answer = skeleton({"latex": "(" * 70 + "x" + ")" * 70 + " = 1", "kind": "claim"})
    assert answer["unsupported"][0]["construct"] == "nesting"


@pytest.mark.parametrize(
    ("payload", "words"),
    [
        ({"latex": "x = 1", "kind": "lemma"}, "kind"),
        ({"latex": "x = 1", "sympy": "x = 1", "kind": "claim"}, "exactly one"),
        ({"kind": "claim"}, "exactly one"),
        ({"latex": " ", "kind": "claim"}, "non-empty"),
        ({"latex": "x" * 2001, "kind": "claim"}, "limit"),
        ({"latex": "x + 1", "kind": "claim"}, "relation"),
        ({"latex": "x < 1", "kind": "identity"}, "'=' only"),
        ({"latex": "x = 1 = y", "kind": "equation"}, "exactly one"),
        ({"latex": "x = 1", "kind": "inequality"}, "<, >"),
        ({"latex": "x = 1", "kind": "claim", "variables": [{"name": "x", "type": "Float"}]}, "type"),
        ({"latex": "x = 1", "kind": "claim", "variables": "x"}, "list"),
        ({"latex": "x = 1", "kind": "claim", "name": "fun"}, "name"),
        ({"latex": "x = 1 = 2", "kind": "definition"}, "exactly one"),
        ({"sympy": "x == 1", "kind": "claim"}, "'=='"),
        ({"sympy": "x.y = 1", "kind": "claim"}, "not allowed"),
    ],
)
def test_bad_input_is_refused(payload: dict, words: str) -> None:
    with pytest.raises(InputError, match=words):
        skeleton(payload)


@pytest.mark.parametrize(
    ("sympy_text", "kind", "lean"),
    [
        ("(a+b)**2 = a**2 + 2*a*b + b**2", "identity", "theorem identity (a b : ℝ) : (a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2"),
        ("x/y - 1/2 >= sqrt(x) - 3*x", "inequality", "theorem inequality (x y : ℝ) : x / y - 1 / 2 ≥ Real.sqrt x - 3 * x"),
        ("Abs(x*y) <= Abs(x)*Abs(y)", "inequality", "theorem inequality (x y : ℝ) : |x * y| ≤ |x| * |y|"),
        ("exp(log(x)) != pi", "claim", "theorem claim (x : ℝ) : Real.exp (Real.log x) ≠ Real.pi"),
        ("x**(-2) = 1/x**2", "identity", "theorem identity (x : ℝ) : 1 / x ^ 2 = 1 / x ^ 2"),
    ],
)
def test_sympy_text_builds_by_rule(sympy_text: str, kind: str, lean: str) -> None:
    assert lean_of(sympy=sympy_text, kind=kind) == lean


@pytest.mark.parametrize(
    ("name", "lean"),
    [("x", "x"), ("x_1", "x₁"), ("x_12", "x₁₂"), ("x_i", "x_i"), ("alpha", "α"), ("theta_0", "θ₀"), ("x'", "x'"), ("lambda", "«λ»"), ("fun", "«fun»")],
)
def test_lean_names(name: str, lean: str) -> None:
    assert lean_name(name) == lean


def test_skeleton_is_a_worker_operation() -> None:
    answer = run_operation("lean-skeleton", {"latex": "x = x", "kind": "identity"})
    assert answer["lean"] == "theorem identity (x : ℝ) : x = x"
