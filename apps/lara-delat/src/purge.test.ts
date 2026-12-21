import { expect, test } from "bun:test";
import type { LoggedEntry } from "./conflicts.ts";
import type { Entry, Json } from "./entry.ts";
import { changeOf, readChange } from "./kinds.ts";
import { pageLives } from "./page-life.ts";
import { pageRowsOf, foldPageListOf } from "./board.ts";
import { asStub, lostNotes, ownerOf, purgedOwners, stubPurgedOwners } from "./purge.ts";

let n = 0;
const e = (kind: string, payload: Record<string, Json>, o: Partial<Entry> = {}): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), device: "dev", seq: n, time: 1000 + n, kind, payload: { v: 1, ...payload }, ...o } };
};

test("what belongs to a page or a project: the page's own entries and its preview and pin; a project's own entries, not a move", () => {
  expect(ownerOf("stroke.add", { v: 1, page: "alg" })).toBe("page:alg");
  expect(ownerOf("canvas.view.set", { v: 1, page: "alg" })).toBe("page:alg");
  expect(ownerOf("library.thumb", { v: 1, of: "alg" })).toBe("page:alg");
  expect(ownerOf("parm.project.set", { v: 1, project: "geo" })).toBe("project:geo");
  expect(ownerOf("parm.pin.set", { v: 1, project: "geo", track: "t" })).toBe("project:geo");
  expect(ownerOf("parm.item.move", { v: 1, item: { kind: "page", id: "alg" }, to: "geo" })).toBeNull();
  // The default project is never deleted, so nothing belongs to it.
  expect(ownerOf("parm.project.set", { v: 1, project: "notes" })).toBeNull();
  expect(ownerOf("settings.set", { v: 1, patch: {} })).toBeNull();
  expect(ownerOf("hand.save", { v: 1, hand: "a" })).toBeNull();
});

test("the purge kinds and the stub read exactly; a stub names one owner", () => {
  expect(readChange("page.purge", { v: 1, page: "alg" })).toEqual({ kind: "page.purge", v: 1, page: "alg" });
  expect(readChange("project.purge", { v: 1, project: "geo" })).toEqual({ kind: "project.purge", v: 1, project: "geo" });
  expect(readChange("purged", { v: 1, page: "alg" })).toEqual({ kind: "purged", v: 1, page: "alg" });
  expect(() => readChange("purged", { v: 1, page: "alg", project: "geo" })).toThrow();
  expect(() => readChange("purged", { v: 1 })).toThrow();
  expect(() => readChange("page.purge", { v: 1, page: "alg", extra: 1 })).toThrow();
});

test("a purge is the last word on a page's life, whatever its order among removes and restores", () => {
  const rm = e("page.remove", { page: "alg" });
  const purge = e("page.purge", { page: "alg" });
  const restore = e("page.restore", { page: "alg" }, { time: 999_999 });
  const rows = pageRowsOf([rm, purge, restore]);
  expect(pageLives(rows, [rm.entry, purge.entry, restore.entry]).get("alg")).toEqual({ removed: true, removedAt: purge.entry.time, purged: true });
  // With no later restore, it says when it was deleted.
  expect(pageLives(pageRowsOf([rm, purge]), [rm.entry, purge.entry]).get("alg")).toEqual({ removed: true, removedAt: rm.entry.time, purged: true });
  // In neither list.
  const list = foldPageListOf([e("page.create", { page: "alg", title: "Algebra" }), rm, purge, restore, e("page.create", { page: "bio", title: "Biology" })]);
  expect(list.pages.map((p) => p.id)).toEqual(["bio"]);
  expect(list.removed).toEqual([]);
  // Its id is given, so a device can clear what it keeps of it.
  expect(list.purged).toEqual(["alg"]);
});

test("a page of stubs alone, whose purge has not been pulled yet, is in no list: never a blank note named by its id", () => {
  const stubs = [e("purged", { page: "alg" }), e("purged", { page: "alg" })];
  const bio = e("page.create", { page: "bio", title: "Biology" });
  expect(foldPageListOf([...stubs, bio])).toMatchObject({ pages: [{ id: "bio" }], removed: [], purged: [] });
  // One real entry among them, and it is a page.
  expect(foldPageListOf([...stubs, e("stroke.add", { page: "alg", stroke: { v: 1, id: "s1" } })]).pages.map((p) => p.id)).toEqual(["alg"]);
});

test("a purge says which writes the Mac held; what this device wrote past them is lost, told by note and strokes", () => {
  const add = (page: string, id: string, device: string, seq: number) => e("stroke.add", { page, stroke: { v: 1, id } }, { device, seq });
  const made = e("page.create", { page: "alg", title: "Algebra" }, { device: "mac-page", seq: 1 });
  const held = add("alg", "s1", "ipad", 4);
  const late = [add("alg", "s2", "ipad", 5), add("alg", "s3", "ipad", 6), e("section.add", { page: "alg", section: "t" }, { device: "ipad", seq: 7 })];
  const purge = e("page.purge", { page: "alg", upto: { "mac-page": 1, ipad: 4 } });
  expect(readChange("page.purge", purge.entry.payload)).toMatchObject({ upto: { "mac-page": 1, ipad: 4 } });
  expect(lostNotes([made, held, ...late, purge])).toEqual([{ page: "alg", title: "Algebra", strokes: 2 }]);
  // Nothing past it, another note, a view or a preview: nothing lost.
  expect(lostNotes([made, held, purge, add("bio", "s9", "ipad", 8), e("canvas.view.set", { page: "alg" }, { device: "ipad", seq: 9 })])).toEqual([]);
  // Once they are stubs there is nothing more to say, so it is told once.
  expect(lostNotes(stubPurgedOwners([made, held, ...late, purge]))).toEqual([]);
  // A device the Mac had never heard from: all it wrote is lost.
  expect(lostNotes([add("alg", "n1", "phone", 1), purge])).toEqual([{ page: "alg", title: null, strokes: 1 }]);
});

test("a device's board: every entry of what a purge names becomes its stub, the purge stays, everything else is the same object", () => {
  const add = e("stroke.add", { page: "alg", stroke: { v: 1, id: "s1", pts: [1, 2, 3] } });
  const thumb = e("library.thumb", { of: "alg", blob: "a".repeat(64) });
  const other = e("stroke.add", { page: "bio", stroke: { v: 1, id: "s2" } });
  const proj = e("parm.project.set", { project: "geo", name: "Geometry", base: [] });
  const before = [add, thumb, other, proj];
  expect(stubPurgedOwners(before)).toBe(before);
  const purge = e("page.purge", { page: "alg" });
  const ppurge = e("project.purge", { project: "geo" });
  const after = stubPurgedOwners([...before, purge, ppurge]);
  expect(after.map((x) => x.entry.kind)).toEqual(["purged", "purged", "stroke.add", "purged", "page.purge", "project.purge"]);
  expect(after[0]!.entry).toEqual({ ...add.entry, kind: "purged", payload: { v: 1, page: "alg" } });
  expect(after[1]!.entry.payload).toEqual({ v: 1, page: "alg" });
  expect(after[3]!.entry.payload).toEqual({ v: 1, project: "geo" });
  expect(after[2]).toBe(other);
  expect(JSON.stringify(after)).not.toContain("Geometry");
  expect(changeOf(after[0]!.entry)).toEqual({ kind: "purged", v: 1, page: "alg" });
  expect(purgedOwners(after.map((x) => x.entry))).toEqual(new Set(["page:alg", "project:geo"]));
  expect(asStub(purge.entry, new Set(["page:alg"]))).toBe(purge.entry);
});
