import { expect, test } from "bun:test";
import type { LoggedEntry } from "./conflicts.ts";
import type { Entry, Json } from "./entry.ts";
import { changeOf, readChange } from "./kinds.ts";
import { pageLives } from "./page-life.ts";
import { pageRowsOf, foldPageListOf } from "./board.ts";
import { asStub, ownerOf, purgedOwners, stubPurgedOwners } from "./purge.ts";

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
