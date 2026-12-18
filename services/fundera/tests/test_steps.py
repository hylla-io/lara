from fundera.parsing import parse
from fundera.steps import check_steps


def run(steps: list[str]) -> dict:
    return check_steps([parse(s) for s in steps], seed=0)


def test_linear_solution_all_follow() -> None:
    result = run(["2*x + 3 = 7", "2*x = 4", "x = 2"])
    assert result["all_follow"] is True
    assert result["first_failure"] is None
    assert [pair["verdict"] for pair in result["pairs"]] == ["equal", "equal"]


def test_lost_root_is_named() -> None:
    result = run(["x**2 = 4", "x = 2"])
    assert result["first_failure"] == 1
    pair = result["pairs"][0]
    assert pair["verdict"] == "not-equal"
    assert pair["counterexample"]["point"] == {"x": "-2"}


def test_first_failure_in_expression_chain() -> None:
    result = run(["(x+1)**2", "x**2 + 2*x + 1", "x**2 + 2*x", "x*(x+2)"])
    assert result["first_failure"] == 2
    assert [pair["verdict"] for pair in result["pairs"]] == ["equal", "not-equal", "equal"]


def test_two_variable_equations_by_factor() -> None:
    result = run(["2*x + 2*y = 6", "x + y = 3"])
    assert result["pairs"][0]["verdict"] == "equal"


def test_mixed_equation_and_expression_is_unknown() -> None:
    result = run(["x = 1", "x"])
    assert result["pairs"][0]["verdict"] == "unknown"
    assert result["first_failure"] == 1
