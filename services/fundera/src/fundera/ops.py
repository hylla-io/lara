"""The math operations. Each takes a JSON-like payload and returns a JSON-like dict.

These run inside a worker process (see engine.py) so a time limit can stop them.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

import sympy

from .equality import check_equal
from .errors import ComputeError, InputError
from .lean_skeleton import skeleton
from .parsing import Syntax, parse, parse_expression, parse_symbol, render
from .plot import plot_data
from .steps import check_steps

Payload = Mapping[str, Any]
MAX_PRECISION = 1000
MAX_ORDER = 50


def _syntax(p: Payload) -> Syntax:
    value = p.get("syntax", "sympy")
    if value not in ("sympy", "latex"):
        raise InputError('syntax must be "sympy" or "latex"')
    return value


def _expr(p: Payload, key: str = "expr") -> sympy.Expr:
    if key not in p:
        raise InputError(f"missing field: {key}")
    return parse_expression(p[key], _syntax(p))


def _int(p: Payload, key: str, default: int, low: int, high: int) -> int:
    value = p.get(key, default)
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise InputError(f"{key} must be an integer from {low} to {high}")
    return value


def _var(p: Payload, expr: sympy.Basic) -> sympy.Symbol:
    if "var" in p:
        return parse_symbol(p["var"])
    free = sorted(expr.free_symbols, key=lambda s: s.name)
    if len(free) == 1:
        return free[0]
    raise InputError("name the variable with var")


def _point(p: Payload, key: str, default: str) -> sympy.Expr:
    value = p.get(key, default)
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = str(value)
    return parse_expression(value, _syntax(p))


def simplify(p: Payload) -> dict[str, Any]:
    return {"result": render(sympy.simplify(_expr(p)))}


def expand(p: Payload) -> dict[str, Any]:
    return {"result": render(sympy.expand(_expr(p)))}


def factor(p: Payload) -> dict[str, Any]:
    return {"result": render(sympy.factor(_expr(p)))}


def diff(p: Payload) -> dict[str, Any]:
    expr = _expr(p)
    return {"result": render(sympy.diff(expr, _var(p, expr), _int(p, "order", 1, 1, MAX_ORDER)))}


def integrate(p: Payload) -> dict[str, Any]:
    expr = _expr(p)
    var = _var(p, expr)
    has_lower, has_upper = "lower" in p, "upper" in p
    if has_lower != has_upper:
        raise InputError("give both lower and upper, or neither")
    if has_lower:
        result = sympy.integrate(expr, (var, _point(p, "lower", "0"), _point(p, "upper", "0")))
    else:
        result = sympy.integrate(expr, var)
    return {"result": render(result), "evaluated": not result.has(sympy.Integral)}


def solve(p: Payload) -> dict[str, Any]:
    if "expr" not in p:
        raise InputError("missing field: expr")
    target = parse(p["expr"], _syntax(p))
    equation = target if isinstance(target, sympy.Equality) else sympy.Eq(target, 0)
    var = _var(p, equation)
    domain_name = p.get("domain", "complex")
    if domain_name not in ("complex", "real"):
        raise InputError('domain must be "complex" or "real"')
    domain = sympy.S.Complexes if domain_name == "complex" else sympy.S.Reals
    solutions = sympy.solveset(equation, var, domain)
    out: dict[str, Any] = {"result": render(solutions), "var": var.name, "domain": domain_name}
    if isinstance(solutions, sympy.FiniteSet):
        out["solutions"] = [render(s) for s in sorted(solutions, key=sympy.default_sort_key)]
    return out


def limit(p: Payload) -> dict[str, Any]:
    expr = _expr(p)
    direction = p.get("dir", "+-")
    if direction not in ("+", "-", "+-"):
        raise InputError('dir must be "+", "-" or "+-"')
    point = _point(p, "point", "0")
    if point.is_infinite and direction == "+-":
        direction = "+" if point == sympy.oo else "-"
    return {"result": render(sympy.limit(expr, _var(p, expr), point, direction))}


def series(p: Payload) -> dict[str, Any]:
    expr = _expr(p)
    result = sympy.series(expr, _var(p, expr), _point(p, "point", "0"), _int(p, "order", 6, 1, MAX_ORDER))
    return {"result": render(result)}


def evaluate(p: Payload) -> dict[str, Any]:
    expr = _expr(p)
    precision = _int(p, "precision", 15, 1, MAX_PRECISION)
    subs_raw = p.get("subs", {})
    if not isinstance(subs_raw, dict):
        raise InputError("subs must be an object of name to value")
    subs = {parse_symbol(k): _point({"v": v, "syntax": _syntax(p)}, "v", "0") for k, v in subs_raw.items()}
    value = sympy.N(expr.subs(subs), precision)
    if value.free_symbols:
        names = ", ".join(sorted(s.name for s in value.free_symbols))
        raise InputError(f"free symbols remain: {names}; give them in subs")
    if not value.is_number:
        raise InputError("the expression does not evaluate to a number")
    return {"result": render(value), "value": str(value), "precision": precision}


def equal(p: Payload) -> dict[str, Any]:
    return check_equal(
        _expr(p, "a"),
        _expr(p, "b"),
        seed=_int(p, "seed", 0, 0, 2**63 - 1),
        samples=_int(p, "samples", 8, 1, 100),
    )


def steps(p: Payload) -> dict[str, Any]:
    items = p.get("steps")
    if not isinstance(items, list) or len(items) < 2:
        raise InputError("steps must be a list of at least two strings")
    parsed = [parse(item, _syntax(p)) for item in items]
    return check_steps(parsed, seed=_int(p, "seed", 0, 0, 2**63 - 1))


def plot(p: Payload) -> dict[str, Any]:
    expr = _expr(p)
    start, end = p.get("start"), p.get("end")
    for name, value in (("start", start), ("end", end)):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise InputError(f"{name} must be a number")
    return plot_data(expr, _var(p, expr), float(start), float(end), _int(p, "samples", 200, 2, 10000))


OPERATIONS: dict[str, Callable[[Payload], dict[str, Any]]] = {
    "simplify": simplify,
    "expand": expand,
    "factor": factor,
    "diff": diff,
    "integrate": integrate,
    "solve": solve,
    "limit": limit,
    "series": series,
    "evaluate": evaluate,
    "equal": equal,
    "check-steps": steps,
    "plot-data": plot,
    "lean-skeleton": skeleton,
}


def run_operation(name: str, payload: Payload) -> dict[str, Any]:
    """Runs one operation; any SymPy failure becomes a ComputeError."""
    operation = OPERATIONS.get(name)
    if operation is None:
        raise InputError(f"unknown operation: {name}")
    try:
        return operation(payload)
    except InputError:
        raise
    except Exception as err:  # SymPy raises many error types, PoleError among them
        raise ComputeError(f"{type(err).__name__}: {err}") from None
