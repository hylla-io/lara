/** The tree as SymPy source, for the part of math where that reading is well defined. */
import { isGreek } from "./symbols.ts";
import type { BigOpNode, FracNode, FuncNode, MathNode, MatrixNode, RowNode, ScriptsNode } from "./tree.ts";

export type SympyResult =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly reason: string; readonly nodeId?: string };

export interface SympyOptions {
  /** "euler": a lone e (or \\mathrm{e}) is Euler's number E. Default "symbol". */
  readonly e?: "euler" | "symbol";
  /** "imaginary": a lone i is the imaginary unit I, unless a sum, product, limit or integral binds i. Default "symbol". */
  readonly i?: "imaginary" | "symbol";
  /** Names read as functions: f(x) becomes Function('f')(x), and f'(x) a derivative. Names match letters, Greek names or x_1 forms. */
  readonly functions?: readonly string[];
}

/** The options as the translation reads them, with the names bound by an enclosing sum, limit or integral. */
interface Ctx {
  readonly e: boolean;
  readonly i: boolean;
  readonly functions: ReadonlySet<string>;
  readonly bound: ReadonlySet<string>;
}

const bind = (c: Ctx, name: string): Ctx => ({ ...c, bound: new Set([...c.bound, name]) });

/**
 * SymPy source such as "Eq(x**2, 1)", or why the tree has no single SymPy reading. \\frac{d}{dx} f, \\frac{dy}{dx},
 * their higher orders and partial forms are derivatives; a cases environment is a Piecewise.
 */
export function toSympy(tree: MathNode, options: SympyOptions = {}): SympyResult {
  const ctx: Ctx = {
    e: options.e === "euler",
    i: options.i === "imaginary",
    functions: new Set(options.functions ?? []),
    bound: new Set(),
  };
  try {
    return { ok: true, code: relation(itemsOf(tree), ctx) };
  } catch (e) {
    if (e instanceof NotExpressible) return { ok: false, reason: e.message, ...(e.nodeId ? { nodeId: e.nodeId } : {}) };
    throw e;
  }
}

class NotExpressible extends Error {
  constructor(message: string, readonly nodeId?: string) {
    super(message);
  }
}

function fail(message: string, node?: MathNode): never {
  throw new NotExpressible(message, node?.id);
}

/** Precedence: 1 sum, 2 product or unary minus, 3 power, 4 atom. */
interface Expr { readonly code: string; readonly prec: number }
const atom = (code: string): Expr => ({ code, prec: 4 });
const wrap = (e: Expr, min: number): string => (e.prec < min ? "(" + e.code + ")" : e.code);

function itemsOf(node: MathNode): MathNode[] {
  const raw = node.kind === "row" ? node.items : node.kind === "group" ? node.body.items : [node];
  return raw.filter((n) => n.kind !== "space");
}

const RELATIONS: Record<string, string> = { "=": "Eq", "<": "Lt", ">": "Gt", "\\le": "Le", "\\ge": "Ge", "\\ne": "Ne" };

const BAR_REASONS: Record<string, string> = {
  set: "a set builder has no SymPy form",
  given: "a conditional bar has no SymPy form",
  divides: "divides has no SymPy form here",
};

/** A separating bar has no expression form; say which reading it had. */
function noBars(items: readonly MathNode[]): void {
  const bar = items.find((n) => n.kind === "op" && n.op === "\\mid");
  if (bar?.kind === "op") fail(BAR_REASONS[bar.role ?? "divides"] ?? "divides has no SymPy form here", bar);
}

function relation(items: MathNode[], c: Ctx): string {
  noBars(items);
  const at = items.flatMap((n, i) => (n.kind === "op" && n.cls === "rel" ? [i] : []));
  if (at.length === 0) return sum(items, c).code;
  const i = at[0] ?? 0;
  const op = items[i];
  if (at.length > 1) fail("a chain of relations has no single SymPy form", items[at[1] ?? 0]);
  if (op?.kind !== "op") return fail("internal: relation expected");
  const fn = RELATIONS[op.op];
  if (!fn) fail("the relation " + op.op + " has no SymPy form", op);
  return fn + "(" + sum(items.slice(0, i), c).code + ", " + sum(items.slice(i + 1), c).code + ")";
}

function sum(items: MathNode[], ctx: Ctx): Expr {
  noBars(items);
  const c = new Cursor(items, ctx);
  if (c.done()) fail("an empty expression");
  const e = c.sum();
  const rest = c.peek();
  if (rest) fail("unexpected " + describe(rest), rest);
  return e;
}

function describe(n: MathNode): string {
  return n.kind === "op" ? "operator " + n.op : n.kind;
}

const isOp = (n: MathNode | undefined, ...ops: string[]): boolean => n?.kind === "op" && ops.includes(n.op);
const isMulOp = (n: MathNode | undefined): boolean => isOp(n, "\\cdot", "\\times", "*", "/", "\\div");
/** Can start a factor that multiplies by juxtaposition. */
const startsFactor = (n: MathNode | undefined): boolean => n !== undefined && n.kind !== "op";

const PYTHON_CLASH = new Set(["E", "I", "N", "O", "Q", "S"]);
const SYMPY_FUNCS: Record<string, string> = {
  sin: "sin", cos: "cos", tan: "tan", cot: "cot", sec: "sec", csc: "csc", arcsin: "asin", arccos: "acos",
  arctan: "atan", sinh: "sinh", cosh: "cosh", tanh: "tanh", coth: "coth", ln: "log", log: "log", exp: "exp",
  max: "Max", min: "Min", gcd: "gcd",
};

function symbolCode(name: string): string {
  return PYTHON_CLASH.has(name) || isGreek(name) || name.includes("_") ? "Symbol('" + name + "')" : name;
}

/** A plain name as code: e and i follow the options unless bound. */
function nameCode(name: string, c: Ctx): string {
  if (!c.bound.has(name)) {
    if (name === "e" && c.e) return "E";
    if (name === "i" && c.i) return "I";
  }
  return symbolCode(name);
}

const SETS: Record<string, string> = { R: "S.Reals", Z: "S.Integers", N: "S.Naturals0", Q: "S.Rationals", C: "S.Complexes" };

/** The d of a derivative, with its order: d, \\mathrm{d}, \\partial, or one of those to a whole power. */
function differential(n: MathNode | undefined): { partial: boolean; order: number } | undefined {
  if (!n) return undefined;
  if (n.kind === "ident" && n.name === "d") return { partial: false, order: 1 };
  if (n.kind === "styled" && n.font === "mathrm" && n.body.kind === "ident" && n.body.name === "d") return { partial: false, order: 1 };
  if (n.kind === "symbol" && n.name === "partial") return { partial: true, order: 1 };
  if (n.kind === "scripts" && n.sup && !n.sub && !n.primes) {
    const base = differential(n.base);
    const power = wholeNumber(n.sup);
    if (base && power !== undefined && base.order === 1) return { partial: base.partial, order: power };
  }
  return undefined;
}

function wholeNumber(n: MathNode): number | undefined {
  const items = itemsOf(n);
  const only = items[0];
  return items.length === 1 && only?.kind === "number" && /^[1-9][0-9]?$/.test(only.value) ? Number(only.value) : undefined;
}

/** The variables below a derivative's bar, each with its power: dx^2 or \\partial x \\partial y. */
function differentialVariables(den: MathNode, partial: boolean): { name: string; order: number }[] | undefined {
  const items = itemsOf(den);
  if (items.length === 0 || items.length % 2 !== 0) return undefined;
  const out: { name: string; order: number }[] = [];
  for (let k = 0; k < items.length; k += 2) {
    const d = differential(items[k]);
    if (!d || d.order !== 1 || d.partial !== partial) return undefined;
    const v = items[k + 1];
    if (!v) return undefined;
    const direct = plainName(v);
    if (direct !== undefined) out.push({ name: direct, order: 1 });
    else if (v.kind === "scripts" && v.sup && !v.sub && !v.primes) {
      const name = plainName(v.base);
      const power = wholeNumber(v.sup);
      if (name === undefined || power === undefined) return undefined;
      out.push({ name, order: power });
    } else return undefined;
  }
  return partial || out.length === 1 ? out : undefined;
}

function derivativeVars(vars: readonly { name: string; order: number }[], c: Ctx): string {
  return vars.map((v) => (v.order === 1 ? nameCode(v.name, c) : "(" + nameCode(v.name, c) + ", " + v.order + ")")).join(", ");
}

/** A plain name: a letter, a Greek letter, or one of those with a simple subscript. */
function plainName(n: MathNode): string | undefined {
  if (n.kind === "ident") return n.name;
  if (n.kind === "symbol" && isGreek(n.name) && n.name !== "pi") return n.name;
  if (n.kind === "styled" && n.font === "mathrm") return plainName(n.body);
  if (n.kind === "scripts" && n.sub && !n.sup && !n.primes) {
    const base = plainName(n.base);
    const sub = subscriptText(n.sub);
    if (base !== undefined && sub !== undefined) return base + "_" + sub;
  }
  return undefined;
}

function subscriptText(n: MathNode): string | undefined {
  const parts = itemsOf(n).map((p) => (p.kind === "number" ? p.value : p.kind === "ident" ? p.name : undefined));
  if (parts.length === 0 || parts.some((p) => p === undefined || p.includes("."))) return undefined;
  return parts.join("");
}

class Cursor {
  private i = 0;
  constructor(private readonly items: MathNode[], private c: Ctx) {}

  /** Read with a name bound, as the body of a sum or limit. */
  private boundTo<T>(name: string, read: () => T): T {
    const outer = this.c;
    this.c = bind(outer, name);
    try {
      return read();
    } finally {
      this.c = outer;
    }
  }

  done(): boolean {
    return this.i >= this.items.length;
  }
  peek(): MathNode | undefined {
    return this.items[this.i];
  }
  take(): MathNode | undefined {
    return this.items[this.i++];
  }

  sum(): Expr {
    let left = this.term();
    for (;;) {
      const t = this.peek();
      if (isOp(t, "+", "-")) {
        this.take();
        const right = this.term();
        left = t?.kind === "op" && t.op === "+"
          ? { code: left.code + " + " + wrap(right, 1), prec: 1 }
          : { code: left.code + " - " + wrap(right, 2), prec: 1 };
      } else if (isOp(t, "\\pm", "\\mp")) {
        fail("± has no single value", t);
      } else return left;
    }
  }

  term(): Expr {
    let left = this.unary();
    for (;;) {
      const t = this.peek();
      if (isMulOp(t)) {
        this.take();
        const right = this.unary();
        const div = isOp(t, "/", "\\div");
        left = { code: wrap(left, 2) + (div ? "/" : "*") + wrap(right, div ? 3 : 2), prec: 2 };
      } else if (startsFactor(t)) {
        const right = this.unary();
        left = { code: wrap(left, 2) + "*" + wrap(right, 2), prec: 2 };
      } else return left;
    }
  }

  unary(): Expr {
    const t = this.peek();
    if (isOp(t, "-")) {
      this.take();
      return { code: "-" + wrap(this.unary(), 2), prec: 2 };
    }
    if (isOp(t, "+")) {
      this.take();
      return this.unary();
    }
    let e = this.primary();
    while (isOp(this.peek(), "!")) {
      this.take();
      e = atom("factorial(" + e.code + ")");
    }
    return e;
  }

  primary(): Expr {
    const n = this.take();
    if (!n) return fail("an operand is missing");
    switch (n.kind) {
      case "number": return atom(n.value);
      case "ident": return this.applied(n.name) ?? atom(nameCode(n.name, this.c));
      case "symbol":
        if (n.name === "pi") return atom("pi");
        if (n.name === "infty") return atom("oo");
        if (isGreek(n.name)) return this.applied(n.name) ?? atom(symbolCode(n.name));
        return fail("the symbol \\" + n.name + " has no SymPy form", n);
      case "group": case "row": return atom("(" + sum(itemsOf(n), this.c).code + ")");
      case "styled": {
        if (n.font === "mathbb" && n.body.kind === "ident") {
          const set = SETS[n.body.name];
          if (set) return atom(set);
        }
        const name = n.font === "mathrm" ? plainName(n) : undefined;
        return name !== undefined ? atom(nameCode(name, this.c)) : fail("styled text has no SymPy form", n);
      }
      case "frac": return this.derivative(n) ?? { code: wrap(sum(itemsOf(n.num), this.c), 2) + "/" + wrap(sum(itemsOf(n.den), this.c), 3), prec: 2 };
      case "sqrt":
        return atom(n.index ? "root(" + sum(itemsOf(n.body), this.c).code + ", " + sum(itemsOf(n.index), this.c).code + ")" : "sqrt(" + sum(itemsOf(n.body), this.c).code + ")");
      case "fenced": return fenced(n.left, n.right, n.body, n, this.c);
      case "scripts": return this.scripts(n);
      case "func": return this.func(n, undefined, undefined);
      case "bigop": return this.bigop(n);
      case "matrix":
        if (n.env === "vmatrix" || n.env === "Vmatrix") return fail("a determinant bar matrix is ambiguous", n);
        if (n.env === "cases") return atom(this.piecewise(n));
        return atom("Matrix([" + n.rows.map((r) => "[" + r.map((c) => sum(itemsOf(c), this.c).code).join(", ") + "]").join(", ") + "])");
      default: return fail("this " + n.kind + " node has no SymPy form", n);
    }
  }

  /** name(args) when name is a declared function and a parenthesised group follows. */
  private applied(name: string): Expr | undefined {
    const next = this.peek();
    if (!this.c.functions.has(name) || next?.kind !== "fenced" || next.left !== "(" || next.right !== ")") return undefined;
    this.take();
    return atom("Function('" + name + "')(" + argList(next.body, this.c) + ")");
  }

  /** f'(x) for a declared function of one plain variable: Derivative(Function('f')(x), x). */
  private primed(n: ScriptsNode): Expr | undefined {
    const name = n.sub || n.sup ? undefined : plainName(n.base);
    const next = this.peek();
    if (name === undefined || !this.c.functions.has(name) || next?.kind !== "fenced" || next.left !== "(" || next.right !== ")") return undefined;
    const args = itemsOf(next.body);
    const v = args.length === 1 && args[0] ? plainName(args[0]) : undefined;
    if (v === undefined) return undefined;
    this.take();
    const order = n.primes ?? 1;
    const call = "Function('" + name + "')(" + nameCode(v, this.c) + ")";
    return atom("Derivative(" + call + ", " + derivativeVars([{ name: v, order }], this.c) + ")");
  }

  /** \\frac{d}{dx} f, \\frac{dy}{dx}, \\frac{d^2 y}{dx^2}, \\frac{\\partial^2 f}{\\partial x \\partial y}; undefined when the fraction is not one. */
  private derivative(n: FracNode): Expr | undefined {
    const top = itemsOf(n.num);
    const d = differential(top[0]);
    if (!d) return undefined;
    const vars = differentialVariables(n.den, d.partial);
    if (!vars) return undefined;
    if (vars.reduce((acc, v) => acc + v.order, 0) !== d.order) return fail("the orders of d above and below do not match", n);
    const rest = top.slice(1);
    let target: string;
    if (rest.length > 0) target = sum(rest, this.c).code;
    else {
      if (this.done() || !startsFactor(this.peek())) return fail("a derivative needs something to act on", n);
      target = this.term().code;
    }
    return atom("Derivative(" + target + ", " + derivativeVars(vars, this.c) + ")");
  }

  /** Rows of value & condition; a condition of "otherwise" or "else" text, or none after such text, is True. */
  private piecewise(n: MatrixNode): string {
    const pieces = n.rows.map((r) => {
      const [value, condition] = r;
      if (r.length !== 2 || !value || !condition) return fail("each case needs a value and a condition", n);
      const valueItems = itemsOf(value);
      while (isOp(valueItems.at(-1), ",", ";")) valueItems.pop();
      let cond = itemsOf(condition);
      const words = cond.filter((x) => x.kind === "text").map((x) => (x.kind === "text" ? x.text.trim().toLowerCase() : ""));
      cond = cond.filter((x) => x.kind !== "text");
      let code: string;
      if (cond.length === 0 && words.some((w) => w === "otherwise" || w === "else")) code = "True";
      else {
        if (!cond.some((x) => x.kind === "op" && x.cls === "rel")) return fail("a case condition must be a relation", condition);
        code = relation(cond, this.c);
      }
      return "(" + sum(valueItems, this.c).code + ", " + code + ")";
    });
    return "Piecewise(" + pieces.join(", ") + ")";
  }

  private scripts(n: ScriptsNode): Expr {
    if (n.primes) return this.primed(n) ?? fail("a prime has no single SymPy reading", n);
    if (n.base.kind === "func") return this.func(n.base, n.sub, n.sup);
    const name = n.sup ? undefined : plainName(n);
    if (name !== undefined) return this.applied(name) ?? atom(nameCode(name, this.c));
    let base: Expr;
    if (n.sub) {
      const subName = plainName({ kind: "scripts", base: n.base, sub: n.sub });
      if (subName === undefined) return fail("this subscript has no SymPy form", n);
      base = atom(nameCode(subName, this.c));
    } else {
      base = new Cursor([n.base], this.c).primary();
    }
    if (!n.sup) return base;
    return { code: wrap(base, 4) + "**" + wrap(sum(itemsOf(n.sup), this.c), 4), prec: 3 };
  }

  /** The argument of a function: a parenthesised group, or the factors that follow it. */
  private argument(fn: MathNode): string {
    const t = this.peek();
    if (t?.kind === "fenced" && t.left === "(" && t.right === ")") {
      this.take();
      return argList(t.body, this.c);
    }
    const parts: Expr[] = [];
    for (let p = this.peek(); p && startsFactor(p) && p.kind !== "func" && p.kind !== "bigop"; p = this.peek()) {
      parts.push(this.primary());
    }
    if (parts.length === 0) fail("a function needs an argument", fn);
    return parts.length === 1 ? (parts[0]?.code ?? "") : parts.map((p) => wrap(p, 2)).join("*");
  }

  private func(f: FuncNode, sub: MathNode | undefined, sup: MathNode | undefined): Expr {
    const name = f.custom ? undefined : SYMPY_FUNCS[f.name];
    if (!name) return fail("the function " + f.name + " has no SymPy form", f);
    if (sub && f.name !== "log") fail("a subscript on " + f.name + " has no SymPy form", sub);
    const power = sup ? sum(itemsOf(sup), this.c) : undefined;
    if (power && power.code === "-1") fail("a power of -1 on a function may mean its inverse", sup);
    const arg = this.argument(f);
    const call = atom(name + "(" + arg + (sub ? ", " + sum(itemsOf(sub), this.c).code : "") + ")");
    return power ? { code: call.code + "**" + wrap(power, 4), prec: 3 } : call;
  }

  private bigop(n: BigOpNode): Expr {
    if (n.name === "sum" || n.name === "prod") {
      if (!n.lower || !n.upper) return fail("a sum or product needs both bounds", n);
      const lower = itemsOf(n.lower);
      const v = lower[0];
      const name = v ? plainName(v) : undefined;
      if (name === undefined || !isOp(lower[1], "=")) return fail("the lower bound must read i = start", n.lower);
      const body = this.boundTo(name, () => this.term());
      const fn = n.name === "sum" ? "Sum" : "Product";
      return atom(fn + "(" + body.code + ", (" + symbolCode(name) + ", " + sum(lower.slice(2), this.c).code + ", " + sum(itemsOf(n.upper), this.c).code + "))");
    }
    if (n.name === "int") return this.integral(n);
    if (n.name === "lim") {
      if (!n.lower) return fail("a limit needs x \\to a below it", n);
      const lower = itemsOf(n.lower);
      const v = lower[0];
      const name = v ? plainName(v) : undefined;
      if (name === undefined || !isOp(lower[1], "\\to")) return fail("the limit must read x \\to a", n.lower);
      let target = lower.slice(2);
      let dir = "";
      const last = target.at(-1);
      if (target.length === 1 && last?.kind === "scripts" && last.sup && !last.sub && itemsOf(last.sup).length === 1 && isOp(itemsOf(last.sup)[0], "+", "-")) {
        const side = itemsOf(last.sup)[0];
        dir = side?.kind === "op" ? ", '" + side.op + "'" : "";
        target = [last.base];
      }
      const body = this.boundTo(name, () => this.term());
      return atom("Limit(" + body.code + ", " + symbolCode(name) + ", " + sum(target, this.c).code + dir + ")");
    }
    return fail("\\" + n.name + " has no SymPy form here", n);
  }

  private integral(n: BigOpNode): Expr {
    if (!!n.lower !== !!n.upper) fail("an integral needs both bounds or none", n);
    let end = -1;
    let variable: string | undefined;
    for (let k = this.i; k < this.items.length - 1; k++) {
      const d = this.items[k];
      const isD = d?.kind === "ident" ? d.name === "d" : d?.kind === "styled" && d.font === "mathrm" && plainName(d.body) === "d";
      const next = this.items[k + 1];
      const v = next ? plainName(next) : undefined;
      if (isD && v !== undefined) {
        end = k;
        variable = v;
        break;
      }
    }
    if (variable === undefined) return fail("an integral needs a differential such as dx", n);
    const body = this.items.slice(this.i, end);
    this.i = end + 2;
    const v = variable;
    const integrand = body.length === 0 ? "1" : this.boundTo(v, () => sum(body, this.c).code);
    const bounds = n.lower && n.upper ? ", (" + symbolCode(variable) + ", " + sum(itemsOf(n.lower), this.c).code + ", " + sum(itemsOf(n.upper), this.c).code + ")" : ", " + symbolCode(variable);
    return atom("Integral(" + integrand + bounds + ")");
  }
}

function argList(body: RowNode, c: Ctx): string {
  const parts: MathNode[][] = [[]];
  for (const it of itemsOf(body)) {
    if (isOp(it, ",")) parts.push([]);
    else parts.at(-1)?.push(it);
  }
  return parts.map((p) => sum(p, c).code).join(", ");
}

function fenced(left: string, right: string, body: RowNode, n: MathNode, c: Ctx): Expr {
  const inner = itemsOf(body);
  noBars(inner);
  if (inner.some((x) => isOp(x, ",", ";"))) fail("a tuple or interval has no single SymPy reading", n);
  const pair = left + right;
  if (pair === "()" || pair === "[]") return atom("(" + sum(inner, c).code + ")");
  if (pair === "||") return atom("Abs(" + sum(inner, c).code + ")");
  if (pair === "\\lfloor\\rfloor") return atom("floor(" + sum(inner, c).code + ")");
  if (pair === "\\lceil\\rceil") return atom("ceiling(" + sum(inner, c).code + ")");
  return fail("the delimiters " + left + " " + right + " have no SymPy form", n);
}
