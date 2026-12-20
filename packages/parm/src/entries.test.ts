import { describe, expect, test } from "bun:test";
import { changeOf, itemTarget, ParmError, payloadOf, readParm, targetsOf } from "./entries.ts";

const set = (p: Record<string, unknown>) => ({ v: 1, project: "math", base: [], ...p });

describe("readParm accepts", () => {
  test.each([
    ["a creation", "parm.project.set", set({ name: "Math", order: "k", icon: "calculator", colour: "blue" })],
    ["a rename", "parm.project.set", set({ name: "Mathematics", base: ["e1"] })],
    ["a colour taken away", "parm.project.set", set({ colour: null })],
    ["an icon taken away", "parm.project.set", set({ icon: null })],
    ["archive", "parm.project.set", set({ archived: true })],
    ["unarchive", "parm.project.set", set({ archived: false })],
    ["a restore", "parm.project.set", set({ restore: true, base: ["e9"] })],
    ["the default project renamed", "parm.project.set", set({ project: "notes", name: "Inbox" })],
    ["meta.seen", "parm.project.set", set({ name: "Math", meta: { seen: "1.40" } })],
    ["a remove", "parm.project.remove", { v: 1, project: "math", base: ["e1"] }],
    ["a page move", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", from: "notes", base: [] }],
    ["an explainer move without from", "parm.item.move", { v: 1, item: { kind: "explainer", id: "x-1" }, to: "math", base: [] }],
    ["a tutor talk move", "parm.item.move", { v: 1, item: { kind: "tutor-talk", id: "concept:limits" }, to: "notes", base: [] }],
    ["a pin", "parm.pin.set", { v: 1, project: "math", track: "calculus", pinned: true, base: [] }],
    ["an unpin", "parm.pin.set", { v: 1, project: "math", track: "calculus", pinned: false, base: ["e3"] }],
  ] as const)("%s", (_what, kind, payload) => {
    const change = readParm(kind, payload);
    expect(change.kind).toBe(kind);
    // The payload of the change read is the payload written.
    expect(payloadOf(change)).toEqual(payload as Record<string, unknown>);
  });
});

describe("readParm refuses", () => {
  test.each([
    ["an unknown kind", "parm.project.rename", set({ name: "x" }), "not a pärm kind"],
    ["a payload that is no object", "parm.project.set", [1], "must be an object"],
    ["another v", "parm.project.set", set({ v: 2, name: "x" }), "v must be 1"],
    ["no base", "parm.project.set", { v: 1, project: "math", name: "x" }, "lacks base"],
    ["a set that changes nothing", "parm.project.set", set({}), "at least one field"],
    ["an unknown key", "parm.project.set", set({ name: "x", owner: "me" }), "unknown key owner"],
    ["a bad project id", "parm.project.set", set({ project: "Math", name: "x" }), "project id"],
    ["an empty name", "parm.project.set", set({ name: "" }), "a name"],
    ["an untrimmed name", "parm.project.set", set({ name: "x " }), "a name"],
    ["a name too long", "parm.project.set", set({ name: "x".repeat(81) }), "a name"],
    ["a colour not named", "parm.project.set", set({ colour: "#ff0000" }), "colour"],
    ["an icon not named", "parm.project.set", set({ icon: "skull" }), "icon"],
    ["a bad order key", "parm.project.set", set({ order: "V0" }), "order"],
    ["archived not a boolean", "parm.project.set", set({ archived: "yes" }), "archived"],
    ["restore false", "parm.project.set", set({ restore: false }), "restore"],
    ["the default archived", "parm.project.set", set({ project: "notes", archived: true }), "cannot be archived"],
    ["the default restored", "parm.project.set", set({ project: "notes", restore: true }), "never removed"],
    ["the default removed", "parm.project.remove", { v: 1, project: "notes", base: [] }, "cannot be removed"],
    ["a base too long", "parm.project.remove", { v: 1, project: "math", base: Array.from({ length: 17 }, (_, i) => "e" + i) }, "base"],
    ["a base of no ids", "parm.project.remove", { v: 1, project: "math", base: [""] }, "base"],
    ["a track moved", "parm.item.move", { v: 1, item: { kind: "course-track", id: "c" }, to: "math", base: [] }, "pinned, not moved"],
    ["an unknown item kind", "parm.item.move", { v: 1, item: { kind: "video", id: "c" }, to: "math", base: [] }, "item kind"],
    ["an item id too long", "parm.item.move", { v: 1, item: { kind: "page", id: "p".repeat(129) }, to: "math", base: [] }, "item id"],
    ["a move to no project", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "", base: [] }, "project id"],
    ["a bad from", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", from: 3, base: [] }, "project id"],
    ["pinned not a boolean", "parm.pin.set", { v: 1, project: "math", track: "c", pinned: 1, base: [] }, "pinned"],
    ["a bad meta", "parm.pin.set", { v: 1, project: "math", track: "c", pinned: true, base: [], meta: { seen: 4 } }, "meta.seen"],
  ] as const)("%s", (_what, kind, payload, words) => {
    let error: unknown;
    try {
      readParm(kind, payload);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ParmError);
    expect((error as Error).message).toContain(words);
  });
});

test("changeOf passes other kinds over", () => {
  expect(changeOf({ kind: "page.create", payload: { v: 1 } })).toBeNull();
  expect(changeOf({ kind: "parm.pin.set", payload: { v: 1, project: "m", track: "t", pinned: true, base: [] } })?.kind).toBe("parm.pin.set");
});

test.each([
  ["parm.project.set", set({ name: "M", colour: "red", order: "k" }), ["parm.project:math/name", "parm.project:math/colour", "parm.project:math/order"]],
  ["parm.project.set", set({ restore: true }), ["parm.project:math/life"]],
  ["parm.project.set", set({ archived: true, icon: null }), ["parm.project:math/icon", "parm.project:math/archived"]],
  ["parm.project.remove", { v: 1, project: "math", base: [] }, ["parm.project:math/life"]],
  ["parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] }, [itemTarget({ kind: "page", id: "p1" })]],
  ["parm.pin.set", { v: 1, project: "math", track: "calc", pinned: true, base: [] }, ["parm.pin:math/calc"]],
] as const)("targets of %s %p", (kind, payload, want) => {
  expect(targetsOf(readParm(kind, payload))).toEqual([...want]);
});
