import { expect, test } from "bun:test";
import type { Entry, Json } from "lara-delat";
import { CapError, highestOf, openChangeLog } from "./changelog.ts";
import { encode, memoryLogFiles } from "./test-fakes.ts";

const PATH = "/data/log/changes.jsonl";
let n = 0;
function entry(device: string, seq: number, payload: Json = { v: 1, page: "p1", title: "t" }, kind = "page.rename"): Entry {
  n += 1;
  return { id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), device, seq, time: 1, kind, payload };
}

test("append is idempotent by entry id and answers every id it holds", async () => {
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const a = entry("ipad", 1);
  const b = entry("ipad", 2);
  const first = await log.append([a, b]);
  expect(first.have).toEqual([a.id, b.id]);
  expect(first.added.map((x) => x.at)).toEqual([1, 2]);
  const again = await log.append([b, a, b]);
  expect(again.have).toEqual([b.id, a.id]);
  expect(again.added).toEqual([]);
  expect(new TextDecoder().decode(files.data.get(PATH)).trim().split("\n").length).toBe(2);
  expect(log.head()).toBe(2);
});

test("the index is rebuilt on start; a cut last line is skipped and the next line starts clean", async () => {
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const a = entry("ipad", 1);
  await log.append([a]);
  await files.append(PATH, encode('{"at":2,"entry":{"id":'));
  const reopened = await openChangeLog({ dir: "/data", files });
  expect(reopened.skipped).toBe(1);
  expect(reopened.head()).toBe(1);
  expect((await reopened.append([a])).added).toEqual([]);
  const b = entry("ipad", 2);
  await reopened.append([b]);
  const third = await openChangeLog({ dir: "/data", files });
  expect(third.skipped).toBe(1);
  expect((await third.all()).map((x) => [x.at, x.entry.id])).toEqual([
    [1, a.id],
    [2, b.id],
  ]);
});

test("pull gives other devices' entries in arrival order, page by page", async () => {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const list = [entry("ipad", 1), entry("phone", 1), entry("ipad", 2), entry("mac-page", 1), entry("phone", 2)];
  await log.append(list);
  const p1 = await log.pull({ device: "ipad", after: "", limit: 2 });
  expect(p1.entries.map((e) => e.id)).toEqual([list[1]!.id, list[3]!.id]);
  expect(p1.cursor).toBe("1.4");
  expect(p1.more).toBe(true);
  const p2 = await log.pull({ device: "ipad", after: p1.cursor, limit: 2 });
  expect(p2).toEqual({ v: 1, entries: [list[4]!], cursor: "1.5", more: false });
  const p3 = await log.pull({ device: "ipad", after: p2.cursor, limit: 2 });
  expect(p3).toEqual({ v: 1, entries: [], cursor: "1.5", more: false });
  await expect(log.pull({ device: "ipad", after: "zzz", limit: 2 })).rejects.toThrow("cursor");
  await expect(log.pull({ device: "ipad", after: "1.9", limit: 2 })).rejects.toThrow("past the end");
});

test("seq gaps are found and reported, not refused", async () => {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const r = await log.append([entry("ipad", 1), entry("ipad", 2), entry("ipad", 5), entry("phone", 2)]);
  expect(r.added.length).toBe(4);
  expect(r.gaps).toEqual([
    { device: "ipad", missing: [[3, 4]] },
    { device: "phone", missing: [[1, 1]] },
  ]);
  await log.append([entry("ipad", 3), entry("ipad", 4)]);
  expect(log.gaps()).toEqual([{ device: "phone", missing: [[1, 1]] }]);
});

test("caps refuse the whole batch and write nothing", async () => {
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files, caps: { maxPages: 2, maxBytes: 2000, otherBytes: () => 0 } });
  await log.append([entry("ipad", 1, { v: 1, page: "p1", title: "a" }), entry("ipad", 2, { v: 1, page: "p2", title: "b" })]);
  const before = files.appends;
  await expect(log.append([entry("ipad", 3, { v: 1, page: "p1", title: "c" }), entry("ipad", 4, { v: 1, page: "p3", title: "d" })])).rejects.toBeInstanceOf(CapError);
  await expect(log.append([entry("ipad", 3, { v: 1, page: "p1", title: "x".repeat(2000) })])).rejects.toThrow("stored bytes");
  expect(files.appends).toBe(before);
  expect(log.pages()).toBe(2);
  expect((await log.append([entry("ipad", 3, { v: 1, page: "p1", title: "ok" })])).added.length).toBe(1);
});

test("two devices renaming one page are both kept, and reported as a conflict", async () => {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const a = entry("ipad", 1, { v: 1, page: "p1", title: "Physics" });
  const b = entry("phone", 1, { v: 1, page: "p1", title: "Fysik" });
  const c = entry("phone", 2, { v: 1, page: "p1", title: "Fysik 2", meta: { seen: "1.2" } });
  await log.append([a]);
  await log.append([b]);
  await log.append([c]);
  expect((await log.all()).length).toBe(3);
  expect(await log.conflicts()).toEqual([{ target: "page:p1", a: a.id, b: b.id }]);
});


test("an append that fails halfway leaves the index true to the file", async () => {
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const a = entry("ipad", 1);
  await log.append([a]);
  const b = entry("ipad", 2, { v: 1, page: "p1", title: "half" });
  const c = entry("ipad", 3, { v: 1, page: "p1", title: "whole" });
  // The first line of the batch and part of the second reach the file.
  const firstLine = JSON.stringify({ at: 2, entry: b }).length + 1;
  files.failNextAfter = firstLine + 10;
  await expect(log.append([b, c])).rejects.toThrow("no space");
  const d = entry("ipad", 4, { v: 1, page: "p1", title: "after" });
  const r = await log.append([c, d]);
  expect(r.added.map((x) => x.entry.id)).toEqual([c.id, d.id]);
  expect((await log.all()).map((x) => [x.at, x.entry.id])).toEqual([
    [1, a.id],
    [2, b.id],
    [3, c.id],
    [4, d.id],
  ]);
  const reopened = await openChangeLog({ dir: "/data", files });
  expect(reopened.skipped).toBe(1);
  expect((await reopened.all()).map((x) => x.entry.id)).toEqual([a.id, b.id, c.id, d.id]);
});

test("when the file cannot be read again after a failed append, the next write reads it first", async () => {
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files });
  await log.append([entry("ipad", 1)]);
  files.failNextAfter = 5;
  files.failReads = true;
  const b = entry("ipad", 2);
  await expect(log.append([b])).rejects.toThrow("no space");
  await expect(log.append([b])).rejects.toThrow("does not answer");
  files.failReads = false;
  const r = await log.append([b]);
  expect(r.added.length).toBe(1);
  expect((await log.all()).map((x) => x.entry.id).at(-1)).toBe(b.id);
});

test("rows and select read the index without reading every entry", async () => {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const a = entry("ipad", 1, { v: 1, page: "p1", title: "a" });
  const b = entry("ipad", 2, { v: 1, page: "p2", title: "b" });
  await log.append([a, b]);
  expect(log.rows().map((r) => [r.page, r.kind, r.time])).toEqual([
    ["p1", "page.rename", 1],
    ["p2", "page.rename", 1],
  ]);
  expect((await log.select((r) => r.page === "p2")).map((x) => x.entry.id)).toEqual([b.id]);
});

test("the highest seq of a device with a million entries is found without overflowing the stack", () => {
  expect(highestOf([])).toBe(0);
  expect(highestOf(new Set([3, 9, 4]))).toBe(9);
  const many = new Set<number>();
  for (let i = 1; i <= 1_000_000; i++) many.add(i);
  expect(highestOf(many)).toBe(1_000_000);
});
