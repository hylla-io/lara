"""Are two expressions equal? Symbolic first, then a seeded random-point check."""

from __future__ import annotations

import random
from typing import Any, Literal

import sympy

Verdict = Literal["equal", "not-equal", "unknown"]
SAMPLE_RANGE = 3.0
TOLERANCE = sympy.Float("1e-9")
DIGITS = 30
CONFIRM_DIGITS = 60


def _value(expr: sympy.Expr, point: dict[sympy.Symbol, sympy.Float], digits: int) -> sympy.Expr | None:
    try:
        value = sympy.N(expr.subs(point), digits)
    except (ArithmeticError, ValueError, TypeError):
        return None
    if value.free_symbols or value.has(sympy.zoo, sympy.nan, sympy.oo, -sympy.oo) or not value.is_number:
        return None
    if value.is_finite is False:
        return None
    return value


def _differ(a: sympy.Expr, b: sympy.Expr) -> bool:
    gap = abs(sympy.N(a - b, DIGITS))
    scale = 1 + max(abs(sympy.N(a, DIGITS)), abs(sympy.N(b, DIGITS)))
    return bool(gap > TOLERANCE * scale)


def random_points(symbols: list[sympy.Symbol], seed: int, count: int) -> list[dict[sympy.Symbol, sympy.Float]]:
    rng = random.Random(seed)
    return [
        {s: sympy.Float(f"{rng.uniform(-SAMPLE_RANGE, SAMPLE_RANGE):.6f}", DIGITS) for s in symbols}
        for _ in range(count)
    ]


def _show(point: dict[sympy.Symbol, sympy.Float]) -> dict[str, str]:
    return {s.name: sympy.sstr(v) for s, v in point.items()}


def numeric_compare(a: sympy.Expr, b: sympy.Expr, seed: int, samples: int) -> dict[str, Any]:
    """Compares a and b at seeded random real points; returns a verdict dict."""
    symbols = sorted((a - b).free_symbols | a.free_symbols | b.free_symbols, key=lambda s: s.name)
    checked = 0
    for point in random_points(symbols, seed, samples * 4):
        va, vb = _value(a, point, DIGITS), _value(b, point, DIGITS)
        if va is None or vb is None:
            continue
        checked += 1
        if _differ(va, vb):
            ca, cb = _value(a, point, CONFIRM_DIGITS), _value(b, point, CONFIRM_DIGITS)
            if ca is not None and cb is not None and _differ(ca, cb):
                return {
                    "verdict": "not-equal",
                    "method": "numeric",
                    "reason": "the two sides differ at a sample point",
                    "counterexample": {"point": _show(point), "a": sympy.sstr(va), "b": sympy.sstr(vb)},
                }
        if checked >= samples:
            break
    if checked == 0:
        return {"verdict": "unknown", "method": "numeric", "reason": "could not evaluate both sides at any sample point"}
    return {
        "verdict": "equal",
        "method": "numeric",
        "reason": f"equal at {checked} random points (seed {seed}); strong evidence, not a proof",
    }


def check_equal(a: sympy.Expr, b: sympy.Expr, seed: int = 0, samples: int = 8) -> dict[str, Any]:
    difference = sympy.simplify(a - b)
    if difference == 0:
        return {"verdict": "equal", "method": "symbolic", "reason": "the difference simplifies to 0"}
    if difference.is_number and difference.is_zero is False:
        found = numeric_compare(a, b, seed, samples)
        result: dict[str, Any] = {
            "verdict": "not-equal",
            "method": "symbolic",
            "reason": f"the difference is the nonzero constant {sympy.sstr(difference)}",
        }
        if "counterexample" in found:
            result["counterexample"] = found["counterexample"]
        return result
    return numeric_compare(a, b, seed, samples)
