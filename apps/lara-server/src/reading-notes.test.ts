import { expect, test } from "bun:test";
import { READING_VERSION, type Reading } from "blicka";
import { changeOf, type Entry, entryTargets, type Json } from "lara-delat";
import { openChangeLog } from "./changelog.ts";
import { decodeReadingEvent, encodeReadingEvent, type ReadingEvent } from "./reading-notes.ts";
import { createReadingStore, ReadingInputError } from "./readings.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const READING: Reading = { version: READING_VERSION, blocks: [{ kind: "math", latex: "x=1", doubt: 0, doubts: [] }], usage: { inputTokens: 1, outputTokens: 1 }, model: "m" };
const BOX = { x: 1, y: 2, w: 3, h: 4 };
const entryOf = (kind: string, payload: Json): Entry => ({ id: "00000000-0000-4000-8000-000000000001", device: "mac-page", seq: 1, time: 7, kind, payload });

test("a reading and a correction come back as they were written, and are valid changes", () => {
  const events: ReadingEvent[] = [
    { kind: "reading", page: "p1", id: "r1", box: BOX, strokeIds: ["s1"], reading: READING },
    { kind: "correction", page: "p1", id: "r1", blocks: READING.blocks, reason: "my-change" },
  ];
  for (const event of events) {
    const { kind, payload } = encodeReadingEvent(event, "c1");
    const entry = entryOf(kind, payload);
    expect(changeOf(entry)).not.toBeNull();
    expect(decodeReadingEvent(entry)).toEqual(event);
  }
});

test("a reading is written as reading.add and a correction as reading.correct, both aimed at reading:<page>/<id>", () => {
  const add = encodeReadingEvent({ kind: "reading", page: "p1", id: "r1", box: BOX, strokeIds: ["s1"], reading: READING }, "c1");
  const fix = encodeReadingEvent({ kind: "correction", page: "p1", id: "r1", blocks: READING.blocks, reason: "misread" }, "c2");
  expect([add.kind, fix.kind]).toEqual(["reading.add", "reading.correct"]);
  expect(add.payload).toEqual({ v: 1, page: "p1", reading: "r1", box: BOX, strokeIds: ["s1"], result: READING, meta: { seen: "c1" } } as unknown as Json);
  expect(fix.payload).toEqual({ v: 1, page: "p1", reading: "r1", blocks: READING.blocks, reason: "misread", meta: { seen: "c2" } } as unknown as Json);
  expect(entryTargets(entryOf(add.kind, add.payload))).toEqual(["reading:p1/r1"]);
  expect(entryTargets(entryOf(fix.kind, fix.payload))).toEqual(["reading:p1/r1"]);
});

test("a reading.add whose result is not a reading is not a reading", () => {
  expect(decodeReadingEvent(entryOf("reading.add", { v: 1, page: "p1", reading: "r1", box: BOX, strokeIds: [], result: { text: "x" } }))).toBeNull();
  expect(decodeReadingEvent(entryOf("reading.add", { v: 1, page: "p1", reading: "r1", box: BOX, strokeIds: [] }))).toBeNull();
});

test("entries already in the log, written in the note form, still decode", () => {
  const text = JSON.stringify({ lara: "reading", v: 1, strokeIds: ["s1"], reading: READING });
  const entry = entryOf("note.text", { v: 1, page: "p1", region: { id: "r1", ...BOX }, text, source: "converted", meta: { seen: "c0" } });
  expect(decodeReadingEvent(entry)).toEqual({ kind: "reading", page: "p1", id: "r1", box: BOX, strokeIds: ["s1"], reading: READING });
  const fixText = JSON.stringify({ lara: "correction", v: 1, blocks: READING.blocks, reason: "my-change" });
  const fix = entryOf("note.text", { v: 1, page: "p1", region: { id: "r1", ...BOX }, text: fixText, source: "converted" });
  expect(decodeReadingEvent(fix)).toEqual({ kind: "correction", page: "p1", id: "r1", blocks: READING.blocks, reason: "my-change" });
});

test("a reading stored in the old form is listed, found and corrected in the new form", async () => {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const text = JSON.stringify({ lara: "reading", v: 1, strokeIds: ["s1"], reading: READING });
  const old = { v: 1, page: "p1", region: { id: "old", ...BOX }, text, source: "converted" } as unknown as Json;
  await log.appendLocal((turn) => [{ id: "00000000-0000-4000-8000-0000000000aa", device: "mac-page", seq: turn.nextSeq("mac-page"), time: 3, kind: "note.text", payload: old }]);
  const store = createReadingStore({ log, now: () => 9, newId: counterIds() });
  expect((await store.list("p1")).map((r) => r.id)).toEqual(["old"]);
  const fixed = [{ kind: "text" as const, text: "y", doubt: 0, doubts: [] }];
  const done = await store.correct({ id: "old", blocks: fixed, reason: "misread" });
  expect(done?.after).toEqual({ id: "old", page: "p1", strokeIds: ["s1"], box: BOX, reading: READING, corrected: { blocks: fixed }, time: 3 });
  const newest = (await log.select(() => true)).at(-1)!.entry;
  expect(newest.kind).toBe("reading.correct");
});

test("a typed note and other kinds are not readings", () => {
  expect(decodeReadingEvent(entryOf("note.text", { v: 1, page: "p1", region: { id: "r", ...BOX }, text: "F = ma", source: "typed" }))).toBeNull();
  expect(decodeReadingEvent(entryOf("note.text", { v: 1, page: "p1", region: { id: "r", ...BOX }, text: '{"lara":"other","v":1}', source: "typed" }))).toBeNull();
  expect(decodeReadingEvent(entryOf("page.rename", { v: 1, page: "p1", title: "t" }))).toBeNull();
});

test("a reading too large for one log entry is refused and nothing is written", async () => {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const store = createReadingStore({ log, now: () => 1, newId: counterIds() });
  const huge: Reading = { ...READING, blocks: [{ kind: "text", text: "é".repeat(140_000), doubt: 0, doubts: [] }] };
  await expect(store.add({ page: "p1", strokeIds: [], box: BOX, reading: huge })).rejects.toBeInstanceOf(ReadingInputError);
  expect(log.head()).toBe(0);
});
