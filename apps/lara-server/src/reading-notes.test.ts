import { expect, test } from "bun:test";
import { READING_VERSION, type Reading } from "blicka";
import { changeOf, type Entry, type Json } from "lara-delat";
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
    { kind: "correction", page: "p1", id: "r1", box: BOX, blocks: READING.blocks, reason: "my-change" },
  ];
  for (const event of events) {
    const { kind, payload } = encodeReadingEvent(event, "c1");
    const entry = entryOf(kind, payload);
    expect(changeOf(entry)).not.toBeNull();
    expect(decodeReadingEvent(entry)).toEqual(event);
  }
});

test("entries already in the log, written in the note form, still decode", () => {
  const text = JSON.stringify({ lara: "reading", v: 1, strokeIds: ["s1"], reading: READING });
  const entry = entryOf("note.text", { v: 1, page: "p1", region: { id: "r1", ...BOX }, text, source: "converted", meta: { seen: "c0" } });
  expect(decodeReadingEvent(entry)).toEqual({ kind: "reading", page: "p1", id: "r1", box: BOX, strokeIds: ["s1"], reading: READING });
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
