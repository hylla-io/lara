/**
 * The math service's rules for SymPy text, as a pure check here, so the course pass can tell
 * without the service whether an answer it stores will be read. It mirrors
 * services/fundera/src/fundera/parsing.py (_check_tokens, the namespace and auto_symbol):
 *
 * - only numbers, names and the operators + - * / ** ^ ( ) , ! ; no strings, no attribute access,
 *   no brackets, no comparison, no j-numbers (Python's imaginary literals);
 * - a name is ASCII letters, digits and "_" and starts with a letter; a Python keyword, True, False,
 *   None and the parser's own names (Integer, Float, Symbol, Function, factorial2) are refused;
 * - an allowed function's name (sin, log, gamma, …) must be called: alone it is the function
 *   itself, which SymPy cannot multiply, so the service refuses it;
 * - at most one "=" (an equation), and brackets balanced;
 * - a whole number has no leading zero ("035"), which Python does not read.
 *
 * When parsing.py changes, this changes with it: the tests name its cases.
 */

/** parsing.py ALLOWED_FUNCTIONS, with its lower-case aliases. */
export const SERVICE_FUNCTIONS: ReadonlySet<string> = new Set(
  ("sin cos tan cot sec csc asin acos atan acot atan2 sinh cosh tanh coth asinh acosh atanh exp log sqrt cbrt root Abs sign floor ceiling "
    + "factorial binomial gamma beta erf erfc re im arg conjugate Min Max Heaviside DiracDelta besselj bessely zeta polygamma loggamma Mod "
    + "Integral Derivative Sum Product Eq Rational ln abs min max").split(" "),
);
/** parsing.py ALLOWED_CONSTANTS. */
export const SERVICE_CONSTANTS: ReadonlySet<string> = new Set(["pi", "E", "I", "oo", "zoo", "nan", "GoldenRatio", "EulerGamma"]);
/** parsing.py _RESERVED: the parser's names that are not allowed functions. */
export const SERVICE_RESERVED: ReadonlySet<string> = new Set(["Integer", "Float", "Symbol", "Function", "factorial2"]);
/** Python's keywords and soft keywords, and its three named constants. */
const PYTHON_WORDS: ReadonlySet<string> = new Set(
  ("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda "
    + "nonlocal not or pass raise return try while with yield match case type _").split(" "),
);
const OPS = ["**", "+", "-", "*", "/", "^", "(", ")", ",", "!"];
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/u;
/** The service's limit on an expression's length (parsing.py MAX_EXPR_LENGTH). */
export const SERVICE_MAX_LENGTH = 2000;

export type ServiceReading = { ok: true } | { ok: false; why: string };

/** Whether the math service reads this SymPy text as one expression or one equation. */
export function serviceReads(text: string): ServiceReading {
  if (text.trim() === "") return { ok: false, why: "an empty expression" };
  if (text.length > SERVICE_MAX_LENGTH) return { ok: false, why: "longer than the service reads" };
  const sides = text.split(/(?<![<>=!])=(?!=)/u);
  if (sides.length > 2) return { ok: false, why: "more than one =" };
  for (const side of sides) {
    const r = sideReads(side);
    if (!r.ok) return r;
  }
  return { ok: true };
}

function sideReads(text: string): ServiceReading {
  let i = 0;
  let depth = 0;
  let last: { kind: "name"; name: string } | { kind: "other" } | null = null;
  let pendingFunction: string | null = null;
  const callNeeded = (): ServiceReading | null => (pendingFunction !== null ? { ok: false, why: "the function " + pendingFunction + " is not called" } : null);
  let any = false;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/u.test(ch)) {
      i++;
      continue;
    }
    any = true;
    const num = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[jJ]?/u.exec(text.slice(i));
    if (num !== null && /[\d.]/u.test(ch)) {
      if (/[jJ]$/u.test(num[0])) return { ok: false, why: "a Python imaginary number" };
      if (/^0\d/u.test(num[0]) && !/^0+(?:[.eE]|$)/u.test(num[0])) return { ok: false, why: "a whole number with a leading zero" };
      const bad = callNeeded();
      if (bad) return bad;
      i += num[0].length;
      last = { kind: "other" };
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/u.exec(text.slice(i));
    if (name !== null) {
      const n = name[0];
      const bad = callNeeded();
      if (bad) return bad;
      if (PYTHON_WORDS.has(n)) return { ok: false, why: "the name " + n + " is a Python word" };
      if (n.startsWith("_") || SERVICE_RESERVED.has(n) || !IDENTIFIER.test(n)) return { ok: false, why: "the name " + n + " is not allowed" };
      i += n.length;
      if (SERVICE_FUNCTIONS.has(n)) pendingFunction = n;
      last = { kind: "name", name: n };
      continue;
    }
    const op = OPS.find((o) => text.startsWith(o, i));
    if (op === undefined) return { ok: false, why: "the sign " + JSON.stringify(ch) + " is not allowed" };
    if (op === "(") {
      depth++;
      pendingFunction = null;
    } else {
      const bad = callNeeded();
      if (bad) return bad;
      if (op === ")" && --depth < 0) return { ok: false, why: "a ) with no (" };
    }
    i += op.length;
    last = { kind: "other" };
  }
  const bad = callNeeded();
  if (bad) return bad;
  if (!any) return { ok: false, why: "an empty side" };
  if (depth !== 0) return { ok: false, why: "a ( with no )" };
  void last;
  return { ok: true };
}

/**
 * kvot's SymPy text with every Symbol('name') written as a name the service reads: the name
 * itself when it is a plain identifier the service does not give another meaning (a function, a
 * constant, a reserved or Python word); null when one is not, so the answer is not offered for
 * checking. "Symbol('theta')" is "theta", "Symbol('c_1')" is "c_1"; "Symbol('lambda')" and
 * "Symbol('E')" (a variable named E, not Euler's number) have no such name.
 */
export function plainNames(code: string): string | null {
  let failed = false;
  const out = code.replace(/Symbol\('([^']*)'\)/gu, (_m, name: string) => {
    if (!IDENTIFIER.test(name) || PYTHON_WORDS.has(name) || SERVICE_FUNCTIONS.has(name) || SERVICE_CONSTANTS.has(name) || SERVICE_RESERVED.has(name)) failed = true;
    return name;
  });
  return failed ? null : out;
}
