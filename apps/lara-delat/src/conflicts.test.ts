import { expect, test } from "bun:test";
import { conflicts, type LoggedEntry } from "./conflicts.ts";
import type { Json } from "./entry.ts";

let n = 0;
function logged(at: number, device: string, seq: number, kind: string, payload: Json): LoggedEntry {
  n += 1;
  const id = "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  return { at, entry: { id, device, seq, time: 0, kind, payload } };
}

test("two renames of one page that did not see each other conflict; both are kept", () => {
  const a = logged(1, "ipad", 1, "page.rename", { v: 1, page: "p1", title: "A" });
  const b = logged(2, "mac-page", 1, "page.rename", { v: 1, page: "p1", title: "B" });
  expect(conflicts([a, b])).toEqual([{ target: "page:p1", a: a.entry.id, b: b.entry.id }]);
});

test("an entry written after pulling the other does not conflict", () => {
  const a = logged(1, "ipad", 1, "page.rename", { v: 1, page: "p1", title: "A" });
  const b = logged(2, "mac-page", 1, "page.rename", { v: 1, page: "p1", title: "B", meta: { seen: "1.1" } });
  const c = logged(3, "phone", 1, "page.rename", { v: 1, page: "p1", title: "C", meta: { seen: "1.1" } });
  // c saw a but not b: c and b conflict, a conflicts with nothing.
  expect(conflicts([a, b, c])).toEqual([{ target: "page:p1", a: b.entry.id, b: c.entry.id }]);
});

test("one device's own entries never conflict, and different targets never do", () => {
  const a = logged(1, "ipad", 1, "stroke.hide", { v: 1, page: "p1", ids: ["s1"] });
  const b = logged(2, "ipad", 2, "stroke.show", { v: 1, page: "p1", ids: ["s1"] });
  const c = logged(3, "mac-page", 1, "stroke.hide", { v: 1, page: "p1", ids: ["s2"] });
  const d = logged(4, "mac-page", 2, "note.text", { v: 1, page: "p1", region: { id: "r", x: 0, y: 0, w: 1, h: 1 }, text: "", source: "typed" });
  const e = logged(5, "ipad", 3, "future.kind", { anything: true });
  const f = logged(6, "ipad", 4, "page.rename", "not an object");
  expect(conflicts([a, b, c, d, e, f])).toEqual([]);
});

test("a hide and a show of one stroke at the same time conflict once per target", () => {
  const a = logged(1, "ipad", 1, "stroke.hide", { v: 1, page: "p1", ids: ["s1", "s1"] });
  const b = logged(2, "phone", 1, "stroke.show", { v: 1, page: "p1", ids: ["s1"] });
  expect(conflicts([b, a])).toEqual([{ target: "stroke:p1/s1", a: a.entry.id, b: b.entry.id }]);
});
