import { describe, expect, test } from "bun:test";
import { fold } from "./fold.ts";
import { type ItemMove, readParm } from "./entries.ts";
import { MAX_PROJECTS } from "./model.ts";
import { admit, followsPage, isStaleMove, moveItem, newProject, pinTrack, removeProject, restoreProject, setProject } from "./rules.ts";
import { TestLog } from "./test-log.ts";

function world(): TestLog {
  const log = new TestLog();
  log.put("a", newProject(log.view(), "math", { name: "Math" }));
  log.put("a", newProject(log.view(), "gone", { name: "Gone" }));
  log.put("a", removeProject(log.view(), "gone"));
  return log;
}

describe("admit", () => {
  const v = world().view();
  test.each([
    ["a new project with a name", { kind: "parm.project.set", v: 1, project: "home", name: "Home", base: [] }, null],
    ["a new project with no name", { kind: "parm.project.set", v: 1, project: "home", colour: "red", base: [] }, "needs a name"],
    ["a rename", { kind: "parm.project.set", v: 1, project: "math", name: "M", base: [] }, null],
    ["a rename of the default", { kind: "parm.project.set", v: 1, project: "notes", name: "Inbox", base: [] }, null],
    ["a change to a removed project", { kind: "parm.project.set", v: 1, project: "gone", name: "x", base: [] }, "Restore it first"],
    ["a restore", { kind: "parm.project.set", v: 1, project: "gone", restore: true, base: [] }, null],
    ["a restore of a live project", { kind: "parm.project.set", v: 1, project: "math", restore: true, base: [] }, "not deleted"],
    ["a remove", { kind: "parm.project.remove", v: 1, project: "math", base: [] }, null],
    ["a remove of a removed one", { kind: "parm.project.remove", v: 1, project: "gone", base: [] }, "does not exist"],
    ["a move", { kind: "parm.item.move", v: 1, item: { kind: "page", id: "p" }, to: "math", base: [] }, null],
    ["a move to a removed project", { kind: "parm.item.move", v: 1, item: { kind: "page", id: "p" }, to: "gone", base: [] }, "does not exist"],
    ["a move to an unknown one", { kind: "parm.item.move", v: 1, item: { kind: "page", id: "p" }, to: "nope", base: [] }, "does not exist"],
    ["a pin", { kind: "parm.pin.set", v: 1, project: "math", track: "t", pinned: true, base: [] }, null],
    ["a pin to a removed project", { kind: "parm.pin.set", v: 1, project: "gone", track: "t", pinned: true, base: [] }, "does not exist"],
  ] as const)("%s", (_what, change, words) => {
    const out = admit(v, change as never);
    if (words === null) expect(out).toBeNull();
    else expect(out).toContain(words);
  });

  test("at MAX_PROJECTS, a new one is refused; a change to one that exists is not", () => {
    const entries = Array.from({ length: MAX_PROJECTS - 1 }, (_, i) => ({ id: "e" + i, device: "d", seq: i + 1, time: i, kind: "parm.project.set", payload: { v: 1, project: "p" + i, name: "P" + i, base: [] } }));
    const full = fold(entries);
    expect(full.projects.length).toBe(MAX_PROJECTS);
    expect(admit(full, { kind: "parm.project.set", v: 1, project: "one-more", name: "x", base: [] })).toContain("200 projects");
    expect(admit(full, { kind: "parm.project.set", v: 1, project: "p3", name: "x", base: [] })).toBeNull();
    // A removed project frees its place.
    const freed = fold([...entries, { id: "r", device: "d", seq: 999, time: 999, kind: "parm.project.remove", payload: { v: 1, project: "p3", base: [] } }]);
    expect(admit(freed, { kind: "parm.project.set", v: 1, project: "one-more", name: "x", base: [] })).toBeNull();
  });
});

describe("the writes the page makes", () => {
  test("every builder makes an entry that reads back and names the heads it replaces", () => {
    const log = world();
    const a = log.put("a", setProject(log.view(), "math", { name: "Maths" }));
    const b = log.put("a", setProject(log.view(), "math", { name: "Mathematics", colour: "red" }));
    expect(readParm(b.kind, b.payload).base).toEqual([a.id]);
    const writes = [
      newProject(log.view(), "home", { name: "Home", icon: "home", colour: "green" }),
      setProject(log.view(), "math", { archived: true }),
      removeProject(log.view(), "math"),
      restoreProject(log.view(), "gone"),
      moveItem(log.view(), { kind: "page", id: "p1" }, "math"),
      pinTrack(log.view(), "math", "calc", true),
    ];
    for (const w of writes) expect(() => readParm(w.kind, w.payload)).not.toThrow();
    expect(restoreProject(log.view(), "gone").payload.base.length).toBe(1);
  });

  test("a builder refuses to make what the reader would refuse", () => {
    const v = world().view();
    expect(() => newProject(v, "Bad Id", { name: "x" })).toThrow();
    expect(() => newProject(v, "ok", { name: " x" })).toThrow();
    expect(() => removeProject(v, "notes")).toThrow();
    expect(() => setProject(v, "notes", { archived: true })).toThrow();
  });

  test("a new project goes after the last one in the order", () => {
    const log = world();
    log.put("a", setProject(log.view(), "math", { order: "x" }));
    const w = newProject(log.view(), "home", { name: "Home" });
    expect((w.payload as { order: string }).order > "x").toBe(true);
  });

  test("a stale move is told apart; an explainer follows its page until moved", () => {
    const log = world();
    const x = { kind: "explainer", id: "x1" } as const;
    const before = log.view();
    const m = log.put("a", moveItem(before, { kind: "page", id: "p1" }, "math"));
    // Checked against the view it was written from, as the server does before it appends.
    expect(isStaleMove(before, readParm(m.kind, m.payload) as ItemMove)).toBe(false);
    const stale: ItemMove = { kind: "parm.item.move", v: 1, item: { kind: "page", id: "p1" }, to: "notes", from: "notes", base: [] };
    expect(isStaleMove(log.view(), stale)).toBe(true);
    expect(followsPage(log.view(), x)).toBe(true);
    const mx = log.put("a", moveItem(log.view(), x, "notes", "p1"));
    expect((readParm(mx.kind, mx.payload) as ItemMove).from).toBe("math");
    expect(followsPage(log.view(), x)).toBe(false);
    expect(followsPage(log.view(), { kind: "page", id: "p1" })).toBe(false);
  });
});
