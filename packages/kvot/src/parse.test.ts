import { describe, expect, test } from "bun:test";
import { parse, parseTolerant } from "./parse.ts";
import { bare, ids, must } from "./testing.ts";

const row = (...items: unknown[]) => ({ kind: "row", items });
const id = (name: string) => ({ kind: "ident", name });
const num = (value: string) => ({ kind: "number", value });
const op = (o: string, cls = "bin") => ({ kind: "op", op: o, cls });
const sym = (name: string) => ({ kind: "symbol", name });

describe("parse: the tree for each construct", () => {
  const cases: [string, string, unknown][] = [
    ["number with a decimal point", "3.14", row(num("3.14"))],
    ["juxtaposition", "2xy", row(num("2"), id("x"), id("y"))],
    ["greek and symbols", "\\theta \\phi \\pi \\infty", row(sym("theta"), sym("phi"), sym("pi"), sym("infty"))],
    ["binary and relation operators", "a \\pm b \\cdot c \\times d", row(id("a"), op("\\pm"), id("b"), op("\\cdot"), id("c"), op("\\times"), id("d"))],
    ["relation aliases become canonical", "a \\leq b \\neq c \\geq d \\rightarrow e",
      row(id("a"), op("\\le", "rel"), id("b"), op("\\ne", "rel"), id("c"), op("\\ge", "rel"), id("d"), op("\\to", "rel"), id("e"))],
    ["approx and in", "x \\approx y \\in S", row(id("x"), op("\\approx", "rel"), id("y"), op("\\in", "rel"), id("S"))],
    ["superscript", "x^2", row({ kind: "scripts", base: id("x"), sup: num("2") })],
    ["braced script collapses one item", "x^{2}", row({ kind: "scripts", base: id("x"), sup: num("2") })],
    ["script of several items is a row", "e^{-x}", row({ kind: "scripts", base: id("e"), sup: row(op("-"), id("x")) })],
    ["both scripts in either order", "x^2_i", row({ kind: "scripts", base: id("x"), sub: id("i"), sup: num("2") })],
    ["primes", "f''(x)", row({ kind: "scripts", base: id("f"), primes: 2 }, { kind: "fenced", left: "(", right: ")", sized: false, body: row(id("x")) })],
    ["prime then superscript", "y'^2", row({ kind: "scripts", base: id("y"), sup: num("2"), primes: 1 })],
    ["single digit script takes one digit", "x^23", row({ kind: "scripts", base: id("x"), sup: num("2") }, num("3"))],
    ["frac", "\\frac{a}{b}", row({ kind: "frac", style: "frac", num: id("a"), den: id("b") })],
    ["frac with bare digits", "\\tfrac12", row({ kind: "frac", style: "tfrac", num: num("1"), den: num("2") })],
    ["dfrac", "\\dfrac{1}{x+1}", row({ kind: "frac", style: "dfrac", num: num("1"), den: row(id("x"), op("+"), num("1")) })],
    ["sqrt", "\\sqrt{x}", row({ kind: "sqrt", body: id("x") })],
    ["sqrt with index", "\\sqrt[3]{8}", row({ kind: "sqrt", body: num("8"), index: num("3") })],
    ["sum with limits", "\\sum_{i=1}^{n} i", row({ kind: "bigop", name: "sum", lower: row(id("i"), op("=", "rel"), num("1")), upper: id("n") }, id("i"))],
    ["limits command is dropped", "\\prod\\limits_{k}", row({ kind: "bigop", name: "prod", lower: id("k") })],
    ["integral", "\\int_0^1", row({ kind: "bigop", name: "int", lower: num("0"), upper: num("1") })],
    ["lim", "\\lim_{x \\to 0}", row({ kind: "bigop", name: "lim", lower: row(id("x"), op("\\to", "rel"), num("0")) })],
    ["named function", "\\sin x", row({ kind: "func", name: "sin" }, id("x"))],
    ["function with power", "\\cos^2", row({ kind: "scripts", base: { kind: "func", name: "cos" }, sup: num("2") })],
    ["operatorname", "\\operatorname{sgn} x", row({ kind: "func", name: "sgn", custom: true }, id("x"))],
    ["left right", "\\left[ x \\right)", row({ kind: "fenced", left: "[", right: ")", sized: true, body: row(id("x")) })],
    ["left dot", "\\left. x \\right|", row({ kind: "fenced", left: ".", right: "|", sized: true, body: row(id("x")) })],
    ["brace delimiters", "\\{ x \\}", row({ kind: "fenced", left: "\\{", right: "\\}", sized: false, body: row(id("x")) })],
    ["absolute value", "|x|", row({ kind: "fenced", left: "|", right: "|", sized: false, body: row(id("x")) })],
    ["nested bars", "||x|-1|", row({
      kind: "fenced", left: "|", right: "|", sized: false,
      body: row({ kind: "fenced", left: "|", right: "|", sized: false, body: row(id("x")) }, op("-"), num("1")),
    })],
    ["bars after an operand", "2|x|", row(num("2"), { kind: "fenced", left: "|", right: "|", sized: false, body: row(id("x")) })],
    ["norm", "\\|v\\|", row({ kind: "fenced", left: "\\|", right: "\\|", sized: false, body: row(id("v")) })],
    ["text keeps raw content", "\\text{if {a} b}", row({ kind: "text", text: "if {a} b" })],
    // A case's condition written with its own dollars, as old contest sources set cases: the formula is maths again.
    ["maths inside text", "\\mbox{when $y>-2$.}", row(row({ kind: "text", text: "when ", command: "mbox" }, row(id("y"), op(">", "rel"), op("-"), num("2")), { kind: "text", text: ".", command: "mbox" }))],
    ["an escaped dollar in text stays text", "\\text{about \\$4}", row({ kind: "text", text: "about \\$4" })],
    ["group", "{a}", row({ kind: "group", body: row(id("a")) })],
    ["script with no base", "^2", row({ kind: "scripts", base: { kind: "group", body: row() }, sup: num("2") })],
    ["spacing kept as space nodes", "a\\,b\\quad c", row(id("a"), { kind: "space", command: "\\," }, id("b"), { kind: "space", command: "\\quad" }, id("c"))],
    ["style commands are dropped", "\\displaystyle x", row(id("x"))],
    ["comments are skipped", "x % note\n+ 1", row(id("x"), op("+"), num("1"))],
    ["font styles", "\\mathbf{v}", row({ kind: "styled", font: "mathbf", body: id("v") })],
    ["factorial", "n!", row(id("n"), op("!", "postfix"))],
    ["matrix", "\\begin{pmatrix} a & b \\\\ c & d \\\\ \\end{pmatrix}", row({
      kind: "matrix", env: "pmatrix", rows: [[row(id("a")), row(id("b"))], [row(id("c")), row(id("d"))]],
    })],
    ["aligned", "\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}", row({
      kind: "align", env: "aligned", rows: [[row(id("x")), row(op("=", "rel"), num("1"))], [row(id("y")), row(op("=", "rel"), num("2"))]],
    })],
  ];
  for (const [name, source, expected] of cases) {
    test(name, () => {
      expect(bare(must(source))).toEqual(expected);
    });
  }
});

describe("parse: ids", () => {
  test("every node has a unique id", () => {
    const tree = must("\\frac{\\sqrt{x^2+1}}{\\sum_{i=1}^n i} = \\left| \\begin{matrix} a & b \\end{matrix} \\right|");
    const all = ids(tree);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThan(15);
  });
});

describe("parse: errors carry a position and a plain message", () => {
  const cases: [string, string, string, number, number][] = [
    ["unknown command", "x + \\foo", "unknown command \\foo", 4, 8],
    ["unmatched brace", "a}", "unmatched }", 1, 2],
    ["missing brace", "{a", "missing }", 2, 2],
    ["double superscript", "x^a^b", "double superscript", 3, 5],
    ["missing argument", "\\frac{a}", "missing argument", 8, 8],
    ["missing right", "\\left( a", "missing \\right", 8, 8],
    ["right without left", "a \\right)", "\\right without \\left", 2, 8],
    ["stray ampersand", "a & b", "& outside a matrix or alignment", 2, 3],
    ["stray line break", "a \\\\ b", "line break outside an environment", 2, 4],
    ["missing close paren", "(a", "missing closing delimiter for (", 2, 2],
    ["unknown environment", "\\begin{foo} a \\end{foo}", "unknown environment foo", 0, 23],
    ["mismatched end", "\\begin{matrix} a \\end{pmatrix}", "\\begin{matrix} ended by a different \\end", 0, 30],
    ["missing end", "\\begin{matrix} a", "missing \\end{matrix}", 0, 16],
    ["unexpected character", "a @ b", "unexpected character @", 2, 3],
  ];
  for (const [name, source, message, start, end] of cases) {
    test(name, () => {
      const r = parse(source);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.message).toBe(message);
      expect([r.error.start, r.error.end]).toEqual([start, end]);
    });
  }

  test("line and column count from 1", () => {
    const r = parse("a +\n  \\bad");
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.error.line, r.error.column]).toEqual([2, 3]);
  });
});

describe("parseTolerant: a half-written formula still has a tree", () => {
  test("an unfinished fraction", () => {
    const { tree, errors } = parseTolerant("y = \\frac{a+");
    expect(errors.map((e) => e.message)).toEqual(["missing }", "missing argument"]);
    const frac = tree.items[2];
    expect(frac?.kind).toBe("frac");
    if (frac?.kind !== "frac") return;
    expect(bare(frac.num)).toEqual(row(id("a"), op("+"), { kind: "error", message: "missing }", source: "", start: 12, end: 12 }));
    expect(frac.den.kind).toBe("error");
  });

  test("errors sit in place and the rest still parses", () => {
    const { tree, errors } = parseTolerant("\\foo x + \\frac{1}{2}");
    expect(errors).toHaveLength(1);
    expect(tree.items.map((n) => n.kind)).toEqual(["error", "ident", "op", "frac"]);
  });

  test("an open bracket inside a group ends at the group's close", () => {
    const { tree, errors } = parseTolerant("{(a} + b");
    expect(errors.map((e) => e.message)).toEqual(["missing closing delimiter for ("]);
    expect(tree.items.map((n) => n.kind)).toEqual(["group", "op", "ident"]);
  });

  test("an environment that fails as a whole reports one error, not the ones inside it", () => {
    const { tree, errors } = parseTolerant("\\begin{matrix} \\foo & a");
    expect(errors.map((e) => e.message)).toEqual(["missing \\end{matrix}"]);
    expect(tree.items.map((n) => n.kind)).toEqual(["error"]);
  });

  test("a clean formula has no errors", () => {
    expect(parseTolerant("x^2 + y^2 = r^2").errors).toEqual([]);
  });
});
