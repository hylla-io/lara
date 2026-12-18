import pytest
import sympy

from fundera.errors import InputError
from fundera.parsing import parse, parse_expression, parse_symbol, render

x, y = sympy.symbols("x y")


def test_parses_allowed_text() -> None:
    cases = [
        ("sympy power with caret", "x^2", "sympy", x**2),
        ("sympy function", "sin(x) + ln(y)", "sympy", sympy.sin(x) + sympy.log(y)),
        ("constants", "pi + E + I", "sympy", sympy.pi + sympy.E + sympy.I),
        ("factorial", "3!", "sympy", sympy.Integer(6)),
        ("unknown name is a symbol", "chr", "sympy", sympy.Symbol("chr")),
        ("unknown call is an undefined function", "f(x)", "sympy", sympy.Function("f")(x)),
        ("latex fraction", r"\frac{1}{x}", "latex", 1 / x),
        ("latex sqrt", r"\sqrt{x}", "latex", sympy.sqrt(x)),
    ]
    for name, text, syntax, expected in cases:
        assert parse(text, syntax) == expected, name


def test_equation_splits_on_one_equals_sign() -> None:
    result = parse("x**2 = 4")
    assert isinstance(result, sympy.Equality)
    assert (result.lhs, result.rhs) == (x**2, 4)


def test_rejects_hostile_or_bad_text() -> None:
    cases = [
        ("attribute access", "x.__class__"),
        ("dunder name", "__import__"),
        ("string", "'os'"),
        ("keyword", "lambda: 1"),
        ("parser internal name", "Symbol(x)"),
        ("Integer constructor", "Integer(3)"),
        ("subscript", "x[0]"),
        ("set literal", "{1}"),
        ("comparison", "x <= 2"),
        ("walrus", "(y := 2)"),
        ("two equals signs", "x = 2 = 3"),
        ("semicolon", "x; y"),
        ("python complex literal", "2j"),
        ("empty", "  "),
        ("too long", "x+" * 1500 + "x"),
        ("unbalanced", "(x"),
    ]
    for name, text in cases:
        with pytest.raises(InputError):
            parse(text)
        assert name


def test_rejects_unknown_syntax_and_non_strings() -> None:
    with pytest.raises(InputError):
        parse("x", "mathml")  # type: ignore[arg-type]
    with pytest.raises(InputError):
        parse(3)  # type: ignore[arg-type]


def test_expression_rejects_equation() -> None:
    with pytest.raises(InputError):
        parse_expression("x = 1")


def test_parse_symbol() -> None:
    assert parse_symbol("t") == sympy.Symbol("t")
    for bad in ("", "1x", "x y", "_x", "for", 5):
        with pytest.raises(InputError):
            parse_symbol(bad)


def test_render_gives_sympy_and_latex() -> None:
    assert render(x**2 / 2) == {"sympy": "x**2/2", "latex": r"\frac{x^{2}}{2}"}
