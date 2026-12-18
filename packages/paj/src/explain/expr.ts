/**
 * A formula written in LaTeX, read by kvot, as a function of named variables. The same text is the label on the
 * stage and the curve under it, so they never disagree. Only arithmetic and the usual functions are read; anything
 * else is refused with its reason, never guessed.
 */
import { parse, toSpeech, type MathNode } from "kvot";
import { fail } from "./check.ts";

/** Variable values by name, such as { x: 1.5 }. */
export type Env = Readonly<Record<string, number>>;

export interface Formula {
  readonly tex: string;
  readonly tree: MathNode;
  /** The value at env; NaN where the formula is undefined, as 1/0 or ln of a negative. */
  at(env: Env): number;
  /** Plain words for the formula, for narration. */
  readonly words: string;
}

type Fn = (env: Env) => number;

const FUNCS: Readonly<Record<string, (v: number) => number>> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sec: (v) => 1 / Math.cos(v),
  csc: (v) => 1 / Math.sin(v),
  cot: (v) => 1 / Math.tan(v),
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
};

const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI };

const TIMES = new Set(["\\cdot", "\\times", "*"]);

/** Reads a row of nodes by precedence: sums of products of signed powers; side by side means times. */
function readRow(items: readonly MathNode[], vars: readonly string[], path: string): Fn {
  let i = 0;
  const peekOp = (): string | null => {
    const n = items[i];
    return n !== undefined && n.kind === "op" ? n.op : null;
  };
  const sum = (): Fn => {
    let left = product();
    for (;;) {
      const op = peekOp();
      if (op !== "+" && op !== "-") return left;
      i += 1;
      const right = product();
      const l = left;
      left = op === "+" ? (e) => l(e) + right(e) : (e) => l(e) - right(e);
    }
  };
  const product = (): Fn => {
    let left = signed();
    for (;;) {
      const op = peekOp();
      const n = items[i];
      if (n === undefined) return left;
      const l = left;
      if (op !== null && TIMES.has(op)) {
        i += 1;
        const right = signed();
        left = (e) => l(e) * right(e);
      } else if (op === "/") {
        i += 1;
        const right = signed();
        left = (e) => l(e) / right(e);
      } else if (op === null) {
        const right = atom();
        left = (e) => l(e) * right(e);
      } else return left;
    }
  };
  const signed = (): Fn => {
    const op = peekOp();
    if (op === "-") {
      i += 1;
      const inner = signed();
      return (e) => -inner(e);
    }
    if (op === "+") {
      i += 1;
      return signed();
    }
    return atom();
  };
  const atom = (): Fn => {
    const n = items[i];
    if (n === undefined) fail(path, "a term is missing at the end");
    i += 1;
    if (n.kind === "op") fail(path, "the operator " + n.op + " is not read here");
    // A function takes the next term as its argument, as in \sin(x) or \sin x.
    if (n.kind === "func" || (n.kind === "scripts" && n.base.kind === "func")) {
      const f = n.kind === "func" ? n : n.base;
      if (f.kind !== "func") fail(path, "unreachable");
      const g = FUNCS[f.name];
      if (g === undefined) fail(path, "the function \\" + f.name + " is not read; known: " + Object.keys(FUNCS).join(", "));
      const power = n.kind === "scripts" && n.sup !== undefined ? read(n.sup, vars, path) : null;
      if (n.kind === "scripts" && n.sub !== undefined) fail(path, "a function with a subscript is not read");
      const arg = signed();
      return power === null ? (e) => g(arg(e)) : (e) => g(arg(e)) ** power(e);
    }
    return read(n, vars, path);
  };
  const out = sum();
  const rest = items[i];
  if (rest !== undefined) fail(path, rest.kind === "op" ? "the operator " + rest.op + " is not read in a formula to plot" : "could not read the formula past part " + (i + 1));
  return out;
}

function read(n: MathNode, vars: readonly string[], path: string): Fn {
  switch (n.kind) {
    case "row":
      if (n.items.length === 0) fail(path, "the formula is empty");
      return readRow(n.items, vars, path);
    case "group":
      return read(n.body, vars, path);
    case "number": {
      const v = Number(n.value);
      if (!Number.isFinite(v)) fail(path, "cannot read the number " + n.value);
      return () => v;
    }
    case "ident":
      if (vars.includes(n.name)) return (e) => e[n.name] ?? Number.NaN;
      if (n.name === "e") return () => Math.E;
      return fail(path, "unknown letter " + n.name + "; this formula may use " + (vars.length === 0 ? "no letters" : vars.join(", ")));
    case "symbol":
      if (vars.includes(n.name)) return (e) => e[n.name] ?? Number.NaN;
      if (CONSTANTS[n.name] !== undefined) {
        const v = CONSTANTS[n.name] ?? 0;
        return () => v;
      }
      return fail(path, "unknown symbol \\" + n.name);
    case "scripts": {
      if (n.sub !== undefined || n.primes !== undefined) fail(path, "subscripts and primes are not read in a formula to plot");
      const base = read(n.base, vars, path);
      if (n.sup === undefined) return base;
      const sup = read(n.sup, vars, path);
      return (e) => base(e) ** sup(e);
    }
    case "frac": {
      const num = read(n.num, vars, path);
      const den = read(n.den, vars, path);
      return (e) => num(e) / den(e);
    }
    case "sqrt": {
      const body = read(n.body, vars, path);
      if (n.index === undefined) return (e) => Math.sqrt(body(e));
      const k = read(n.index, vars, path);
      // An odd root of a negative number is real.
      return (e) => {
        const b = body(e);
        const r = k(e);
        return b < 0 && Number.isInteger(r) && r % 2 === 1 ? -((-b) ** (1 / r)) : b ** (1 / r);
      };
    }
    case "fenced": {
      const body = read(n.body, vars, path);
      if (n.left === "|" && n.right === "|") return (e) => Math.abs(body(e));
      if ((n.left === "(" && n.right === ")") || (n.left === "[" && n.right === "]")) return body;
      return fail(path, "the brackets " + n.left + " " + n.right + " are not read");
    }
    case "styled":
      if (n.font === "mathrm" || n.font === "mathit") return read(n.body, vars, path);
      return fail(path, "\\" + n.font + " is not read in a formula to plot");
    case "error":
      return fail(path, n.message);
    default:
      return fail(path, "a " + n.kind + " is not read in a formula to plot");
  }
}

/** The formula tex as a function of vars; throws an ExplainError at path when it cannot be read. */
export function formula(tex: string, vars: readonly string[], path: string): Formula {
  const parsed = parse(tex);
  if (!parsed.ok) fail(path, parsed.error.message);
  const f = read(parsed.tree, vars, path);
  return { tex, tree: parsed.tree, at: (env) => {
    const v = f(env);
    return Number.isFinite(v) ? v : Number.NaN;
  }, words: toSpeech(parsed.tree) };
}

/** True when tex parses with no error. */
export function texReads(tex: string): string | null {
  const parsed = parse(tex);
  return parsed.ok ? null : parsed.error.message;
}

/** Plain words for any tex, for a default sentence. */
export function texWords(tex: string): string {
  const parsed = parse(tex);
  return parsed.ok ? toSpeech(parsed.tree) : tex;
}
