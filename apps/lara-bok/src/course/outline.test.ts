import { describe, expect, test } from "bun:test";
import type { Request } from "uttag";
import { memoryStore } from "../state.ts";
import { answering, fakeSonnet, fixtureFiles, proofSource } from "./course.test-support.ts";
import { OutlineRefused, parseOutline } from "./outline.ts";
import { buildBookGraph } from "./pieces.ts";

const question = (r: Request): string => {
  const p = r.messages[0]!.parts[1]!;
  return p.type === "text" ? p.text : "";
};

describe("Savant's outline", () => {
  test("loose JSON inside prose or a code fence is read: number, title, start and sections", () => {
    const text = "Here it is:\n```json\n{\"chapters\": [{\"number\": 1, \"title\": \"Pebbles\", \"start\": \"page 3\", \"sections\": [\"1.1 Counting\"]}, {\"number\": \"2\", \"title\": \"Stones\"}]}\n```\nDone.";
    const r = parseOutline(text);
    expect(r).toEqual({ ok: true, value: [
      { number: "1", title: "Pebbles", start: "page 3", sections: ["1.1 Counting"], label: "Chapter 1. Pebbles" },
      { number: "2", title: "Stones", sections: [], label: "Chapter 2. Stones" },
    ] });
  });

  test("an outline that is not JSON, or has a bad chapter, is refused with every fault", () => {
    expect(parseOutline("Fourteen chapters, from sets to cardinality.")).toMatchObject({ ok: false });
    const bad = parseOutline(JSON.stringify({ chapters: [{ number: 1, title: "" }, { number: 1, title: "Again" }, { title: "No number" }, { number: 3, title: "X", sections: "1.1" }] }));
    expect(bad.ok ? [] : bad.faults).toEqual([
      "chapters[0]: title must be a non-empty string",
      "chapters[1]: number 1 is given twice",
      "chapters[2]: number must be a whole number or a short string",
      "chapters[3]: sections must be a list of strings",
    ]);
    expect(parseOutline(JSON.stringify({ chapters: [] }))).toEqual({ ok: false, faults: ["the outline lists no chapter"] });
  });
});

/** A book whose headings would make a local guess of three chapters; Savant's outline says two. */
const text = fixtureFiles["first-proofs.md"]! + "\n# Chapter 3. Running header\n\nA repeated header, not a chapter.\n";
const book = { source: proofSource, text };
const outlineOf = (chapters: unknown[]) => JSON.stringify({ chapters });

describe("stage A asks per chapter of Savant's outline", () => {
  test("the chapters come from the outline answer, not from the local headings", async () => {
    const savant = answering("savant", (r) => {
      const q = question(r);
      if (q.startsWith("Give the outline")) return outlineOf([{ number: 1, title: "Statements" }, { number: 2, title: "Induction" }]);
      return "Implication (1.1). Direct proof (1.2).";
    });
    const r = await buildBookGraph({ book, savant, sonnet: fakeSonnet(), store: memoryStore(), savantCalls: "s.jsonl", sonnetCalls: "n.jsonl", maxRounds: 0 });
    const asked = savant.requests.map(question).filter((q) => q.startsWith("For the chapter"));
    expect(asked.map((q) => /"([^"]+)"/u.exec(q)![1])).toEqual(["Chapter 1. Statements", "Chapter 2. Induction"]);
    expect(r.held.map((h) => h.what)).not.toContain("proofs: Chapter 3. Running header");
  });

  test("an outline over the chapter bound stops the run before any chapter is asked", async () => {
    const many = Array.from({ length: 61 }, (_, i) => ({ number: i + 1, title: "Part " + (i + 1) }));
    const savant = answering("savant", (r) => (question(r).startsWith("Give the outline") ? outlineOf(many) : "notes"));
    const run = buildBookGraph({ book, savant, sonnet: fakeSonnet(), store: memoryStore(), savantCalls: "s.jsonl", sonnetCalls: "n.jsonl" });
    await expect(run).rejects.toBeInstanceOf(OutlineRefused);
    await expect(run).rejects.toThrow("61 chapters, more than the bound of 60");
    expect(savant.requests).toHaveLength(1);
  });

  test("an outline that cannot be read twice holds the book and asks no chapter", async () => {
    const savant = answering("savant", () => "Two chapters, in prose only.");
    const r = await buildBookGraph({ book, savant, sonnet: fakeSonnet(), store: memoryStore(), savantCalls: "s.jsonl", sonnetCalls: "n.jsonl" });
    expect(savant.requests).toHaveLength(2);
    expect(r.held).toHaveLength(1);
    expect(r.held[0]!.what).toBe("proofs: the outline");
  });
});
