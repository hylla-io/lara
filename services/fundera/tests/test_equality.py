import sympy

from fundera.equality import check_equal, numeric_compare, random_points
from fundera.parsing import parse_expression as p


def test_verdicts_case_table() -> None:
    cases = [
        ("expanded square", "(x+1)**2", "x**2+2*x+1", "equal", "symbolic"),
        ("trig identity", "sin(x)**2", "1 - cos(x)**2", "equal", "symbolic"),
        ("constant gap", "x + 1", "x", "not-equal", "symbolic"),
        ("sqrt of square", "sqrt(x**2)", "x", "not-equal", "numeric"),
        ("different functions", "sin(x)", "cos(x)", "not-equal", "numeric"),
    ]
    for name, a, b, verdict, method in cases:
        result = check_equal(p(a), p(b), seed=1)
        assert (result["verdict"], result["method"]) == (verdict, method), name


def test_counterexample_point_really_separates() -> None:
    a, b = p("sqrt(x**2)"), p("x")
    result = check_equal(a, b, seed=7)
    point = {sympy.Symbol(k): sympy.Float(v) for k, v in result["counterexample"]["point"].items()}
    assert abs(sympy.N(a.subs(point) - b.subs(point))) > 1e-6


def test_seed_makes_points_repeatable() -> None:
    x = sympy.Symbol("x")
    assert random_points([x], 42, 5) == random_points([x], 42, 5)
    assert random_points([x], 42, 5) != random_points([x], 43, 5)


def test_numeric_agreement_is_marked_as_evidence() -> None:
    # Equal at every point, compared without simplify.
    result = numeric_compare(p("sin(2*x)"), p("2*sin(x)*cos(x)"), seed=0, samples=5)
    assert result["verdict"] == "equal"
    assert "not a proof" in result["reason"]


def test_unknown_when_nothing_evaluates() -> None:
    result = numeric_compare(p("f(x)"), p("g(x)"), seed=0, samples=3)
    assert result["verdict"] == "unknown"
