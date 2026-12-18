"""A Lean 4 statement built by rule from handwriting's math (/lean/skeleton).

The caller (a model in the applet server) gets a starting point it may then improve.
Only the simple cases are built: algebraic identities, equations and inequalities over
numbers, with + - * / ^, square roots, absolute values, sin, cos, tan, exp and ln.
Anything else is reported in "unsupported" and no statement is built: a construct is
never guessed. Variable types are guessed (real, or natural when a variable is only
an exponent), and every guess is listed so the caller can see and change it.

LaTeX is read by a small parser of its own, not SymPy's: SymPy evaluates as it reads,
so "x + x = 2x" would arrive as "True" and the claim he wrote would be lost. SymPy
syntax goes through fundera's restricted parser with evaluation off.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

import sympy

from .errors import InputError
from .parsing import MAX_EXPR_LENGTH, parse_expression

Kind = Literal["equation", "inequality", "identity", "definition", "claim"]
KINDS: tuple[str, ...] = ("equation", "inequality", "identity", "definition", "claim")
MAX_DEPTH = 60
METHOD = "by rule"
IMPORTS = ["Mathlib"]

# Lean's number types, widest last; each accepts its ASCII name too.
TYPES = {"ℕ": "ℕ", "Nat": "ℕ", "ℤ": "ℤ", "Int": "ℤ", "ℚ": "ℚ", "Rat": "ℚ", "ℝ": "ℝ", "Real": "ℝ", "ℂ": "ℂ", "Complex": "ℂ"}
_WIDTH = {"ℕ": 0, "ℤ": 1, "ℚ": 2, "ℝ": 3, "ℂ": 4}
RELATIONS = {"=": "=", "<": "<", ">": ">", "≤": "≤", "≥": "≥", "≠": "≠"}
_ORDER = frozenset({"<", ">", "≤", "≥"})
FUNCTIONS = {"sqrt": "Real.sqrt", "sin": "Real.sin", "cos": "Real.cos", "tan": "Real.tan", "exp": "Real.exp", "log": "Real.log"}
_LEAN_WORDS = frozenset(
    "fun λ have show from at by do then else if let in end where with match open def theorem lemma example "
    "instance class structure inductive namespace section variable universe import Type Prop Sort calc "
    "mut return for unless try catch finally break continue deriving extends mutual private protected "
    "noncomputable partial unsafe macro syntax notation infix prefix postfix set_option attribute "
    "local scoped this Π Σ Σ' ∀ ∃".split()
)
_IDENT = re.compile(r"[A-Za-z][A-Za-z0-9_]*\Z")


class Unsupported(Exception):
    """A construct the rules do not cover; reported, never guessed."""

    def __init__(self, construct: str, message: str, at: int | None = None) -> None:
        super().__init__(message)
        self.construct = construct
        self.message = message
        self.at = at


# The expression tree both front ends build.


@dataclass(frozen=True)
class Num:
    text: str  # digits, maybe with one decimal point; never negative


@dataclass(frozen=True)
class Var:
    name: str  # as written: "x", "x_1", "alpha"


@dataclass(frozen=True)
class Const:
    name: Literal["pi", "e"]


@dataclass(frozen=True)
class Neg:
    arg: Node


@dataclass(frozen=True)
class Bin:
    op: Literal["+", "-", "*", "/"]
    left: Node
    right: Node


@dataclass(frozen=True)
class Pow:
    base: Node
    exp: Node


@dataclass(frozen=True)
class Func:
    name: str  # a key of FUNCTIONS
    arg: Node


@dataclass(frozen=True)
class Abs:
    arg: Node


Node = Num | Var | Const | Neg | Bin | Pow | Func | Abs


@dataclass(frozen=True)
class Relation:
    """A chain such as 0 < x < 1: sides[i] ops[i] sides[i + 1]."""

    sides: tuple[Node, ...]
    ops: tuple[str, ...]


@dataclass(frozen=True)
class Definition:
    """f(x, y) = rhs, or y = rhs: the name being defined, its parameters and its body."""

    name: str
    params: tuple[str, ...]
    body: Node


@dataclass
class Reading:
    """What a front end found besides the tree: notes on how it read the text."""

    notes: list[str] = field(default_factory=list)


# LaTeX front end.

_GREEK = {
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε", "zeta": "ζ",
    "eta": "η", "theta": "θ", "vartheta": "θ", "iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν",
    "xi": "ξ", "rho": "ρ", "sigma": "σ", "tau": "τ", "upsilon": "υ", "phi": "φ", "varphi": "φ", "chi": "χ",
    "psi": "ψ", "omega": "ω", "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π",
    "Sigma": "Σ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
}
_LATEX_RELATIONS = {
    "=": "=", "<": "<", ">": ">", "≤": "≤", "≥": "≥", "≠": "≠", r"\lt": "<", r"\gt": ">", r"\le": "≤",
    r"\leq": "≤", r"\leqslant": "≤", r"\ge": "≥", r"\geq": "≥", r"\geqslant": "≥", r"\ne": "≠", r"\neq": "≠",
}
_LATEX_FUNCTIONS = {r"\sin": "sin", r"\cos": "cos", r"\tan": "tan", r"\exp": "exp", r"\ln": "log"}
_SPACES = {r"\,", r"\;", r"\:", r"\!", r"\ ", r"\quad", r"\qquad", "~", r"\displaystyle"}
_TIMES = {"*", r"\cdot", r"\times", "·", "×"}
_DIVIDE = {"/", r"\div", "÷"}
_OPEN = {"(": ")", "[": "]", r"\{": r"\}", r"\lbrace": r"\rbrace", r"\lbrack": r"\rbrack"}
_ABS_OPEN = {"|": "|", r"\lvert": r"\rvert", r"\vert": r"\vert", r"\left|": r"\right|", r"\left\lvert": r"\right\rvert", r"\left\vert": r"\right\vert"}
_TOKEN = re.compile(r"\\left\s*(?:\\[a-zA-Z]+|\\.|.)|\\right\s*(?:\\[a-zA-Z]+|\\.|.)|\\[a-zA-Z]+|\\.|\d+(?:\.\d+)?|\S")


@dataclass(frozen=True)
class Tok:
    text: str
    at: int


def tokenize_latex(text: str) -> list[Tok]:
    tokens = []
    for match in _TOKEN.finditer(text):
        value = re.sub(r"\s+", "", match.group())
        if value in _SPACES:
            continue
        if value.startswith(r"\left") or value.startswith(r"\right"):
            side, rest = (r"\left", value[5:]) if value.startswith(r"\left") else (r"\right", value[6:])
            if rest in ("(", ")", "[", "]", "."):
                value = rest if rest != "." else ""
            elif rest in (r"\{", r"\}"):
                value = rest
            else:
                value = side + rest
            if not value:
                continue
        value = {"−": "-", "⩽": "≤", "⩾": "≥"}.get(value, value)
        tokens.append(Tok(value, match.start()))
    return tokens


class LatexParser:
    """Recursive descent over the small LaTeX subset; anything else raises Unsupported."""

    def __init__(self, text: str, reading: Reading) -> None:
        self.text = text
        self.tokens = tokenize_latex(text)
        self.pos = 0
        self.depth = 0
        self.abs_close: list[str] = []
        self.reading = reading

    # Token helpers.

    def peek(self, ahead: int = 0) -> Tok | None:
        index = self.pos + ahead
        return self.tokens[index] if index < len(self.tokens) else None

    def take(self) -> Tok:
        tok = self.peek()
        if tok is None:
            raise Unsupported("end", "the text ends where more math was expected", len(self.text))
        self.pos += 1
        return tok

    def expect(self, value: str) -> None:
        tok = self.take()
        if tok.text != value:
            raise Unsupported(tok.text, f"expected {value!r} here", tok.at)

    def at_end(self) -> bool:
        return self.pos >= len(self.tokens)

    def enter(self, at: int) -> None:
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise Unsupported("nesting", f"nested more than {MAX_DEPTH} deep", at)

    # Grammar.

    def relation(self) -> Relation:
        sides = [self.expr()]
        ops = []
        while (tok := self.peek()) is not None and tok.text in _LATEX_RELATIONS:
            self.take()
            ops.append(_LATEX_RELATIONS[tok.text])
            sides.append(self.expr())
        self.finish()
        return Relation(tuple(sides), tuple(ops))

    def finish(self) -> None:
        tok = self.peek()
        if tok is not None:
            raise Unsupported(tok.text, f"{tok.text!r} is not covered by the rules", tok.at)

    def expr(self) -> Node:
        node = self.term()
        while (tok := self.peek()) is not None and tok.text in ("+", "-"):
            self.take()
            node = Bin("+" if tok.text == "+" else "-", node, self.term())
        return node

    def term(self) -> Node:
        node = self.unary()
        while (tok := self.peek()) is not None:
            if tok.text in _TIMES:
                self.take()
                node = Bin("*", node, self.unary())
            elif tok.text in _DIVIDE:
                self.take()
                node = Bin("/", node, self.unary())
            elif self.starts_factor(tok):
                if tok.text in ("(", r"\left(") and isinstance(node, Var):
                    self.note(f"{node.name}(…) is read as a product, not a function call")
                node = Bin("*", node, self.power())
            else:
                break
        return node

    def starts_factor(self, tok: Tok) -> bool:
        text = tok.text
        if text == "|":
            return not self.abs_close  # inside |…| a bar closes it
        if text in _ABS_OPEN or text in _OPEN or text == "{":
            return True
        if text[0].isalnum():
            return True
        return text.startswith("\\") and text not in _LATEX_RELATIONS and text not in _TIMES and text not in _DIVIDE and not (
            text in _OPEN.values() or text in _ABS_OPEN.values() or text.startswith(r"\right")
        )

    def unary(self) -> Node:
        tok = self.peek()
        if tok is not None and tok.text in ("-", "+"):
            self.take()
            self.enter(tok.at)
            arg = self.unary()
            self.depth -= 1
            return Neg(arg) if tok.text == "-" else arg
        return self.power()

    def power(self) -> Node:
        base = self.atom()
        tok = self.peek()
        if tok is not None and tok.text == "^":
            self.take()
            return Pow(base, self.exponent())
        return base

    def exponent(self) -> Node:
        tok = self.peek()
        if tok is None:
            raise Unsupported("^", "a power needs an exponent", len(self.text))
        if tok.text == "{":
            return self.group()
        if tok.text[0].isdigit() and len(tok.text) > 1:
            raise Unsupported(tok.text, f"write the exponent in braces: ^{{{tok.text}}}", tok.at)
        return self.atom()

    def group(self) -> Node:
        tok = self.take()
        self.enter(tok.at)
        inner = self.expr()
        self.expect("}")
        self.depth -= 1
        return inner

    def note(self, text: str) -> None:
        if text not in self.reading.notes:
            self.reading.notes.append(text)

    def atom(self) -> Node:
        tok = self.take()
        text = tok.text
        if text[0].isdigit():
            return Num(text)
        if text.isalpha() and len(text) == 1 and text.isascii():
            if text == "e":
                self.note(r"e is read as a variable; write \exp(x) or \mathrm{e} for Euler's number")
            return self.subscripted(text)
        if text == "{":
            self.pos -= 1
            return self.group()
        if text in _OPEN:
            self.enter(tok.at)
            inner = self.expr()
            self.expect(_OPEN[text])
            self.depth -= 1
            return inner
        if text in _ABS_OPEN:
            self.enter(tok.at)
            self.abs_close.append(_ABS_OPEN[text])
            inner = self.expr()
            self.expect(self.abs_close.pop())
            self.depth -= 1
            return Abs(inner)
        if text.startswith("\\"):
            return self.command(tok)
        raise Unsupported(text, f"{text!r} is not covered by the rules", tok.at)

    def subscripted(self, name: str) -> Node:
        tok = self.peek()
        if tok is not None and tok.text == "_":
            self.take()
            sub = self.take()
            if sub.text == "{":
                parts = []
                while (inner := self.take()).text != "}":
                    if not inner.text.isalnum() or not inner.text.isascii():
                        raise Unsupported(inner.text, "a subscript may hold only letters and digits", inner.at)
                    parts.append(inner.text)
                label = "".join(parts)
            else:
                label = sub.text
            if not label or not label.isalnum() or not label.isascii():
                raise Unsupported("_", "a subscript may hold only letters and digits", sub.at)
            name = f"{name}_{label}"
        while (tok := self.peek()) is not None and tok.text == "'":
            self.take()
            name += "'"
        return Var(name)

    def command(self, tok: Tok) -> Node:
        name = tok.text[1:]
        if name in _GREEK:
            return self.subscripted(name)
        if name == "pi":
            return Const("pi")
        if name in ("mathrm", "operatorname", "mathit"):
            word = self.word(tok)
            if word == "e":
                return Const("e")
            if "\\" + word in _LATEX_FUNCTIONS:
                return self.function(tok, _LATEX_FUNCTIONS["\\" + word])
            raise Unsupported(tok.text + "{" + word + "}", f"\\{name}{{{word}}} is not covered by the rules", tok.at)
        if name in ("frac", "dfrac", "tfrac"):
            numerator = self.group_required(tok)
            return Bin("/", numerator, self.group_required(tok))
        if name == "sqrt":
            nxt = self.peek()
            if nxt is not None and nxt.text == "[":
                self.take()
                index = self.take()
                self.expect("]")
                if index.text != "2":
                    raise Unsupported(r"\sqrt[" + index.text + "]", "only square roots are covered; an n-th root is not", tok.at)
            return Func("sqrt", self.group_or_atom())
        if tok.text in _LATEX_FUNCTIONS:
            return self.function(tok, _LATEX_FUNCTIONS[tok.text])
        if name == "log":
            raise Unsupported(r"\log", r"\log has no fixed base; write \ln for the natural log", tok.at)
        raise Unsupported(tok.text, f"{tok.text} is not covered by the rules", tok.at)

    def word(self, tok: Tok) -> str:
        self.expect("{")
        parts = []
        while (inner := self.take()).text != "}":
            parts.append(inner.text)
        if not parts:
            raise Unsupported(tok.text, "an empty name", tok.at)
        return "".join(parts)

    def group_required(self, tok: Tok) -> Node:
        nxt = self.peek()
        if nxt is None or nxt.text != "{":
            raise Unsupported(tok.text, f"write {tok.text} with braces, as {tok.text}{{a}}{{b}}", tok.at)
        return self.group()

    def group_or_atom(self) -> Node:
        nxt = self.peek()
        if nxt is not None and nxt.text == "{":
            return self.group()
        return self.atom()

    def function(self, tok: Tok, name: str) -> Node:
        power = None
        nxt = self.peek()
        if nxt is not None and nxt.text == "^":
            self.take()
            power = self.exponent()
        nxt = self.peek()
        if nxt is None:
            raise Unsupported(tok.text, f"{tok.text} needs an argument", tok.at)
        if nxt.text in ("(", "{"):
            arg = self.atom()
        else:
            arg = self.power()
            after = self.peek()
            if after is not None and self.starts_factor(after) and not after.text.startswith("\\"):
                raise Unsupported(tok.text, f"write the argument of {tok.text} in parentheses, as {tok.text}(2x)", tok.at)
        node: Node = Func(name, arg)
        return Pow(node, power) if power is not None else node


_DEF_LHS = re.compile(
    r"\s*(?P<name>[A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?)\s*"
    r"(?:(?:\\left)?\(\s*(?P<params>[A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?(?:\s*,\s*[A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?)*)\s*(?:\\right)?\))?\s*\Z"
)


def _latex_name(text: str) -> str:
    match = re.fullmatch(r"([A-Za-z])(?:_\{?([A-Za-z0-9]+)\}?)?", text.strip())
    assert match is not None
    return match[1] + (f"_{match[2]}" if match[2] else "")


def read_latex(text: str, kind: str, reading: Reading) -> Relation | Definition:
    if kind == "definition":
        tokens = tokenize_latex(text)
        equals = [t for t in tokens if t.text == "="]
        if len(equals) != 1:
            raise InputError("a definition has exactly one '='")
        lhs = _DEF_LHS.match(text[: equals[0].at])
        if lhs is None:
            raise Unsupported(text[: equals[0].at].strip(), "the left side of a definition must be a name, or f(x, y)", 0)
        params = tuple(_latex_name(p) for p in lhs["params"].split(",")) if lhs["params"] else ()
        parser = LatexParser(text[equals[0].at + 1 :], reading)
        body = parser.expr()
        parser.finish()
        return Definition(_latex_name(lhs["name"]), params, body)
    return LatexParser(text, reading).relation()


# SymPy front end.

_SYMPY_RELATION = re.compile(r"(<=|>=|!=|==|<|>|=)")
_SYMPY_OPS = {"=": "=", "<": "<", ">": ">", "<=": "≤", ">=": "≥", "!=": "≠"}


def read_sympy(text: str, kind: str, reading: Reading) -> Relation | Definition:
    parts = _SYMPY_RELATION.split(text)
    sides_text, ops = parts[0::2], parts[1::2]
    if "==" in ops:
        raise InputError("write an equation with one '=', not '=='")
    if kind == "definition":
        if ops != ["="]:
            raise InputError("a definition has exactly one '='")
        name, params = _sympy_lhs(sides_text[0])
        return Definition(name, params, _sympy_side(sides_text[1], reading))
    sides = tuple(_sympy_side(side, reading) for side in sides_text)
    reading.notes.append("the order of terms follows SymPy's")
    return Relation(sides, tuple(_SYMPY_OPS[op] for op in ops))


def _sympy_lhs(text: str) -> tuple[str, tuple[str, ...]]:
    match = re.fullmatch(r"\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:\(\s*([A-Za-z][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z][A-Za-z0-9_]*)*)\s*\))?\s*", text)
    if match is None:
        raise Unsupported(text.strip(), "the left side of a definition must be a name, or f(x, y)", 0)
    params = tuple(p.strip() for p in match[2].split(",")) if match[2] else ()
    return match[1], params


def _sympy_side(text: str, reading: Reading) -> Node:
    with sympy.evaluate(False):
        expr = parse_expression(text, "sympy")
    return from_sympy(expr, reading, 0)


_SYMPY_FUNCTIONS = {sympy.sin: "sin", sympy.cos: "cos", sympy.tan: "tan", sympy.exp: "exp", sympy.log: "log"}


def from_sympy(expr: sympy.Basic, reading: Reading, depth: int) -> Node:
    if depth > MAX_DEPTH:
        raise Unsupported("nesting", f"nested more than {MAX_DEPTH} deep")
    deeper = depth + 1
    if isinstance(expr, sympy.Integer):
        value = int(expr)
        return Num(str(value)) if value >= 0 else Neg(Num(str(-value)))
    if isinstance(expr, sympy.Rational):
        fraction = Bin("/", Num(str(abs(expr.p))), Num(str(expr.q)))
        return fraction if expr.p >= 0 else Neg(fraction)
    if expr is sympy.pi:
        return Const("pi")
    if expr is sympy.E:
        return Const("e")
    if isinstance(expr, sympy.Symbol):
        return Var(expr.name)
    if isinstance(expr, sympy.Add):
        terms = list(expr.args)
        node = from_sympy(terms[0], reading, deeper)
        for term in terms[1:]:
            negative, positive = _split_sign(term)
            node = Bin("-" if negative else "+", node, from_sympy(positive, reading, deeper))
        return node
    if isinstance(expr, sympy.Mul):
        negative, positive = _split_sign(expr)
        if negative:
            return Neg(from_sympy(positive, reading, deeper))
        top, bottom = [], []
        for factor in expr.args:
            if isinstance(factor, sympy.Pow) and isinstance(factor.exp, sympy.Integer) and factor.exp < 0:
                bottom.append(factor.base if factor.exp == -1 else sympy.Pow(factor.base, -factor.exp, evaluate=False))
            else:
                top.append(factor)
        node = _product([from_sympy(f, reading, deeper) for f in top]) if top else Num("1")
        if bottom:
            node = Bin("/", node, _product([from_sympy(f, reading, deeper) for f in bottom]))
        return node
    if isinstance(expr, sympy.Pow):
        base, exp = expr.args
        if exp == sympy.Rational(1, 2):
            return Func("sqrt", from_sympy(base, reading, deeper))
        if isinstance(exp, sympy.Integer) and exp < 0:
            positive = from_sympy(base, reading, deeper) if exp == -1 else Pow(from_sympy(base, reading, deeper), Num(str(-int(exp))))
            return Bin("/", Num("1"), positive)
        return Pow(from_sympy(base, reading, deeper), from_sympy(exp, reading, deeper))
    if isinstance(expr, sympy.Abs):
        return Abs(from_sympy(expr.args[0], reading, deeper))
    if isinstance(expr, sympy.Function) and expr.func in _SYMPY_FUNCTIONS and len(expr.args) == 1:
        return Func(_SYMPY_FUNCTIONS[expr.func], from_sympy(expr.args[0], reading, deeper))
    if isinstance(expr, sympy.Float):
        raise Unsupported(str(expr), "a decimal in SymPy syntax; write it as a fraction")
    raise Unsupported(type(expr).__name__, f"{sympy.sstr(expr)[:80]} ({type(expr).__name__}) is not covered by the rules")


def _split_sign(term: sympy.Basic) -> tuple[bool, sympy.Basic]:
    """A term with a leading -1 factor or a negative number: (True, the term without the sign)."""
    if isinstance(term, (sympy.Integer, sympy.Rational)) and term < 0:
        return True, -term
    if isinstance(term, sympy.Mul) and term.args and isinstance(term.args[0], (sympy.Integer, sympy.Rational)) and term.args[0] < 0:
        coefficient, rest = term.args[0], term.args[1:]
        if coefficient == -1:
            return True, rest[0] if len(rest) == 1 else sympy.Mul(*rest, evaluate=False)
        return True, sympy.Mul(-coefficient, *rest, evaluate=False)
    return False, term


def _product(nodes: list[Node]) -> Node:
    node = nodes[0]
    for item in nodes[1:]:
        node = Bin("*", node, item)
    return node


# Types and printing.


def lean_name(name: str) -> str:
    """A Lean identifier for a variable: x_1 becomes x₁, a Greek name its letter, a Lean word «word»."""
    base, _, sub = name.partition("_")
    primes = ""
    while sub.endswith("'") or (not sub and base.endswith("'")):
        if sub:
            sub = sub[:-1]
        else:
            base = base[:-1]
        primes += "'"
    letter = _GREEK.get(base, base)
    if sub.isdigit():
        out = letter + sub.translate(str.maketrans("0123456789", "₀₁₂₃₄₅₆₇₈₉"))
    elif sub:
        out = f"{letter}_{sub}"
    else:
        out = letter
    out += primes
    if out in _LEAN_WORDS or letter in ("λ", "Π", "Σ"):
        return f"«{out}»"
    return out


def _walk(node: Node) -> list[Node]:
    out: list[Node] = [node]
    if isinstance(node, (Neg, Func, Abs)):
        out += _walk(node.arg)
    elif isinstance(node, Bin):
        out += _walk(node.left) + _walk(node.right)
    elif isinstance(node, Pow):
        out += _walk(node.base) + _walk(node.exp)
    return out


def _variables(nodes: list[Node]) -> list[str]:
    seen: dict[str, None] = {}
    for root in nodes:
        for node in _walk(root):
            if isinstance(node, Var):
                seen.setdefault(node.name, None)
    return list(seen)


def _exponent_only(name: str, nodes: list[Node]) -> bool:
    """The variable appears only inside exponents."""

    def outside(node: Node) -> bool:
        if isinstance(node, Var):
            return node.name == name
        if isinstance(node, Pow):
            return outside(node.base)
        if isinstance(node, (Neg, Func, Abs)):
            return outside(node.arg)
        if isinstance(node, Bin):
            return outside(node.left) or outside(node.right)
        return False

    present = any(isinstance(n, Var) and n.name == name for root in nodes for n in _walk(root))
    return present and not any(outside(root) for root in nodes)


@dataclass
class Printer:
    types: dict[str, str]
    number_type: str
    notes: list[str]

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)

    def show(self, node: Node, context: int = 0) -> str:
        text, prec = self.render(node)
        return f"({text})" if prec < context else text

    def render(self, node: Node) -> tuple[str, int]:
        """Lean text and its precedence: 65 for + -, 70 for * /, 75 for ^ and -x, 1024 for an atom."""
        if isinstance(node, Num):
            return node.text, 1024
        if isinstance(node, Var):
            return lean_name(node.name), 1024
        if isinstance(node, Const):
            return ("Real.pi", 1024) if node.name == "pi" else ("Real.exp 1", 1023)
        if isinstance(node, Abs):
            return f"|{self.show(node.arg)}|", 1024
        if isinstance(node, Neg):
            return "-" + self.show(node.arg, 1023), 75
        if isinstance(node, Func):
            if node.name == "sqrt":
                self.note("Real.sqrt of a negative number is 0 in Lean")
            if node.name == "log":
                self.note("Real.log x is log |x| for x < 0, and Real.log 0 = 0 in Lean")
            return f"{FUNCTIONS[node.name]} {self.show(node.arg, 1024)}", 1023
        if isinstance(node, Pow):
            return f"{self.show(node.base, 1023)} ^ {self.exponent(node.exp)}", 75
        if node.op in ("+", "-"):
            if node.op == "-" and self.number_type == "ℕ":
                self.note("subtraction on ℕ stops at 0 in Lean (3 - 5 = 0)")
            return f"{self.show(node.left, 65)} {node.op} {self.show(node.right, 66)}", 65
        if node.op == "/":
            if self.number_type in ("ℕ", "ℤ"):
                self.note(f"division on {self.number_type} rounds down in Lean (7 / 2 = 3)")
            if _variables([node.right]):
                self.note(f"Lean defines a / 0 = 0; add (h : {self.show(node.right)} ≠ 0) if the claim needs it")
            return f"{self.show(node.left, 70)} / {self.show(node.right, 71)}", 70
        return f"{self.show(node.left, 70)} * {self.show(node.right, 71)}", 70

    def exponent(self, exp: Node) -> str:
        names = _variables([exp])
        whole = all(self.types.get(n) == "ℕ" for n in names) and all(
            isinstance(n, (Num, Var)) or (isinstance(n, Bin) and n.op in ("+", "*")) or isinstance(n, Pow)
            for n in _walk(exp)
        ) and all("." not in n.text for n in _walk(exp) if isinstance(n, Num))
        if whole:
            return self.show(exp, 1024)
        if isinstance(exp, Neg) and isinstance(exp.arg, Num) and exp.arg.text.isdigit():
            return f"(-{exp.arg.text} : ℤ)"
        self.note("a power with a non-natural exponent is Real.rpow, which differs from the usual power for a negative base")
        return f"({self.show(exp)} : ℝ)"


def _types(names: list[str], nodes: list[Node], given: Mapping[str, str]) -> list[dict[str, Any]]:
    out = []
    for name in names:
        if name in given:
            out.append({"name": name, "lean": lean_name(name), "type": given[name], "guessed": False, "reason": "given"})
        elif _exponent_only(name, nodes):
            out.append({"name": name, "lean": lean_name(name), "type": "ℕ", "guessed": True, "reason": "appears only as an exponent"})
        else:
            out.append({"name": name, "lean": lean_name(name), "type": "ℝ", "guessed": True, "reason": "a real number, the default"})
    return out


def _number_type(variables: list[dict[str, Any]], nodes: list[Node]) -> str:
    real_only = any(isinstance(n, (Func, Const)) for root in nodes for n in _walk(root))
    types = [v["type"] for v in variables]
    if "ℂ" in types:
        if real_only:
            raise Unsupported("ℂ", "complex variables with sqrt, sin, cos, tan, exp, ln or π are not covered by the rules")
        return "ℂ"
    widest = max(types, key=lambda t: _WIDTH[t], default="ℝ")
    return "ℝ" if real_only or not types else widest


def _binders(variables: list[dict[str, Any]]) -> str:
    groups: list[tuple[str, list[str]]] = []
    for item in variables:
        if groups and groups[-1][0] == item["type"]:
            groups[-1][1].append(item["lean"])
        else:
            groups.append((item["type"], [item["lean"]]))
    return " ".join(f"({' '.join(names)} : {kind})" for kind, names in groups)


def _relation_text(relation: Relation, printer: Printer, variables: list[dict[str, Any]]) -> str:
    """Each link of a chain, joined by ∧. The first side gets a type ascription unless its variables fix the type."""
    links = []
    for index, op in enumerate(relation.ops):
        left, right = relation.sides[index], relation.sides[index + 1]
        names = _variables([left, right])
        typed = any(isinstance(n, (Func, Const)) for n in _walk(left)) and printer.number_type == "ℝ"
        fixed = typed or (bool(names) and all(v["type"] == printer.number_type for v in variables if v["name"] in names))
        left_text = printer.show(left, 51)
        if not fixed:
            left_text = f"({printer.show(left)} : {printer.number_type})"
        links.append(f"{left_text} {op} {printer.show(right, 51)}")
    return " ∧ ".join(links)


def _given_types(raw: object) -> dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, list) or len(raw) > 50:
        raise InputError("variables must be a list of at most 50 {name, type} objects")
    given = {}
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not isinstance(item.get("type"), str):
            raise InputError("each variable is an object with a name and a type")
        if item["type"] not in TYPES:
            raise InputError("a variable type is one of: " + ", ".join(TYPES))
        given[item["name"]] = TYPES[item["type"]]
    return given


def _check_name(name: object, default: str) -> str:
    if name is None:
        return default
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_']*", name) or name in _LEAN_WORDS:
        raise InputError("name must be a plain Lean name such as my_claim")
    return name


def skeleton(payload: Mapping[str, Any]) -> dict[str, Any]:
    """The /lean/skeleton answer: a statement built by rule, or what stopped the rules."""
    kind = payload.get("kind")
    if kind not in KINDS:
        raise InputError("kind must be one of: " + ", ".join(KINDS))
    has_latex, has_sympy = "latex" in payload, "sympy" in payload
    if has_latex == has_sympy:
        raise InputError("give exactly one of latex or sympy")
    text = payload["latex"] if has_latex else payload["sympy"]
    if not isinstance(text, str) or not text.strip():
        raise InputError("the expression must be a non-empty string")
    if len(text) > MAX_EXPR_LENGTH:
        raise InputError(f"the expression is {len(text)} characters; the limit is {MAX_EXPR_LENGTH}")
    given = _given_types(payload.get("variables"))
    reading = Reading()
    answer: dict[str, Any] = {
        "method": METHOD, "kind": kind, "lean": None, "declaration": None, "proposition": None, "name": None,
        "variables": [], "assumptions": [], "imports": IMPORTS, "notes": reading.notes, "unsupported": [],
    }
    try:
        parsed = read_latex(text, kind, reading) if has_latex else read_sympy(text, kind, reading)
        answer.update(_build(parsed, kind, given, reading, payload.get("name")))
    except Unsupported as err:
        answer["unsupported"] = [{"construct": err.construct, "message": err.message, "at": err.at}]
    unused = sorted(set(given) - {v["name"] for v in answer["variables"]})
    if unused:
        reading.notes.append("not in the expression, so left out: " + ", ".join(unused))
    return answer


def _build(parsed: Relation | Definition, kind: str, given: Mapping[str, str], reading: Reading, name: object) -> dict[str, Any]:
    if isinstance(parsed, Definition):
        return _build_definition(parsed, given, reading)
    ops = set(parsed.ops)
    if not ops:
        raise InputError(f"a{'n' if kind[0] in 'aeiou' else ''} {kind} needs a relation such as = or ≤")
    if kind in ("identity", "equation") and ops != {"="}:
        raise InputError(f"an {kind} relates its sides with '=' only")
    if kind == "equation" and len(parsed.ops) != 1:
        raise InputError("an equation has exactly one '='")
    if kind == "inequality" and not ops & _ORDER:
        raise InputError("an inequality needs <, >, ≤ or ≥")
    nodes = list(parsed.sides)
    variables = _types(_variables(nodes), nodes, given)
    printer = Printer({v["name"]: v["type"] for v in variables}, _number_type(variables, nodes), reading.notes)
    proposition = _relation_text(parsed, printer, variables)
    binders = _binders(variables)
    declared = _check_name(name, kind)
    if kind == "equation":
        reading.notes.append("an equation is a condition on its variables, so it is a Prop-valued definition; as a theorem it would claim to hold for every value")
        head = f"def {declared} {binders}" if binders else f"def {declared}"
        lean = f"{head} : Prop :=\n  {proposition}"
        declaration = "def"
    else:
        lean = f"theorem {declared} {binders} : {proposition}" if binders else f"theorem {declared} : {proposition}"
        declaration = "theorem"
    return {
        "lean": lean, "declaration": declaration, "proposition": proposition, "name": declared,
        "variables": variables, "assumptions": _assumptions(variables),
    }


def _build_definition(parsed: Definition, given: Mapping[str, str], reading: Reading) -> dict[str, Any]:
    nodes = [parsed.body]
    free = [n for n in _variables(nodes) if n not in parsed.params and n != parsed.name]
    if parsed.name in _variables(nodes) or parsed.name in parsed.params:
        raise Unsupported(parsed.name, "a definition that refers to itself is not covered by the rules")
    if len(set(parsed.params)) != len(parsed.params):
        raise Unsupported(parsed.name, "a parameter is named twice")
    ordered = free + list(parsed.params)
    variables = _types(ordered, nodes, given)
    printer = Printer({v["name"]: v["type"] for v in variables}, _number_type(variables, nodes), reading.notes)
    body = printer.show(parsed.body)
    if free:
        reading.notes.append("free names became parameters: " + ", ".join(free))
    binders = _binders(variables)
    declared = lean_name(parsed.name)
    head = f"noncomputable def {declared} {binders}" if binders else f"noncomputable def {declared}"
    return {
        "lean": f"{head} : {printer.number_type} :=\n  {body}", "declaration": "def", "proposition": None,
        "name": declared, "variables": variables, "assumptions": _assumptions(variables),
    }


def _assumptions(variables: list[dict[str, Any]]) -> list[str]:
    return [f"{v['lean']} : {v['type']}" + (f" (guessed: {v['reason']})" if v["guessed"] else "") for v in variables]
