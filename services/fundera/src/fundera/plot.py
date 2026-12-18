"""Sample a real function over a range; points only, no image."""

from __future__ import annotations

from typing import Any

import mpmath
import sympy
from sympy.core.function import AppliedUndef

from .errors import InputError

_IMAG_TOLERANCE = 1e-12


def plot_data(expr: sympy.Expr, var: sympy.Symbol, start: float, end: float, samples: int) -> dict[str, Any]:
    """Returns [x, y] points; y is null where the function is not real and finite."""
    if not start < end:
        raise InputError("start must be less than end")
    extra = expr.free_symbols - {var}
    if extra:
        raise InputError("free symbols other than the variable: " + ", ".join(sorted(s.name for s in extra)))
    if expr.atoms(AppliedUndef):
        raise InputError("cannot plot an undefined function")
    # lambdify prints SymPy's own expression tree to code; user text is never evaluated here.
    function = sympy.lambdify(var, expr, modules="mpmath")
    step = (end - start) / (samples - 1)
    points: list[list[float | None]] = []
    gaps = 0
    with mpmath.workdps(15):
        for i in range(samples):
            x = start + i * step
            y = _real(function, x)
            if y is None:
                gaps += 1
            points.append([x, y])
    return {"var": var.name, "points": points, "gaps": gaps}


def _real(function: Any, x: float) -> float | None:
    try:
        value = complex(function(mpmath.mpf(x)))
    except (ArithmeticError, ValueError, TypeError, OverflowError):
        return None
    if abs(value.imag) > _IMAG_TOLERANCE * (1 + abs(value.real)):
        return None
    real = value.real
    if real != real or real in (float("inf"), float("-inf")):
        return None
    return real
