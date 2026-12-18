import { describe, expect, test } from "bun:test";
import { type Graph, joinSameAs, union } from "karta";
import { fakeModel } from "uttag";
import { seqGraph } from "./exercises.test-support.ts";
import { runBook } from "./job.ts";
import { graphReport, mdText } from "./report.ts";
import { answerStep, calcBook, goodAnswers } from "./sample.test-support.ts";
import { memoryStore } from "./state.ts";

const calc = (await runBook({ book: calcBook(), model: fakeModel(goodAnswers.map(answerStep)), stateDir: "j", store: memoryStore() })).graph;

/** The calc graph and its copy under another source, with one concept retold, joined on Limit and contrasted on Derivative. */
function joined(): Graph {
  const text = JSON.stringify(calc).replaceAll('"calc', '"calc2').replaceAll("calc/", "calc2/").replace("Limits and Derivatives", "Second Book")
    .replace("The value f(x) nears as x nears a.", "Where f heads as x closes in on a.");
  const u = union(calc, JSON.parse(text) as Graph);
  if (!u.ok) throw new Error("union");
  const g: Graph = { ...u.value, edges: [...u.value.edges, { from: "calc/derivative", to: "calc2/derivative", kind: "contrasts", assertedBy: [{ by: "agent", id: "lara-bok" }] }] };
  const j = joinSameAs(g, [{ a: "calc/limit", b: "calc2/limit", assertedBy: { by: "agent", id: "lara-bok" } }]);
  if (!j.ok) throw new Error(j.faults[0]!.message);
  return j.value;
}

describe("graphReport", () => {
  const md = graphReport(calc);

  test("lists the concepts under their book and chapter", () => {
    expect(md).toContain("### Limits and Derivatives, Chapter 1. Limits\n\n- Limit (definition): The value f(x) nears as x nears a.\n- One-sided limit (definition)");
    expect(md).toContain("### Limits and Derivatives, Chapter 2. Derivatives\n\n- Difference quotient (definition)");
  });

  test("gives the study order with each concept's prerequisites, and the longest chain to each concept nothing needs", () => {
    expect(md).toContain("1. Limit\n2. One-sided limit, needs Limit\n");
    expect(md).toContain("Continuity, needs Limit");
    expect(md).toContain("- Limit → Continuity → Differentiable implies continuous");
    expect(md).toContain("- Limit → One-sided limit");
    expect(md).toContain("- Limit → Derivative");
  });

  test("names the concepts with no prerequisite link either way as likely misses", () => {
    const part = md.slice(md.indexOf("## Concepts with no prerequisite"), md.indexOf("## Same-as"));
    expect(part).toContain("- Step function (example), 1 other link");
    expect(part).toContain("- Difference quotient (definition), 1 other link");
    expect(part).not.toContain("- Limit ");
  });

  test("puts the definitions of a same-as join and of a contrast side by side", () => {
    const j = graphReport(joined());
    expect(j).toContain("| One line | The value f(x) nears as x nears a. | Where f heads as x closes in on a. |");
    expect(j).toContain("| Book | Limits and Derivatives | Second Book |");
    expect(j).toContain("## Related but different\n\n### Derivative and Derivative");
    expect(md).toContain("## Same-as joins across books\n\nNone.");
  });

  test("model text cannot become markup: tags, links, emphasis and table cells are escaped, lines joined", () => {
    expect(mdText("<img src=x onerror=alert(1)> [a](http://x) *b* | c\n# d & e")).toBe("\\<img src=x onerror=alert(1)\\> \\[a\\](http://x) \\*b\\* \\| c \\# d \\& e");
    const g: Graph = { ...calc, concepts: calc.concepts.map((c, i) => (i === 0 ? { ...c, title: "<b>Limit</b>" } : c)) };
    expect(graphReport(g)).not.toContain("<b>");
  });

  test("a graph with no prerequisite links and no concepts says so", async () => {
    const empty: Graph = { ...(await seqGraph()), concepts: [], edges: [], problems: [] };
    const out = graphReport(empty);
    expect(out).toContain("## Concepts by chapter\n\nNone.");
    expect(out).toContain("No prerequisite links.");
  });
});
