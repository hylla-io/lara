import { expect, test } from "bun:test";
import { conflicts, ContractError, type Entry, entryTargets, foldProjects, type Json, type LoggedEntry } from "./index.ts";
import { checkProjectPayload, isProjectKind, projectItems, projectOfItem, projectsReply, projectTargets } from "./projects.ts";

const e = (device: string, seq: number, id: string, kind: string, payload: unknown, at = seq): LoggedEntry => ({
  at,
  entry: { id, device, seq, time: 1000 + at, kind, payload: payload as Json } as Entry,
});

test("pärm kinds are known by their prefix and checked by pärm", () => {
  expect(isProjectKind("parm.project.set")).toBe(true);
  expect(isProjectKind("parm.item.move")).toBe(true);
  expect(isProjectKind("page.create")).toBe(false);
  expect(() => checkProjectPayload("parm.project.set", { v: 1, project: "math", name: "Math", base: [] })).not.toThrow();
  expect(() => checkProjectPayload("parm.project.remove", { v: 1, project: "notes", base: [] })).toThrow(ContractError);
  expect(() => checkProjectPayload("parm.project.set", { v: 1, project: "Math!", name: "Math", base: [] })).toThrow(/project id/);
  expect(() => checkProjectPayload("parm.item.move", { v: 1, item: { kind: "course-track", id: "t" }, to: "math", base: [] })).toThrow(/pinned/);
});

test("entryTargets names a pärm entry's fields; one that does not read touches nothing", () => {
  const set = e("ipad", 1, "a", "parm.project.set", { v: 1, project: "math", name: "Math", colour: "blue", base: [] });
  expect(entryTargets(set.entry)).toEqual(["parm.project:math/name", "parm.project:math/colour"]);
  expect(projectTargets(e("ipad", 2, "b", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] }).entry)).toEqual(["parm.item:page:p1"]);
  expect(entryTargets(e("ipad", 3, "c", "parm.project.set", { v: 2 }).entry)).toEqual([]);
});

test("foldProjects folds a mixed log: pages and strokes are passed over", () => {
  const log = [
    e("mac-page", 1, "c1", "page.create", { v: 1, page: "p1", title: "Algebra" }),
    e("ipad", 1, "m1", "parm.project.set", { v: 1, project: "math", name: "Math", order: "W", base: [] }),
    e("ipad", 2, "m2", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", from: "notes", base: [] }),
  ];
  const view = foldProjects(log);
  expect(view.projects.map((p) => p.name)).toEqual(["Notes", "Math"]);
  expect(view.placed.get("page:p1")).toBe("math");
});

test("two devices renaming one project apart are a conflict in the log too", () => {
  const log = [
    e("ipad", 1, "a", "parm.project.set", { v: 1, project: "math", name: "Math", base: [] }, 1),
    e("ipad", 2, "b", "parm.project.set", { v: 1, project: "math", name: "Maths", base: ["a"], meta: { seen: "1.1" } }, 2),
    e("phone", 1, "c", "parm.project.set", { v: 1, project: "math", name: "Matematik", base: ["a"], meta: { seen: "1.1" } }, 3),
  ];
  expect(conflicts(log).map((c) => [c.target, c.a, c.b])).toEqual([["parm.project:math/name", "b", "c"]]);
  expect(foldProjects(log).conflicts.length).toBe(1);
});

test("items follow their page; a talk with no page goes to a project pinning its track, else Notes; counts add up", () => {
  const log = [
    e("ipad", 1, "m1", "parm.project.set", { v: 1, project: "math", name: "Math", order: "W", base: [] }),
    e("ipad", 2, "m2", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] }),
    e("ipad", 3, "m3", "parm.pin.set", { v: 1, project: "math", track: "calculus", pinned: true, base: [] }),
  ];
  const view = foldProjects(log);
  const known = [
    { kind: "page" as const, id: "p1" },
    { kind: "page" as const, id: "p2" },
    { kind: "explainer" as const, id: "x1", from: "p1" },
    { kind: "explainer" as const, id: "x2" },
    { kind: "tutor-talk" as const, id: "note:p1", from: "p1" },
    { kind: "tutor-talk" as const, id: "concept:limit", track: "calculus" },
    { kind: "tutor-talk" as const, id: "concept:verb", track: "swedish" },
  ];
  expect(projectOfItem(view, known[5]!)).toBe("math");
  expect(projectOfItem(view, known[6]!)).toBe("notes");
  const { items, counts } = projectItems(view, known);
  expect(items).toEqual({ "page:p1": "math", "page:p2": "notes", "explainer:x1": "math", "explainer:x2": "notes", "tutor-talk:note:p1": "math", "tutor-talk:concept:limit": "math", "tutor-talk:concept:verb": "notes" });
  expect(counts).toEqual({ notes: { page: 1, explainer: 1, "tutor-talk": 1, "course-track": 0 }, math: { page: 1, explainer: 1, "tutor-talk": 2, "course-track": 1 } });
  const reply = projectsReply(view, known, "1.3");
  expect(JSON.parse(JSON.stringify(reply)).placed).toEqual({ "page:p1": "math" });
  expect(reply.from).toEqual({ "explainer:x1": "p1", "tutor-talk:note:p1": "p1" });
  expect(reply.cursor).toBe("1.3");
});

test("a removed project's items show in Notes; a restore brings them back", () => {
  const made = [
    e("ipad", 1, "m1", "parm.project.set", { v: 1, project: "math", name: "Math", base: [] }),
    e("ipad", 2, "m2", "parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] }),
  ];
  const removed = [...made, e("ipad", 3, "m3", "parm.project.remove", { v: 1, project: "math", base: ["m1"] })];
  expect(projectItems(foldProjects(removed), [{ kind: "page", id: "p1" }]).items).toEqual({ "page:p1": "notes" });
  const back = [...removed, e("ipad", 4, "m4", "parm.project.set", { v: 1, project: "math", restore: true, base: ["m3"] })];
  expect(projectItems(foldProjects(back), [{ kind: "page", id: "p1" }]).items).toEqual({ "page:p1": "math" });
});
