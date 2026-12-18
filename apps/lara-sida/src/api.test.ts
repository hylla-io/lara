import { expect, test } from "bun:test";
import {
  configForStatus, correctBody, epochMs, correctPath, pageLabel, parseBlock, parseConfig, parsePageList, parsePageReply, parseReadings,
  readBody, readFailure, recordFromReply, renameBody, renamePath, shownBlocks, unreadIds,
} from "./api.ts";

test("the read request is the contract's JSON, and only that", () => {
  const body = JSON.parse(readBody({ page: "p1", strokeIds: ["a", "b"], png: "iVBOR", box: { x: 1, y: 2, w: 3, h: 4 } }));
  expect(body).toEqual({ page: "p1", strokeIds: ["a", "b"], image: { mediaType: "image/png", data: "iVBOR" }, box: { x: 1, y: 2, w: 3, h: 4 } });
});

test("each failed read has its own plain sentence, never the server's text", () => {
  const cases: Array<[number | null, string]> = [
    [503, "No reader is set up"],
    [402, "spending limit"],
    [502, "The reader failed"],
    [404, "cannot read handwriting yet"],
    [null, "cannot be reached"],
    [500, "answered 500"],
    [400, "could not take this picture"],
    [413, "too large to read at once"],
    [507, "storage is full"],
  ];
  for (const [status, part] of cases) expect({ status, has: readFailure(status).includes(part) }).toEqual({ status, has: true });
});

test("pages: the list keeps good entries, drops bad ids, and labels untitled pages", () => {
  const pages = parsePageList({ pages: [{ id: "p2", title: "Algebra", created: "c", updated: "u", strokes: 4 }, { id: "Bad Id" }, { id: "p1" }, 7] });
  expect(pages.map((p) => [p.id, p.title, p.strokes])).toEqual([["p2", "Algebra", 4], ["p1", "", 0]]);
  expect(parsePageList(null)).toEqual([]);
  expect(pageLabel({ id: "p1", title: "  " })).toBe("Page p1");
  expect(parsePageReply({ page: { id: "p3", title: "New" } })?.id).toBe("p3");
  expect(parsePageReply({ error: "x" })).toBeUndefined();
  expect(JSON.parse(renameBody("  Calculus  "))).toEqual({ title: "Calculus" });
  expect(renamePath("p1")).toBe("/api/pages/p1/rename");
});

test("config: ready, not ready with a reason, and a server without the endpoint", () => {
  expect(parseConfig({ reader: { ready: true, model: "m" }, math: { ready: false, why: "no service" }, limits: { maxUsdPerDay: 2, spentUsdToday: 0.5 } })).toEqual({
    reader: { ready: true, why: "", model: "m" },
    math: { ready: false, why: "no service" },
    limits: { maxUsdPerDay: 2, spentUsdToday: 0.5 },
  });
  expect(parseConfig({ reader: { ready: false, why: "No key." } }).reader).toEqual({ ready: false, why: "No key." });
  expect(parseConfig("junk").reader.ready).toBe(false);
  expect(configForStatus(404).reader).toEqual({ ready: false, why: "This server cannot read handwriting yet." });
});

const reading = {
  version: 1,
  model: "m",
  usage: { inputTokens: 1, outputTokens: 2 },
  blocks: [
    { kind: "text", text: "x is 5", box: { x: 0, y: 0.5, w: 1, h: 0.5 }, doubt: 0.3, doubts: [{ in: "text", at: [5, 6], read: "WRONG", alternatives: ["S", 3] }] },
    { kind: "math", latex: "x", doubt: 0, doubts: [{ in: "latex", at: [0, 9], read: "x", alternatives: [] }] },
    { kind: "poem", text: "no" },
  ],
};

test("a block's doubts are checked against its own field; bad marks and kinds are dropped", () => {
  const blocks = parseReadings({ readings: [{ id: "r1", page: "p1", strokeIds: ["a"], box: { x: 0, y: 10, w: 100, h: 50 }, reading, time: 1797580084730 }] })[0]!.reading.blocks;
  expect(blocks.length).toBe(2);
  // `read` is taken from the field itself, and non-string alternatives go.
  expect(blocks[0]!.doubts).toEqual([{ in: "text", at: [5, 6], read: "5", alternatives: ["S"] }]);
  expect(blocks[1]!.doubts).toEqual([]);
  expect(parseBlock({ kind: "text", doubt: 7, doubts: [] })?.doubt).toBe(1);
});

test("a record from a fresh read joins the reply with what was sent; corrections win when shown", () => {
  const rec = recordFromReply({ id: "r9", reading }, { page: "p1", strokeIds: ["a", "b"], box: { x: 0, y: 0, w: 10, h: 10 }, time: 5 });
  expect(rec?.id).toBe("r9");
  expect(rec?.strokeIds).toEqual(["a", "b"]);
  expect(recordFromReply({ reading }, { page: "p1", strokeIds: [], box: { x: 0, y: 0, w: 1, h: 1 }, time: 0 })).toBeUndefined();
  const fixed = { ...rec!, corrected: { blocks: [{ kind: "text" as const, text: "fixed", doubt: 0, doubts: [] }] } };
  expect(shownBlocks(fixed).map((b) => b.text)).toEqual(["fixed"]);
});

test("the correction request names the reason", () => {
  expect(correctPath("r 1")).toBe("/api/readings/r%201/correct");
  expect(JSON.parse(correctBody([{ kind: "text", text: "a", doubt: 0, doubts: [] }], "misread"))).toEqual({
    blocks: [{ kind: "text", text: "a", doubt: 0, doubts: [] }],
    reason: "misread",
  });
});

test("strokes not yet read are those no reading took", () => {
  const rec = recordFromReply({ id: "r1", reading }, { page: "p1", strokeIds: ["b"], box: { x: 0, y: 0, w: 1, h: 1 }, time: 0 })!;
  expect(unreadIds(["a", "b", "c"], [rec])).toEqual(["a", "c"]);
  expect(unreadIds(["a"], [])).toEqual(["a"]);
});

test("times from the server are numbers and stay numbers", () => {
  const [p] = parsePageList({ pages: [{ id: "p1", title: "Page 1", created: 1797580084730, updated: 1797580090000, strokes: 0 }] });
  expect([p?.created, p?.updated]).toEqual([1797580084730, 1797580090000]);
  const rec = parseReadings({ readings: [{ id: "r1", page: "p1", strokeIds: [], box: { x: 0, y: 0, w: 1, h: 1 }, reading, time: 1797580084730 }] })[0];
  expect(rec?.time).toBe(1797580084730);
  expect(epochMs("2026-12-17T00:00:00.000Z")).toBe(Date.UTC(2026, 11, 17));
  expect([epochMs(null), epochMs("soon"), epochMs(Number.NaN)]).toEqual([0, 0, 0]);
});
