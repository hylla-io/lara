import { describe, expect, test } from "bun:test";
import { edgeBrackets, mathFaults, mendMathEdges, tidyLatex } from "./math-edges.ts";

describe("formulas cut in the wrong place", () => {
  const cases: [string, string, { before: string; latex: string; after: string }][] = [
    ["a closer whose opener is in the words before", "t=-2)", { before: "", latex: "t=-2", after: ")" }],
    ["a closer and the full stop after it", "0\\le x\\le 14\\pi).", { before: "", latex: "0\\le x\\le 14\\pi", after: ")." }],
    ["a pair inside stays, the lone closer goes", "(3,\\frac{4}{3}).)", { before: "", latex: "(3,\\frac{4}{3}).", after: ")" }],
    ["an opener whose closer is in the words after", "(Hint: x\\ge 2", { before: "(", latex: "Hint: x\\ge 2", after: "" }],
    ["a formula whose brackets pair is left as it is", "f(x)=[a,b]", { before: "", latex: "f(x)=[a,b]", after: "" }],
    ["a half-open interval pairs", "(-2,1)\\cup [3,\\infty)", { before: "", latex: "(-2,1)\\cup [3,\\infty)", after: "" }],
    ["an escaped brace is the formula's own", "\\{x\\mid x>0\\}", { before: "", latex: "\\{x\\mid x>0\\}", after: "" }],
    ["a lone bracket alone is left", ")", { before: "", latex: ")", after: "" }],
  ];
  for (const [name, latex, want] of cases) test(name, () => expect(edgeBrackets(latex)).toEqual(want));

  test("bold and text brackets are plain brackets; a function's name in text is the operator", () => {
    expect(tidyLatex("f\\mathbf{(}x\\mathbf{)}")).toBe("f(x)");
    expect(tidyLatex("\\int x^{2}\\text{ln(}x^{2}) dx")).toBe("\\int x^{2}\\ln(x^{2}) dx");
    expect(tidyLatex("\\text{area (}r)")).toBe("\\text{area }(r)");
    expect(tidyLatex("=6\\text{(after multiplying by}\\ (x-3))")).toBe("=6(\\text{after multiplying by}\\ (x-3))");
    expect(tidyLatex("\\text{Since sin(}x)")).toBe("\\text{Since sin}(x)");
    expect(tidyLatex("\\text{ ln(}x)")).toBe("\\ \\ln(x)");
    expect(tidyLatex("\\text{(a)}")).toBe("\\text{(a)}");
    // A control space cut in half before \\end, and quotation marks as backticks.
    expect(tidyLatex("x\\\\end{array}")).toBe("x\\end{array}");
    expect(tidyLatex("a\\\\\\end{array}")).toBe("a\\\\\\end{array}");
    expect(tidyLatex("``c''")).toBe("\\text{\u201c}c''");
  });

  test("a text's formulas mended in place; words, money and display formulas kept", () => {
    // A partner right beside the formula comes in; one further off stays in the words.
    expect(mendMathEdges("at ($t=-2)$ and \\$5 for $$x)$$")).toBe("at $(t=-2)$ and \\$5 for $$x)$$");
    expect(mendMathEdges("for $\\theta\\in [0,2\\pi$).")).toBe("for $\\theta\\in [0,2\\pi)$.");
    expect(mendMathEdges("Find $f\\mathbf{(}x\\mathbf{)}$ when (so $x=1).$")).toBe("Find $f(x)$ when (so $x=1$).");
    // Mended twice is mended once.
    const once = mendMathEdges("at ($t=-2)$ now");
    expect(mendMathEdges(once)).toBe(once);
  });

  test("kvot names the formulas it cannot read; mended, they read", () => {
    expect(mathFaults("at ($t=-2)$").length).toBe(1);
    expect(mathFaults(mendMathEdges("at ($t=-2)$"))).toEqual([]);
    expect(mathFaults("no formula here")).toEqual([]);
  });
});
