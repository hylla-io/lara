import { describe, expect, test } from "bun:test";
import { parse, parseTolerant } from "./parse.ts";
import { serialise, serialiseMetered, type StepMeter } from "./serialise.ts";
import { equalShape } from "./shape.ts";
import type { MathNode } from "./tree.ts";

/** A small seeded generator, so a failing case can be found again. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every bar spelling, every container and the error form, so bar readings meet errors and each other. */
const TOKENS = [
  "x", "1", "2", "a", "b", "P", "+", "-", "!", ",", ":", "^", "_", "'", "{", "}", "(", ")", "[", "]", ".", " ", "&", "\\\\",
  "|", "|", "\\|", "\\vert", "\\Vert", "\\lvert", "\\rvert", "\\lVert", "\\rVert", "\\mid", "\\{", "\\}", "\\in",
  "\\frac", "\\sqrt", "\\left", "\\right", "\\middle", "\\sum", "\\sum_{d|n}", "\\text{", "\\operatorname{", "\\mathbb{R}",
  "\\begin{matrix}", "\\end{matrix}", "\\begin{cases}", "\\end{cases}", "\\begin{array}{c", "\\end{array}", "\\kvoterror",
];

const TRUSTED = { trusted: true } as const;
const messages = (errors: readonly { message: string }[]): string => errors.map((e) => e.message).sort().join("\n");

/** Why one source does not survive parse, serialise, trusted parse; undefined when it does. */
function unstable(source: string): string | undefined {
  const first = parseTolerant(source);
  const text = serialise(first.tree);
  const again = parseTolerant(text, TRUSTED);
  if (!equalShape(again.tree, first.tree)) return "shape changed";
  if (messages(again.errors) !== messages(first.errors)) return "errors changed";
  if (serialise(again.tree) !== text) return "text changed";
  return undefined;
}

describe("parse(serialise(tree)) keeps shape, errors and text", () => {
  /** 20,000 seeded token strings in all, in four runs of 5,000, each with its own seed. */
  for (const seed of [20261218, 20261219, 20261220, 20261221]) {
    test("5,000 seeded token strings from seed " + seed + ", none unstable", () => {
      fuzz(seed, 5000);
    });
  }

  function fuzz(seed: number, count: number): void {
    const next = mulberry32(seed);
    const bad: string[] = [];
    for (let k = 0; k < count; k++) {
      let source = "";
      const n = 1 + Math.floor(next() * 16);
      for (let j = 0; j < n; j++) source += TOKENS[Math.floor(next() * TOKENS.length)] ?? "";
      const why = unstable(source);
      if (why !== undefined) bad.push(why + ": " + JSON.stringify(source));
    }
    expect(bad.slice(0, 5)).toEqual([]);
  }

  const cases: readonly string[] = [
    "\\|x\\lvert 1 \\rvert", "\\lvert\\rVert+", "x\\lvert y |", "\\lVert a | b", "2|x|", "|x||y|", "P|\\lVert\\rvert|",
    "\\vert |aP \\vert ||", ")&\\vert\\rVert^\\rvert", "\\}&\\lvert\\rVert\\vert.\\vert\\rvert\\lvert)",
  ];
  for (const source of cases) {
    test(source, () => {
      expect(unstable(source)).toBeUndefined();
    });
  }

  test("\\lvert and \\rvert are written back as written", () => {
    expect(serialise(parseTolerant("\\|x\\lvert 1 \\rvert").tree)).toBe("\\|x\\lvert1\\rvert\\kvoterror{missing closing \\\\|}{}");
    expect(serialise(parseTolerant("\\lvert x \\rvert").tree)).toBe("\\lvert x\\rvert");
    expect(serialise(parseTolerant("|x|").tree)).toBe("|x|");
  });
});

describe("typed input cannot write an error node", () => {
  test("\\kvoterror is an unknown command in a parse that is not trusted", () => {
    const { tree, errors } = parseTolerant("a + \\kvoterror{fake}{b}");
    expect(errors.map((e) => e.message)).toEqual(["unknown command \\kvoterror"]);
    const messagesInTree = tree.items.flatMap((n) => (n.kind === "error" ? [n.message] : []));
    expect(messagesInTree).toEqual(["unknown command \\kvoterror"]);
    const strict = parse("\\kvoterror{fake}{b}");
    expect(strict.ok ? "" : strict.error.message).toBe("unknown command \\kvoterror");
  });

  test("a written missing-closer error cannot close a container", () => {
    const source = "{a \\kvoterror{missing \\}}{} b}";
    const { tree, errors } = parseTolerant(source);
    expect(errors.map((e) => e.message)).toEqual(["unknown command \\kvoterror", "unmatched \\}"]);
    const group = tree.items[0];
    expect(tree.items).toHaveLength(1);
    expect(group?.kind === "group" ? group.body.items.at(-1) : undefined).toMatchObject({ kind: "ident", name: "b" });
    expect(parseTolerant(source, TRUSTED).errors.map((e) => e.message)).toContain("missing }");
  });

  test("the trusted parse reads the form, and typed \\kvoterror survives a round trip as what it was", () => {
    expect(parseTolerant("\\kvoterror{fake}{b}", TRUSTED).errors.map((e) => e.message)).toEqual(["fake"]);
    expect(unstable("a + \\kvoterror{fake}{b}")).toBeUndefined();
  });
});

describe("serialise does linear work", () => {
  /** Steps per input character for a source n long; the bound holds for every n, so the work grows linearly. */
  function stepsPerChar(source: string): number {
    const meter: StepMeter = { steps: 0 };
    serialiseMetered(parseTolerant(source).tree, meter);
    return meter.steps / source.length;
  }

  const shapes: [string, (n: number) => string][] = [
    ["a chain of carets", (n) => "x" + "^".repeat(n)],
    ["a chain of subscripts", (n) => "x" + "_".repeat(n)],
    ["a run of letters", (n) => "x".repeat(n)],
    ["a run of commands", (n) => "\\alpha".repeat(n)],
    ["a run of numbers", (n) => "1 ".repeat(n)],
    ["a run of bars", (n) => "|a|".repeat(n)],
  ];
  for (const [name, make] of shapes) {
    test(name, () => {
      for (const n of [1000, 4000, 16000]) expect(stepsPerChar(make(n))).toBeLessThan(8);
    });
  }

  test("the meter counts every node written", () => {
    const meter: StepMeter = { steps: 0 };
    const tree: MathNode = parseTolerant("x + 1").tree;
    serialiseMetered(tree, meter);
    expect(meter.steps).toBeGreaterThanOrEqual(4);
  });
});
