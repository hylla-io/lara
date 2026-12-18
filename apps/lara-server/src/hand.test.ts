import { expect, test } from "bun:test";
import { sha256Hex } from "lara-delat";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { createHandStore, HandInputError, HandStoreError, KIND_HAND_SAVE, MAX_HAND_BYTES } from "./hand.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const HAND = { format: "handstil.hand", version: 1, name: "mine", settings: { slant: 6 }, glyphs: { a: [] } };
const PROGRESS = { format: "handstil.trainer", version: 1, queue: ["a"], entries: {} };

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
  await s.store.put(HAND, PROGRESS);
  expect(await s.store.get()).toEqual({ hand: HAND, progress: PROGRESS });
  const [logged] = await s.log.all();
  const handHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(HAND)));
  expect(logged!.entry.kind).toBe(KIND_HAND_SAVE);
  expect(logged!.entry.time).toBe(7000);
  const payload = logged!.entry.payload as Record<string, unknown>;
  expect(payload.v).toBe(1);
  expect(payload.hand).toBe(handHash);
  expect(typeof payload.progress).toBe("string");
  expect(new TextDecoder().decode(s.blobFiles.data.get(handHash))).toBe(JSON.stringify(HAND));
});

test("a save without progress keeps the stored progress and logs none", async () => {
  const s = await setup();
  await s.store.put(HAND, PROGRESS);
  const other = { ...HAND, name: "other" };
  await s.store.put(other);
  expect(await s.store.get()).toEqual({ hand: other, progress: PROGRESS });
  const last = (await s.log.all()).at(-1)!.entry.payload as Record<string, unknown>;
  expect("progress" in last).toBe(false);
});

test("only the outline is checked: format, a version number, and at most 4 MiB", async () => {
  const s = await setup();
  const bad: unknown[] = [null, [], "x", { ...HAND, format: "other" }, { ...HAND, version: "1" }, { ...HAND, version: 0 }, { ...HAND, glyphs: { a: "x".repeat(MAX_HAND_BYTES) } }];
  for (const hand of bad) await expect(s.store.put(hand)).rejects.toBeInstanceOf(HandInputError);
  await expect(s.store.put(HAND, { ...PROGRESS, format: "handstil.hand" })).rejects.toBeInstanceOf(HandInputError);
  expect(s.handFile.writes).toBe(0);
  expect((await s.log.all()).length).toBe(0);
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
