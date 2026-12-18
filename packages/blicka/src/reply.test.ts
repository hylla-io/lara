import { describe, expect, test } from "bun:test";
import { replyJson } from "./fake-model.ts";
import { MARK_CLOSE as C, MARK_OPEN as O } from "./prompts.ts";
import { NOTE_LOWERED, NOTE_RAISED } from "./doubt.ts";
import { checkReply, MARKED_DOUBT_FLOOR, stripMarks } from "./reply.ts";

describe("stripMarks", () => {
  test("finds spans and cleans the field", () => {
    expect(stripMarks(`x=${O}7${C}+${O}z${C}`)).toEqual({ clean: "x=7+z", spans: [{ start: 2, end: 3 }, { start: 4, end: 5 }] });
  });
  const bad: Array<[string, string]> = [
    [`${O}a${O}b${C}${C}`, "inside another"],
    [`a${C}`, "never opened"],
    [`${O}a`, "never closes"],
    [`${O}${C}`, "empty"],
  ];
  for (const [raw, why] of bad) test(why, () => expect(stripMarks(raw)).toEqual({ problem: expect.stringContaining(why) }));
});

describe("checkReply", () => {
  test("locates doubt marks and raises a marked block's doubt", () => {
    const r = checkReply({
      text: replyJson([{ latex: `x=${O}7${C}`, doubt: 0, doubts: [{ read: "7", alternatives: ["1", "7"], why: "flag or bar" }] }]),
    });
    expect(r).toEqual({
      ok: true,
      blocks: [
        {
          kind: "math",
          latex: "x=7",
          doubt: MARKED_DOUBT_FLOOR,
          doubts: [{ in: "latex", at: [2, 3], read: "7", alternatives: ["1"], why: "flag or bar" }],
          notes: [NOTE_RAISED],
        },
      ],
    });
  });

  test("lowers doubt that has no mark and no reason, and notes it", () => {
    const r = checkReply({ text: replyJson([{ latex: "x=1", doubt: 0.6 }]) });
    expect(r.ok && r.blocks[0]).toMatchObject({ doubt: 0, notes: [NOTE_LOWERED] });
  });

  test("keeps doubt that has a block-level reason", () => {
    const r = checkReply({ text: replyJson([{ latex: "x=1", doubt: 0.6, why: " smudged " }]) });
    expect(r.ok && r.blocks[0]).toEqual({ kind: "math", latex: "x=1", doubt: 0.6, doubts: [], why: "smudged" });
  });

  test("keeps a list number in the label, trimmed, and drops a blank one", () => {
    const r = checkReply({ text: replyJson([{ latex: "x=1", label: " 2. " }, { latex: "y", label: "  " }]) });
    expect(r.ok && r.blocks.map((b) => b.label)).toEqual(["2.", undefined]);
  });

  test("refuses a label that holds a mark or is not a string", () => {
    expect(checkReply({ text: replyJson([{ latex: "x", label: `${O}2${C}.` }]) }).ok).toBe(false);
    expect(checkReply({ text: replyJson([{ latex: "x", label: 2 }]) }).ok).toBe(false);
  });

  test("refuses a reason that is not a string", () => {
    expect(checkReply({ text: replyJson([{ latex: "x", why: 3 }]) }).ok).toBe(false);
  });

  test("accepts code fences and a parsed json value", () => {
    const body = replyJson([{ latex: "a" }]);
    expect(checkReply({ text: "```json\n" + body + "\n```" }).ok).toBe(true);
    expect(checkReply({ text: "", json: JSON.parse(body) }).ok).toBe(true);
  });

  test("clamps a box that strays a little and refuses one that strays far", () => {
    const ok = checkReply({ text: replyJson([{ latex: "a", box: { x: -0.01, y: 0.5, w: 0.6, h: 0.6 } }]) });
    expect(ok.ok && ok.blocks[0]!.box).toEqual({ x: 0, y: 0.5, w: 0.6, h: 0.5 });
    expect(checkReply({ text: replyJson([{ latex: "a", box: { x: 0, y: 0, w: 2, h: 1 } }]) }).ok).toBe(false);
  });

  const problems: Array<[string, string, RegExp]> = [
    ["not json", "nope", /not valid JSON/],
    ["no blocks", "{}", /blocks array/],
    ["bad kind", replyJson([{ kind: "poem", latex: "a" }]), /kind must be/],
    ["math without latex", replyJson([{ kind: "math", text: "a" }]), /no latex/],
    ["figure without text", replyJson([{ kind: "figure" }]), /no text/],
    ["more marks than doubts", replyJson([{ latex: `${O}a${C}` }]), /1 marked spans but 0 doubts/],
    ["read differs from span", replyJson([{ latex: `${O}a${C}`, doubts: [{ read: "b", alternatives: [], why: null }] }]), /holds "a"/],
    ["doubt not a number", replyJson([{ latex: "a", doubt: "low" }]), /doubt must be/],
  ];
  for (const [name, text, re] of problems) {
    test(name, () => {
      const r = checkReply({ text });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.problems.join("\n")).toMatch(re);
    });
  }
});
