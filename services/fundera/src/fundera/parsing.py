"""Restricted parsing of math text.

User text is never run as Python. SymPy syntax is first checked token by token:
no strings, no attribute access, no keywords, no names that start with "_",
and only arithmetic operators. Every name that is not on the allow-list becomes
a plain Symbol (or an undefined Function when it is called), so no Python
builtin or module object is reachable. LaTeX goes through SymPy's Lark grammar,
which builds expressions without eval.
"""

from __future__ import annotations

import io
import keyword
import re
import tokenize
from typing import Literal

import sympy
from sympy.core.relational import Equality
from sympy.parsing.sympy_parser import (
    auto_number,
    auto_symbol,
    convert_xor,
    factorial_notation,
    parse_expr,
)

from .errors import InputError

Syntax = Literal["sympy", "latex"]
MAX_EXPR_LENGTH = 2000

ALLOWED_FUNCTIONS: dict[str, object] = {
    name: getattr(sympy, name)
    for name in (
        "sin cos tan cot sec csc asin acos atan acot atan2 sinh cosh tanh coth "
        "asinh acosh atanh exp log sqrt cbrt root Abs sign floor ceiling "
        "factorial binomial gamma beta erf erfc re im arg conjugate Min Max "
        "Heaviside DiracDelta besselj bessely zeta polygamma loggamma Mod "
        "Integral Derivative Sum Product Eq Rational"
    ).split()
}
ALLOWED_FUNCTIONS.update({"ln": sympy.log, "abs": sympy.Abs, "min": sympy.Min, "max": sympy.Max})

ALLOWED_CONSTANTS: dict[str, object] = {
    "pi": sympy.pi,
    "E": sympy.E,
    "I": sympy.I,
    "oo": sympy.oo,
    "zoo": sympy.zoo,
    "nan": sympy.nan,
    "GoldenRatio": sympy.GoldenRatio,
    "EulerGamma": sympy.EulerGamma,
}

# Names the transformations themselves emit; users cannot spell them as names.
_PARSER_NAMES: dict[str, object] = {
    "Integer": sympy.Integer,
    "Float": sympy.Float,
    "Rational": sympy.Rational,
    "Symbol": sympy.Symbol,
    "Function": sympy.Function,
    "factorial": sympy.factorial,
    "factorial2": sympy.factorial2,
}
_RESERVED = set(_PARSER_NAMES) - set(ALLOWED_FUNCTIONS) - {"factorial"}

_ALLOWED_OPS = {"+", "-", "*", "/", "**", "^", "(", ")", ",", "!"}
_TRANSFORMATIONS = (auto_symbol, auto_number, factorial_notation, convert_xor)
_IDENTIFIER = re.compile(r"[A-Za-z][A-Za-z0-9_]*\Z")


def check_length(text: str, limit: int = MAX_EXPR_LENGTH) -> None:
    if len(text) > limit:
        raise InputError(f"expression is {len(text)} characters; the limit is {limit}")


def _check_tokens(text: str) -> None:
    try:
        tokens = list(tokenize.generate_tokens(io.StringIO(text).readline))
    except (tokenize.TokenError, SyntaxError, IndentationError) as err:
        raise InputError(f"cannot read expression: {err}") from None
    for tok in tokens:
        kind, value = tok.type, tok.string
        if kind in (tokenize.NEWLINE, tokenize.NL, tokenize.ENDMARKER, tokenize.INDENT, tokenize.DEDENT):
            continue
        if kind == tokenize.NUMBER:
            if re.search(r"[jJ]", value):
                raise InputError("use I for the imaginary unit, not j")
            continue
        if kind == tokenize.NAME:
            if keyword.iskeyword(value) or keyword.issoftkeyword(value) or value in ("True", "False", "None"):
                raise InputError(f"name not allowed: {value}")
            if value.startswith("_") or value in _RESERVED or not _IDENTIFIER.match(value):
                raise InputError(f"name not allowed: {value}")
            continue
        if kind == tokenize.OP and value in _ALLOWED_OPS:
            continue
        raise InputError(f"token not allowed: {value!r}")


def _namespace() -> dict[str, object]:
    names: dict[str, object] = {"__builtins__": {}}
    names.update(_PARSER_NAMES)
    names.update(ALLOWED_FUNCTIONS)
    names.update(ALLOWED_CONSTANTS)
    return names


def _parse_sympy(text: str) -> sympy.Basic:
    _check_tokens(text)
    try:
        result = parse_expr(text, local_dict={}, global_dict=_namespace(), transformations=_TRANSFORMATIONS)
    except InputError:
        raise
    except (SyntaxError, TypeError, ValueError, AttributeError, RecursionError, MemoryError) as err:
        raise InputError(f"cannot parse expression: {type(err).__name__}: {err}") from None
    if not isinstance(result, sympy.Basic):
        raise InputError("expression did not parse to a math object")
    return result


def _parse_latex(text: str) -> sympy.Basic:
    from sympy.parsing.latex import parse_latex

    try:
        result = parse_latex(text, backend="lark")
    except Exception as err:  # the Lark grammar raises many error types
        raise InputError(f"cannot parse LaTeX: {type(err).__name__}: {err}") from None
    if not isinstance(result, sympy.Basic):
        raise InputError("LaTeX is ambiguous; add braces or parentheses")
    return result


def parse(text: str, syntax: Syntax = "sympy") -> sympy.Basic:
    """Parses an expression or a single equation ("lhs = rhs")."""
    if not isinstance(text, str) or not text.strip():
        raise InputError("expression must be a non-empty string")
    check_length(text)
    if syntax == "latex":
        return _parse_latex(text)
    if syntax != "sympy":
        raise InputError('syntax must be "sympy" or "latex"')
    sides = re.split(r"(?<![<>=!])=(?!=)", text)
    if len(sides) == 1:
        return _parse_sympy(text)
    if len(sides) == 2:
        return Equality(_parse_sympy(sides[0]), _parse_sympy(sides[1]), evaluate=False)
    raise InputError("an equation has exactly one '='")


def parse_expression(text: str, syntax: Syntax = "sympy") -> sympy.Expr:
    result = parse(text, syntax)
    if not isinstance(result, sympy.Expr):
        raise InputError("expected an expression, not an equation")
    return result


def parse_symbol(name: object) -> sympy.Symbol:
    if not isinstance(name, str) or not _IDENTIFIER.match(name) or keyword.iskeyword(name):
        raise InputError("variable must be a plain name such as x")
    return sympy.Symbol(name)


def render(expr: sympy.Basic) -> dict[str, str]:
    return {"sympy": sympy.sstr(expr), "latex": sympy.latex(expr)}
