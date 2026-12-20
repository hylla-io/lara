import { describe, expect, test } from "bun:test";
import type { KnownItem } from "./fold.ts";
import { countsOf, foldForSearch, recentProjects, searchProjects, shownProjects, sortProjects, suggestedProject } from "./helpers.ts";
import type { Project } from "./model.ts";
import { moveItem, newProject, pinTrack, setProject } from "./rules.ts";
import { TestLog } from "./test-log.ts";

function world(): TestLog {
  const log = new TestLog();
  log.put("a", newProject(log.view(), "parm", { name: "Pärm" }), 10);
  log.put("a", newProject(log.view(), "lin", { name: "Linear algebra" }), 20);
  log.put("a", newProject(log.view(), "smorg", { name: "Smörgåsbord" }), 30);
  log.put("a", newProject(log.view(), "old", { name: "Old algebra notes" }), 40);
  log.put("a", setProject(log.view(), "old", { archived: true }), 50);
  log.put("a", newProject(log.view(), "oe", { name: "Øresund" }), 60);
  return log;
}

describe("search by name", () => {
  const v = world().view();
  test.each([
    ["parm", ["parm"]],
    ["PÄRM", ["parm"]],
    ["pa\u0308rm", ["parm"]],
    ["smorgas", ["smorg"]],
    ["oresund", ["oe"]],
    ["algebra", ["lin"]],
    ["lin", ["lin"]],
    ["  ", []],
    ["zzz", []],
  ] as const)("%p finds %p", (q, ids) => {
    expect(searchProjects(v, q).map((p) => p.id)).toEqual([...ids]);
  });

  test("archived ones only when asked; names that start with it come first", () => {
    expect(searchProjects(v, "algebra", { archived: true }).map((p) => p.id)).toEqual(["lin", "old"]);
    expect(searchProjects(v, "a", { archived: true }).map((p) => p.id)).toEqual(["lin", "old", "parm", "smorg"]);
  });

  test.each([
    ["Pärm", "parm"],
    ["  Crème   Brûlée ", "creme brulee"],
    ["Straße", "strasse"],
    ["Łódź", "lodz"],
  ])("foldForSearch(%p) is %p", (s, want) => {
    expect(foldForSearch(s)).toBe(want);
  });
});

describe("lists", () => {
  test("shown leaves archived out; recent goes by last activity", () => {
    const log = world();
    expect(shownProjects(log.view()).map((p) => p.id)).toEqual(["notes", "parm", "lin", "smorg", "oe"]);
    log.put("a", moveItem(log.view(), { kind: "page", id: "p1" }, "parm"), 100);
    expect(recentProjects(log.view(), 3).map((p) => p.id)).toEqual(["parm", "oe", "smorg"]);
  });

  test("the sort is stable: equal keys go by id, and sorting a sorted list changes nothing", () => {
    const p = (id: string, name: string, order: string, active: number): Project => ({ id, name, order, created: 0, active });
    const list = [p("b", "Alpha", "V", 5), p("a", "alpha", "V", 5), p("c", "Älpha", "U", 9)];
    expect(sortProjects(list, "order").map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(sortProjects(list, "name").map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(sortProjects(list, "recent").map((x) => x.id)).toEqual(["c", "a", "b"]);
    for (const by of ["order", "name", "recent"] as const) {
      expect(sortProjects(sortProjects(list, by), by)).toEqual(sortProjects(list, by));
      expect(sortProjects([...list].reverse(), by)).toEqual(sortProjects(list, by));
    }
  });

  test("counts per project: pages, explainers following their page, talks, pinned tracks", () => {
    const log = world();
    log.put("a", moveItem(log.view(), { kind: "page", id: "p1" }, "parm"));
    log.put("a", pinTrack(log.view(), "parm", "calc", true));
    const known: KnownItem[] = [
      { kind: "page", id: "p1" },
      { kind: "page", id: "p2" },
      { kind: "explainer", id: "x1", from: "p1" },
      { kind: "tutor-talk", id: "t1", from: "p2" },
    ];
    const c = countsOf(log.view(), known);
    expect(c.get("parm")).toEqual({ page: 1, explainer: 1, "tutor-talk": 0, "course-track": 1 });
    expect(c.get("notes")).toEqual({ page: 1, explainer: 0, "tutor-talk": 1, "course-track": 0 });
    expect(c.get("lin")).toEqual({ page: 0, explainer: 0, "tutor-talk": 0, "course-track": 0 });
    expect(c.size).toBe(log.view().projects.length);
  });

  test.each([
    ["the current one", "parm", "parm"],
    ["no current", null, "notes"],
    ["an archived one", "old", "notes"],
    ["an unknown one", "nope", "notes"],
  ] as const)("a new page from %s goes to %p", (_what, current, want) => {
    expect(suggestedProject(world().view(), current)).toBe(want);
  });
});
