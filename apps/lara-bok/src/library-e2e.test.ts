// The two library fixture books end to end on the fake model, as a person runs them:
// library add for each book, library join, library report.
import { describe, expect, test } from "bun:test";
import { fakeModel } from "uttag";
import { deps } from "./cli.test-support.ts";
import { runCli } from "./cli.ts";
import { algebraAnswers, algebraText, judge, topologyAnswers, topologyText } from "./library.test-support.ts";

const add = (file: string, id: string, title: string) => [
  "library", "add", file, "--whole-book", "--library", "lib", "--id", id, "--title", title, "--author", "Test Fixture",
  "--licence", "public-domain", "--redistributable", "--usd-in", "2", "--usd-cached-in", "0.2", "--usd-out", "8", "--max-usd", "5", "--yes",
];

/** The whole report, so any change to what a person reads shows here. */
const REPORT = [
  "# The library",
  "",
  "## Books",
  "",
  "- Algebra Notes (alg): 7 concepts",
  "- Topology Notes (top): 6 concepts",
  "",
  "Merged graph: 13 concepts, 8 links.",
  "",
  "## Concepts in more than one book",
  "",
  "None.",
  "",
  "## One generalises the other",
  "",
  "- \"Map\" in Algebra Notes (Chapter 1. Relations, 1.2 Maps, page 1) generalises \"Continuous map\" in Topology Notes (Chapter 1. Spaces, 1.2 Continuous maps, page 1): A continuous map is a map with a condition.",
  "",
  "## Kept apart",
  "",
  "- \"Normal\" in Algebra Notes (Chapter 2. Groups, 2.2 Normal subgroups, page 2) and \"Normal\" in Topology Notes (Chapter 1. Spaces, 1.3 Normal spaces, page 1): A normal subgroup and a normal space are unrelated ideas.",
  "",
  "## Waiting for a person",
  "",
  "- d-4fd6677b: \"Equivalence relation\" in Algebra Notes (Chapter 1. Relations, 1.1 Equivalence relations, page 1) and \"Gluing rule\" in Topology Notes (Chapter 2. Gluing, 2.1 Identifying points, page 2) held: the names differ (name score 0, needs 0.8) and the definitions agree; a person must accept this join",
  "",
  "## Every decision",
  "",
  "Overrule one with: lara-bok library overrule <decision> --library <folder> --verdict same|different|a-generalises|b-generalises --reason <why> --by <your name>; undo a ruling with --clear.",
  "",
  "| Decision | A | B | In force | By | Name score | Definition score | Agreement beyond common words |",
  "|---|---|---|---|---|---|---|---|",
  "| d-abcf5727 | \"Normal\" in Algebra Notes (Chapter 2. Groups, 2.2 Normal subgroups, page 2) | \"Normal\" in Topology Notes (Chapter 1. Spaces, 1.3 Normal spaces, page 1) | different | agent lara-bok | 1 | 0 | 0 |",
  "| d-23b231c7 | \"Map\" in Algebra Notes (Chapter 1. Relations, 1.2 Maps, page 1) | \"Continuous map\" in Topology Notes (Chapter 1. Spaces, 1.2 Continuous maps, page 1) | A generalises | agent lara-bok | 0.8 | 0 | 0 |",
  "| d-4fd6677b | \"Equivalence relation\" in Algebra Notes (Chapter 1. Relations, 1.1 Equivalence relations, page 1) | \"Gluing rule\" in Topology Notes (Chapter 2. Gluing, 2.1 Identifying points, page 2) | same (held) | agent lara-bok | 0 | 0.5 | 0.493 |",
].join("\n");

describe("library add, join, report", () => {
  test("the algebra and topology notes end to end with the fake model", async () => {
    const model = fakeModel([...algebraAnswers, ...topologyAnswers, ...Array.from({ length: 10 }, () => judge)]);
    const t = deps(model);
    t.files.set("alg.md", algebraText);
    t.files.set("top.md", topologyText);
    expect(await runCli(add("alg.md", "alg", "Algebra Notes"), t.d)).toBe(0);
    expect(await runCli(add("top.md", "top", "Topology Notes"), t.d)).toBe(0);
    expect(await runCli(["library", "join", "--library", "lib", "--model", "test-model", "--max-usd", "5", "--usd-in", "3", "--usd-out", "15", "--yes"], t.d)).toBe(0);
    expect(model.requests).toHaveLength(algebraAnswers.length + topologyAnswers.length + 1);
    t.lines.length = 0;
    expect(await runCli(["library", "report", "--library", "lib"], t.d)).toBe(0);
    expect(t.lines.join("\n")).toBe(REPORT);
  });
});
