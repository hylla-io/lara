import { expect, test } from "bun:test";
import { BUILTIN_HAND } from "handstil";
import { createTrainer, joinProgress, loadTrainer, saveTrainer, splitProgress } from "handstil/trainer";
import { changeOf, sha256Hex } from "lara-delat";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { createHandStore, HandInputError, HandStoreError, HandTooLargeError, KIND_HAND_SAVE, MAX_HAND_BYTES, MAX_PROGRESS_BYTES } from "./hand.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const HAND = JSON.parse(JSON.stringify(BUILTIN_HAND)) as Record<string, unknown>;
const PROGRESS = JSON.parse(saveTrainer(createTrainer({ queue: ["a", "b"] }))) as Record<string, unknown>;
// What the page sends and what GET answers: the progress with no hand inside.
const APART = JSON.parse(splitProgress(JSON.stringify(PROGRESS)).progress) as Record<string, unknown>;

async function setup(caps?: { maxBytes: number }) {
  const blobFiles = memoryBlobFiles();
  const blobs = await openBlobStore({ files: blobFiles });
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles(), ...(caps ? { caps: { maxPages: 10, maxBytes: caps.maxBytes, otherBytes: () => 0 } } : {}) });
  const handFile = memoryTextFile();
  const progressFile = memoryTextFile();
  const store = createHandStore({ handFile, progressFile, blobs, log, now: () => 7000, newId: counterIds() });
  return { store, log, blobFiles, handFile, progressFile };
}

test("a saved hand and progress read back, are logged as hand.save by hash, and kept as blobs", async () => {
  const s = await setup();
  expect(await s.store.get()).toEqual({ hand: null, progress: null });
  await s.store.put(HAND, APART);
  expect(await s.store.get()).toEqual({ hand: HAND, progress: APART });
  const [logged] = await s.log.all();
  const handHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(HAND)));
  expect(logged!.entry.kind).toBe(KIND_HAND_SAVE);
  expect(logged!.entry.time).toBe(7000);
  const payload = logged!.entry.payload as Record<string, unknown>;
  expect(payload.v).toBe(1);
  expect(payload.hand).toBe(handHash);
  expect(typeof payload.progress).toBe("string");
  expect(new TextDecoder().decode(s.blobFiles.data.get(handHash))).toBe(JSON.stringify(HAND));
  // lara-delat reads the entry as a hand.save aimed at the hand.
  expect(changeOf(logged!.entry)).toMatchObject({ kind: "hand.save", v: 1, hand: handHash, progress: payload.progress });
});

test("a save without progress keeps the stored progress and logs none", async () => {
  const s = await setup();
  await s.store.put(HAND, APART);
  const other = { ...HAND, name: "other" };
  await s.store.put(other);
  expect(await s.store.get()).toEqual({ hand: other, progress: APART });
  const last = (await s.log.all()).at(-1)!.entry.payload as Record<string, unknown>;
  expect("progress" in last).toBe(false);
});

test("progress sent apart from the hand is joined with it, checked by loadTrainer, and stored apart", async () => {
  const s = await setup();
  await s.store.put(HAND, APART);
  expect(s.progressFile.text).toBe(JSON.stringify(APART) + "\n");
  expect(JSON.parse(s.progressFile.text!)).not.toHaveProperty("hand");
  // Joined again with the stored hand, the trainer loads it.
  const joined = joinProgress({ hand: s.handFile.text!.trim(), progress: s.progressFile.text!.trim() });
  expect(loadTrainer(joined).queue).toEqual(["a", "b"]);
});

test("progress sent whole, with a hand inside, is stored apart; a file kept whole earlier reads back apart", async () => {
  const s = await setup();
  await s.store.put(HAND, PROGRESS);
  expect((await s.store.get()).progress).toEqual(APART);
  expect(JSON.parse(s.progressFile.text!)).not.toHaveProperty("hand");
  s.progressFile.text = JSON.stringify(PROGRESS);
  expect((await s.store.get()).progress).toEqual(APART);
});

test("handstil checks the hand and the progress; a refusal carries handstil's message and saves nothing", async () => {
  const s = await setup();
  const glyphs = HAND.glyphs as Record<string, unknown>;
  const bad: unknown[] = [
    null,
    [],
    "x",
    { ...HAND, format: "other" },
    { ...HAND, version: "1" },
    { ...HAND, version: 0 },
    { ...HAND, version: 99 },
    { ...HAND, glyphs: { ...glyphs, a: "not a list" } },
    { ...HAND, glyphs: { ...glyphs, a: [{ advance: 0.5, paths: [[{ x: "left", y: 0 }]] }] } },
    { ...HAND, settings: { slant: 6 } },
  ];
  for (const hand of bad) await expect(s.store.put(hand)).rejects.toBeInstanceOf(HandInputError);
  await expect(s.store.put({ ...HAND, version: 99 })).rejects.toThrow("handstil: version:");
  for (const p of [PROGRESS, APART]) {
    await expect(s.store.put(HAND, { ...p, format: "handstil.hand" })).rejects.toBeInstanceOf(HandInputError);
    await expect(s.store.put(HAND, { ...p, version: 7 })).rejects.toThrow("handstil: version:");
    await expect(s.store.put(HAND, { ...p, queue: [] })).rejects.toBeInstanceOf(HandInputError);
    await expect(s.store.put(HAND, { ...p, entries: { a: { status: "done", samples: [] } } })).rejects.toThrow("handstil: entries.a.status");
  }
  await expect(s.store.put(HAND, { ...APART, hand: "not a hand" })).rejects.toBeInstanceOf(HandInputError);
  expect(s.handFile.writes).toBe(0);
  expect((await s.log.all()).length).toBe(0);
});

test("a hand over 4 MiB or progress over 8 MiB is too large, before handstil reads it", async () => {
  const s = await setup();
  await expect(s.store.put({ ...HAND, name: "x".repeat(MAX_HAND_BYTES) })).rejects.toBeInstanceOf(HandTooLargeError);
  await expect(s.store.put(HAND, { ...PROGRESS, pad: "x".repeat(MAX_PROGRESS_BYTES) })).rejects.toBeInstanceOf(HandTooLargeError);
  expect(s.handFile.writes).toBe(0);
});

test("a full log refuses the save and leaves the files as they were", async () => {
  const s = await setup({ maxBytes: 10 });
  await expect(s.store.put(HAND)).rejects.toThrow("cap");
  expect(s.handFile.writes).toBe(0);
});

test("a stored file that does not read is a store error", async () => {
  const s = await setup();
  s.handFile.text = "{";
  await expect(s.store.get()).rejects.toBeInstanceOf(HandStoreError);
  s.handFile.text = JSON.stringify({ format: "nope" });
  await expect(s.store.get()).rejects.toBeInstanceOf(HandStoreError);
});
