"""Does each worked step follow from the one before, as an equivalence?"""

from __future__ import annotations

from typing import Any

import sympy

from .equality import check_equal, random_points

_NUMERIC_DIGITS = 30


def _as_zero_form(eq: sympy.Equality) -> sympy.Expr:
    return eq.lhs - eq.rhs


def _finite_sets_compare(s1: sympy.FiniteSet, s2: sympy.FiniteSet, var: sympy.Symbol) -> dict[str, Any]:
    def missing(src: sympy.FiniteSet, dst: sympy.FiniteSet) -> sympy.Expr | None:
        for item in src:
            if not any(sympy.simplify(item - other) == 0 for other in dst):
                return item
        return None

    lost, gained = missing(s1, s2), missing(s2, s1)
    if lost is None and gained is None:
        return {"verdict": "equal", "method": "symbolic", "reason": "both equations have the same solution set"}
    witness = lost if lost is not None else gained
    which = "earlier" if lost is not None else "later"
    return {
        "verdict": "not-equal",
        "method": "symbolic",
        "reason": f"{var.name} = {sympy.sstr(witness)} solves only the {which} equation",
        "counterexample": {"point": {var.name: sympy.sstr(witness)}},
    }


def _ratio_is_constant(f1: sympy.Expr, f2: sympy.Expr, seed: int) -> bool:
    symbols = sorted(f1.free_symbols | f2.free_symbols, key=lambda s: s.name)
    values = []
    for point in random_points(symbols, seed, 12):
        try:
            v1, v2 = sympy.N(f1.subs(point), _NUMERIC_DIGITS), sympy.N(f2.subs(point), _NUMERIC_DIGITS)
        except (ArithmeticError, ValueError, TypeError):
            continue
        if not (v1.is_number and v2.is_number) or v2 == 0 or v1.has(sympy.zoo, sympy.nan):
            continue
        values.append(sympy.N(v1 / v2, _NUMERIC_DIGITS))
    if len(values) < 4:
        return False
    first = values[0]
    if abs(first) < sympy.Float("1e-12"):
        return False
    return all(abs(v - first) <= sympy.Float("1e-9") * (1 + abs(first)) for v in values)


def equations_equivalent(e1: sympy.Equality, e2: sympy.Equality, seed: int) -> dict[str, Any]:
    f1, f2 = _as_zero_form(e1), _as_zero_form(e2)
    ratio = sympy.simplify(f1 / f2) if f2 != 0 else None
    if ratio is not None and ratio.is_number and ratio.is_zero is False and ratio.is_finite:
        return {
            "verdict": "equal",
            "method": "symbolic",
            "reason": f"the equations differ by the nonzero factor {sympy.sstr(ratio)}",
        }
    symbols = f1.free_symbols | f2.free_symbols
    if len(symbols) == 1:
        (var,) = symbols
        s1 = sympy.solveset(f1, var, sympy.S.Complexes)
        s2 = sympy.solveset(f2, var, sympy.S.Complexes)
        if isinstance(s1, sympy.FiniteSet) and isinstance(s2, sympy.FiniteSet):
            return _finite_sets_compare(s1, s2, var)
        if s1 == s2:
            return {"verdict": "equal", "method": "symbolic", "reason": "both equations have the same solution set"}
    if f2 != 0 and _ratio_is_constant(f1, f2, seed):
        return {
            "verdict": "equal",
            "method": "numeric",
            "reason": "the equations differ by a constant factor at random points; strong evidence, not a proof",
        }
    return {"verdict": "unknown", "method": "none", "reason": "could not decide whether the equations are equivalent"}


def check_pair(before: sympy.Basic, after: sympy.Basic, seed: int) -> dict[str, Any]:
    before_eq, after_eq = isinstance(before, sympy.Equality), isinstance(after, sympy.Equality)
    if before_eq and after_eq:
        return equations_equivalent(before, after, seed)
    if not before_eq and not after_eq:
        return check_equal(before, after, seed=seed)
    return {"verdict": "unknown", "method": "none", "reason": "one step is an equation and the other an expression"}


def check_steps(steps: list[sympy.Basic], seed: int = 0) -> dict[str, Any]:
    pairs = []
    first_failure: int | None = None
    for index in range(1, len(steps)):
        result = check_pair(steps[index - 1], steps[index], seed)
        pairs.append({"from": index - 1, "to": index, **result})
        if first_failure is None and result["verdict"] != "equal":
            first_failure = index
    return {"pairs": pairs, "all_follow": first_failure is None, "first_failure": first_failure}
