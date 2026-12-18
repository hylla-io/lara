import { expect, test } from "bun:test";
import type { Block } from "blicka";
import { codeCell, renderReport } from "./report.ts";
import type { ResultLine } from "./results.ts";
import { scoreResult } from "./scoring.ts";
import { itemOf } from "./testing.ts";

const item = itemOf("own-page-01", [{ kind: "math", latex: "a|b = 1" }, { kind: "text", text: "done" }]);

function line(contestant: string, condition: ResultLine["condition"], blocks: readonly Block[]): ResultLine {
  return {
    v: 1, key: `${condition}|${contestant}|own-page-01`, condition, contestant, itemId: "own-page-01", opaqueId: "page-x",
    at: 0, ms: 3000, outcome: "ok", blocks, inputTokens: 0, outputTokens: 0, costUsd: 0.002, costKnown: true,
  };
}

test("one table per condition, a per-item table and the worst misreadings", () => {
  const scores = [
    scoreResult({ item, result: line("mathpix", "plain", [{ kind: "math", latex: "a|b=7", doubt: 0, doubts: [] }, { kind: "text", text: "done", doubt: 0, doubts: [] }]) }),
    scoreResult({ item, result: line("cheap", "style", [{ kind: "math", latex: "a|b=1", doubt: 0, doubts: [] }, { kind: "text", text: "done", doubt: 0, doubts: [] }]) }),
  ];
  const md = renderReport({ scores, seed: 1, capUsd: 10, spentUsd: 0.004, itemIds: ["own-page-01", "public-01"] });
  expect(md).toContain("## No style sheet");
  expect(md).toContain("## With the style sheet");
  expect(md).toContain("| mathpix | 1 | 0 | 50% | ");
  expect(md).toContain("| $0.0020 | 3.0 |");
  expect(md).toContain("| public-01 | not run |");
  expect(md).toContain("| own-page-01 | `` a\\|b = 1 `` |".replace(/``/g, "`"));
  expect(md).toContain("No misread lines.");
});

test("the doubt columns: F1 beside precision, both recalls and coverage", () => {
  const marked: Block = { kind: "math", latex: "a|b=7", doubt: 0.5, doubts: [{ in: "latex", at: [4, 5], read: "7", alternatives: ["1"] }] };
  const md = renderReport({ scores: [scoreResult({ item, result: line("cheap", "plain", [marked, { kind: "text", text: "done", doubt: 0, doubts: [] }]) })], seed: 1, capUsd: 10, spentUsd: 0, itemIds: ["own-page-01"] });
  expect(md).toContain("| Doubt F1 | Doubt precision | Doubt recall | Doubt recall, one character of slack | Doubt coverage |");
  // One of nine characters ("a|b=7" and "done") is marked, and it is the wrong one.
  expect(md).toContain("| 100% | 100% | 100% | 100% | 11% |");
});

test("a code cell survives pipes, backticks and line breaks", () => {
  expect(codeCell("a|b")).toBe("` a\\|b `");
  expect(codeCell("x`y")).toBe("`` x`y ``");
  expect(codeCell("a\nb")).toBe("` a ⏎ b `");
  expect(codeCell("")).toBe("(nothing read)");
});
