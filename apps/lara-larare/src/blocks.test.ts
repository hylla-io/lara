import { describe, expect, test } from "bun:test";
import { parseReply, REPLY_SCHEMA } from "./blocks.ts";

const nulls = { text: null, latex: null, display: null, conceptId: null, source: null, chapter: null, section: null, level: null, question: null, answer: null, note: null };

describe("parseReply", () => {
  test("reads every kind, with nulls for unused fields as strict mode sends them", () => {
    const r = parseReply({
      blocks: [
        { ...nulls, kind: "text", text: "Hello." },
        { ...nulls, kind: "math", latex: "x^2", display: true },
        { ...nulls, kind: "concept", conceptId: "trig/angle" },
        { ...nulls, kind: "section", source: "trig", chapter: "4" },
        { ...nulls, kind: "hint", level: 2, text: "Next step." },
        { ...nulls, kind: "answer", text: "It is 4/5." },
        { ...nulls, kind: "next", text: "Try the next one.", conceptId: "trig/angle" },
        { ...nulls, kind: "check", question: "What is sin 0?", answer: "0" },
        { ...nulls, kind: "unsure", text: "I am not sure which book you mean." },
        { ...nulls, kind: "remember", note: "preference", text: "Likes pictures first." },
      ],
    });
    expect(r.problems).toEqual([]);
    expect(r.blocks.map((b) => b.kind)).toEqual(["text", "math", "concept", "section", "hint", "answer", "next", "check", "unsure", "remember"]);
    expect(r.blocks[1]).toEqual({ kind: "math", latex: "x^2", display: true });
    expect(r.blocks[3]).toEqual({ kind: "section", source: "trig", chapter: "4" });
  });

  test("a looser model that leaves nulls out is read the same", () => {
    expect(parseReply({ blocks: [{ kind: "text", text: "Hi." }] })).toEqual({ blocks: [{ kind: "text", text: "Hi." }], problems: [] });
  });

  const bad: [string, unknown, string][] = [
    ["not an object", "hello", "expected an object"],
    ["no blocks", { blocks: [] }, "holds no block"],
    ["unknown kind", { blocks: [{ kind: "poem", text: "x" }] }, "not one of the allowed values"],
    ["missing text", { blocks: [{ kind: "text" }] }, "needs text"],
    ["hint level 4", { blocks: [{ kind: "hint", level: 4, text: "x" }] }, "level 1, 2 or 3"],
    ["extra field", { blocks: [{ kind: "text", text: "x", colour: "red" }] }, "unexpected property"],
    ["remember without a kind", { blocks: [{ kind: "remember", text: "x" }] }, "needs note"],
  ];
  for (const [name, value, words] of bad) {
    test(`refuses ${name}`, () => expect(parseReply(value).problems.join(" ")).toContain(words));
  }

  test("keeps the good blocks beside a bad one", () => {
    const r = parseReply({ blocks: [{ kind: "text", text: "ok" }, { kind: "math" }] });
    expect(r.blocks).toEqual([{ kind: "text", text: "ok" }]);
    expect(r.problems.length).toBe(1);
  });

  test("the schema requires every field, as strict structured output needs", () => {
    const item = (REPLY_SCHEMA.properties as Record<string, { items: { required: string[]; properties: object } }>)["blocks"]!.items;
    expect([...item.required].sort()).toEqual(Object.keys(item.properties).sort());
  });
});
