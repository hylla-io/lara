import pytest

from fundera.errors import ComputeError, InputError
from fundera.ops import run_operation


def test_operations_case_table() -> None:
    cases = [
        ("simplify", {"expr": "sin(x)^2 + cos(x)^2"}, "1"),
        ("simplify latex", {"expr": r"\frac{x^2-1}{x-1}", "syntax": "latex"}, "x + 1"),
        ("expand", {"expr": "(x+1)**2"}, "x**2 + 2*x + 1"),
        ("factor", {"expr": "x**2 - 1"}, "(x - 1)*(x + 1)"),
        ("diff", {"expr": "x**3*y", "var": "x", "order": 2}, "6*x*y"),
        ("diff one symbol", {"expr": "sin(t)"}, "cos(t)"),
        ("integrate", {"expr": "x**2"}, "x**3/3"),
        ("integrate definite", {"expr": "x**2", "lower": 0, "upper": "1"}, "1/3"),
        ("solve", {"expr": "x**2 = 4"}, "{-2, 2}"),
        ("limit", {"expr": "sin(x)/x", "point": 0}, "1"),
        ("limit at infinity", {"expr": "1/x", "point": "oo"}, "0"),
        ("series", {"expr": "exp(x)", "order": 3}, "1 + x + x**2/2 + O(x**3)"),
        ("evaluate", {"expr": "sqrt(x)", "subs": {"x": "4"}, "precision": 5}, "2.0000"),
    ]
    for name, payload, expected in cases:
        operation = name.split(" ")[0]
        assert run_operation(operation, payload)["result"]["sympy"] == expected, name


def test_solve_lists_solutions_and_honours_domain() -> None:
    complex_result = run_operation("solve", {"expr": "x**2 + 1"})
    assert [s["sympy"] for s in complex_result["solutions"]] == ["-I", "I"]
    real_result = run_operation("solve", {"expr": "x**2 + 1", "domain": "real"})
    assert real_result["result"]["sympy"] == "EmptySet"


def test_evaluate_precision() -> None:
    result = run_operation("evaluate", {"expr": "pi", "precision": 30})
    assert result["value"] == "3.14159265358979323846264338328"


def test_input_errors() -> None:
    cases = [
        ("missing expr", "simplify", {}),
        ("bad syntax name", "simplify", {"expr": "x", "syntax": "tex"}),
        ("var needed", "diff", {"expr": "x*y"}),
        ("order too big", "diff", {"expr": "x", "order": 51}),
        ("order is bool", "diff", {"expr": "x", "order": True}),
        ("one bound", "integrate", {"expr": "x", "lower": 0}),
        ("bad dir", "limit", {"expr": "x", "dir": "up"}),
        ("bad domain", "solve", {"expr": "x", "domain": "integers"}),
        ("free symbols", "evaluate", {"expr": "x + y", "subs": {"x": "1"}}),
        ("precision too big", "evaluate", {"expr": "pi", "precision": 5000}),
        ("subs not object", "evaluate", {"expr": "x", "subs": ["x"]}),
        ("one step", "check-steps", {"steps": ["x"]}),
        ("plot start", "plot-data", {"expr": "x", "start": "a", "end": 1}),
        ("unknown", "nonsense", {"expr": "x"}),
    ]
    for name, operation, payload in cases:
        with pytest.raises(InputError):
            run_operation(operation, payload)
        assert name


def test_sympy_failure_becomes_compute_error() -> None:
    cases = [
        ("limit at complex infinity", "limit", {"expr": "x", "point": "zoo"}),
        ("pole error", "series", {"expr": "gamma(x)", "point": "oo"}),
    ]
    for name, operation, payload in cases:
        with pytest.raises(ComputeError):
            run_operation(operation, payload)
        assert name


def test_undefined_function_does_not_evaluate() -> None:
    with pytest.raises(InputError):
        run_operation("evaluate", {"expr": "f(1)"})
