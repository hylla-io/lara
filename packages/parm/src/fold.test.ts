import { describe, expect, test } from "bun:test";
import { fold, heldBy, itemsOf, pinsOf, placeOf, projectOf, projectsPinning } from "./fold.ts";
import type { ItemMove } from "./entries.ts";
import { readParm } from "./entries.ts";
import { MAX_PROJECTS } from "./model.ts";
import { moveItem, newProject, pinTrack, removeProject, restoreProject, setProject, undoMove } from "./rules.ts";
import { TestLog } from "./test-log.ts";

const page = (id: string) => ({ kind: "page", id }) as const;
const names = (log: TestLog) => log.view().projects.map((p) => p.name);

describe("the default project", () => {
  test("exists with no entry and holds every item nothing filed", () => {
    const v = fold([]);
    expect(v.projects).toEqual([{ id: "notes", name: "Notes", order: "V", default: true, created: 0, active: 0 }]);
    expect(projectOf(v, page("p1"))).toBe("notes");
    expect(projectOf(v, { kind: "explainer", id: "x" }, "p1")).toBe("notes");
    expect(v.conflicts).toEqual([]);
    expect(v.skipped).toBe(0);
  });

  test("can be renamed, coloured and given an icon, and keeps its place", () => {
    const log = new TestLog();
    log.put("a", setProject(log.view(), "notes", { name: "Inbox", colour: "teal", icon: "home" }));
    expect(log.view().projects).toEqual([{ id: "notes", name: "Inbox", colour: "teal", icon: "home", order: "V", default: true, created: 1001, active: 1001 }]);
  });

  test("a remove or archive of it that slipped past the reader is skipped, not obeyed", () => {
    const v = fold([
      { id: "e1", device: "a", seq: 1, time: 1, kind: "parm.project.remove", payload: { v: 1, project: "notes", base: [] } },
      { id: "e2", device: "a", seq: 2, time: 2, kind: "parm.project.set", payload: { v: 1, project: "notes", archived: true, base: [] } },
    ]);
    expect(v.projects.map((p) => p.id)).toEqual(["notes"]);
    expect(v.projects[0]!.archived).toBeUndefined();
    expect(v.skipped).toBe(2);
  });
});

describe("projects", () => {
  test("are made, renamed, coloured, given icons, archived, in their order", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "math", { name: "Math", icon: "calculator" }));
    log.put("a", newProject(log.view(), "home", { name: "Personal", colour: "green" }));
    expect(names(log)).toEqual(["Notes", "Math", "Personal"]);
    log.put("a", setProject(log.view(), "math", { name: "Mathematics", colour: "blue" }));
    log.put("a", setProject(log.view(), "home", { archived: true }));
    const v = log.view();
    expect(v.byId.get("math")).toMatchObject({ name: "Mathematics", colour: "blue", icon: "calculator" });
    expect(v.byId.get("home")?.archived).toBe(true);
    log.put("a", setProject(log.view(), "home", { archived: false }));
    log.put("a", setProject(log.view(), "math", { colour: null, icon: null }));
    const w = log.view();
    expect(w.byId.get("home")?.archived).toBeUndefined();
    expect(w.byId.get("math")?.colour).toBeUndefined();
    expect(w.byId.get("math")?.icon).toBeUndefined();
    expect(w.conflicts).toEqual([]);
  });

  test("reorder: a new key moves a project, ties go by id", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "b", { name: "B" }));
    log.put("a", newProject(log.view(), "a", { name: "A" }));
    log.put("a", setProject(log.view(), "a", { order: "1" }));
    expect(log.view().projects.map((p) => p.id)).toEqual(["a", "notes", "b"]);
    log.put("a", setProject(log.view(), "b", { order: "1" }));
    expect(log.view().projects.map((p) => p.id)).toEqual(["a", "b", "notes"]);
  });

  test("created is the first entry's time, active the last that touched it", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "m", { name: "M" }), 50);
    log.put("a", moveItem(log.view(), page("p1"), "m"), 70);
    log.put("a", pinTrack(log.view(), "m", "calc", true), 90);
    expect(log.view().byId.get("m")).toMatchObject({ created: 50, active: 90 });
  });

  test("a project whose naming entry has not come yet shows under a plain name", () => {
    const v = fold([{ id: "e2", device: "b", seq: 1, time: 5, kind: "parm.project.set", payload: { v: 1, project: "m", colour: "red", base: [] } }]);
    expect(v.byId.get("m")).toMatchObject({ name: "Project", order: "z", colour: "red" });
  });

  test("more than MAX_PROJECTS from devices apart are all kept, flagged over the limit", () => {
    const entries = Array.from({ length: MAX_PROJECTS }, (_, i) => ({ id: "e" + i, device: "d" + (i % 3), seq: i + 1, time: i, kind: "parm.project.set", payload: { v: 1, project: "p" + i, name: "P" + i, base: [] } }));
    const v = fold(entries);
    expect(v.projects.length).toBe(MAX_PROJECTS + 1);
    expect(v.overLimit).toBe(true);
    expect(fold(entries.slice(1)).overLimit).toBe(false);
  });
});

describe("moving items", () => {
  test("a page lives in exactly one project; a move is one entry; undo puts it back", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "math", { name: "Math" }));
    log.put("a", newProject(log.view(), "home", { name: "Home" }));
    const m1 = log.put("a", moveItem(log.view(), page("p1"), "math"));
    expect(projectOf(log.view(), page("p1"))).toBe("math");
    const m2 = log.put("a", moveItem(log.view(), page("p1"), "home"));
    expect(projectOf(log.view(), page("p1"))).toBe("home");
    expect(readParm(m2.kind, m2.payload)).toMatchObject({ from: "math", base: [m1.id] });
    log.put("a", undoMove(log.view(), readParm(m2.kind, m2.payload) as ItemMove));
    expect(projectOf(log.view(), page("p1"))).toBe("math");
    const known = [page("p1"), page("p2")];
    expect(itemsOf(log.view(), "math", known)).toEqual([page("p1")]);
    expect(itemsOf(log.view(), "notes", known)).toEqual([page("p2")]);
    expect(itemsOf(log.view(), "home", known)).toEqual([]);
  });

  test("undo of a first move goes back to the default project", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "math", { name: "Math" }));
    const m = log.put("a", moveItem(log.view(), page("p1"), "math"));
    log.put("a", undoMove(log.view(), readParm(m.kind, m.payload) as ItemMove));
    expect(projectOf(log.view(), page("p1"))).toBe("notes");
    expect(placeOf(log.view(), page("p1"))).toBe("notes");
  });

  test("explainers and tutor talks follow their page until moved on their own", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "math", { name: "Math" }));
    log.put("a", newProject(log.view(), "home", { name: "Home" }));
    const x = { kind: "explainer", id: "x1" } as const;
    const t = { kind: "tutor-talk", id: "t1" } as const;
    log.put("a", moveItem(log.view(), page("p1"), "math"));
    expect(projectOf(log.view(), x, "p1")).toBe("math");
    expect(projectOf(log.view(), t, "p1")).toBe("math");
    log.put("a", moveItem(log.view(), x, "home", "p1"));
    log.put("a", moveItem(log.view(), page("p1"), "notes"));
    expect(projectOf(log.view(), x, "p1")).toBe("home");
    expect(projectOf(log.view(), t, "p1")).toBe("notes");
    // One made from no page is in the default project.
    expect(projectOf(log.view(), { kind: "tutor-talk", id: "t2" })).toBe("notes");
  });

  test("a move to a project that is unknown here (its set still in transit) shows in the default project until it comes", () => {
    const log = new TestLog();
    const made = log.put("b", newProject(fold([]), "math", { name: "Math" }));
    const moved = log.put("b", moveItem(log.viewOf([made.id]), page("p1"), "math"));
    expect(projectOf(log.viewOf([moved.id]), page("p1"))).toBe("notes");
    expect(projectOf(log.view(), page("p1"))).toBe("math");
  });
});

describe("removing a project", () => {
  test("never removes pages: they show in the default project, and a restore brings back every one not moved since", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "math", { name: "Math", colour: "blue" }));
    log.put("a", newProject(log.view(), "home", { name: "Home" }));
    for (const p of ["p1", "p2", "p3"]) log.put("a", moveItem(log.view(), page(p), "math"));
    log.put("a", pinTrack(log.view(), "math", "calculus", true));
    log.put("a", removeProject(log.view(), "math"));
    const gone = log.view();
    const known = [page("p1"), page("p2"), page("p3"), { kind: "explainer", id: "x", from: "p1" } as const];
    expect(gone.byId.has("math")).toBe(false);
    expect(gone.removed.map((p) => p.id)).toEqual(["math"]);
    expect(itemsOf(gone, "notes", known).map((k) => k.id)).toEqual(["p1", "p2", "p3", "x"]);
    expect(heldBy(gone, "math", known).map((k) => k.id)).toEqual(["p1", "p2", "p3", "x"]);
    expect(pinsOf(gone, "math")).toEqual([]);
    // While it is removed, p2 is moved to Home.
    log.put("a", moveItem(gone, page("p2"), "home"));
    log.put("a", restoreProject(log.view(), "math"));
    const back = log.view();
    expect(back.byId.get("math")).toMatchObject({ name: "Math", colour: "blue" });
    expect(back.removed).toEqual([]);
    expect(itemsOf(back, "math", known).map((k) => k.id)).toEqual(["p1", "p3", "x"]);
    expect(projectOf(back, page("p2"))).toBe("home");
    expect(pinsOf(back, "math")).toEqual(["calculus"]);
    expect(back.conflicts).toEqual([]);
  });

  test("a move into a project another device removed at the same time shows in the default project, and returns on restore", () => {
    const log = new TestLog();
    const made = log.put("a", newProject(log.view(), "math", { name: "Math" }));
    const before = log.viewOf([made.id]);
    log.put("a", removeProject(before, "math"));
    log.put("b", moveItem(before, page("p9"), "math"));
    expect(projectOf(log.view(), page("p9"))).toBe("notes");
    log.put("a", restoreProject(log.view(), "math"));
    expect(projectOf(log.view(), page("p9"))).toBe("math");
  });
});

describe("conflicts", () => {
  test("two renames apart are both kept; the later shows; a rename that names both resolves", () => {
    const log = new TestLog();
    const made = log.put("a", newProject(log.view(), "m", { name: "Math" }));
    const seen = log.viewOf([made.id]);
    const ra = log.put("a", setProject(seen, "m", { name: "Maths" }), 2000);
    const rb = log.put("b", setProject(seen, "m", { name: "Mathematics" }), 2001);
    const v = log.view();
    expect(v.byId.get("m")?.name).toBe("Mathematics");
    expect(v.conflicts).toEqual([
      {
        target: "parm.project:m/name",
        versions: [
          { id: ra.id, device: "a", seq: 2, time: 2000, value: "Maths" },
          { id: rb.id, device: "b", seq: 1, time: 2001, value: "Mathematics" },
        ],
      },
    ]);
    expect(v.heads.get("parm.project:m/name")).toEqual([ra.id, rb.id]);
    log.put("a", setProject(v, "m", { name: "Maths" }));
    expect(log.view().conflicts).toEqual([]);
    expect(log.view().byId.get("m")?.name).toBe("Maths");
  });

  test.each([
    ["a rename and a colour", { name: "Maths" }, { colour: "red" }],
    ["a rename and an archive", { name: "Maths" }, { archived: true }],
    ["an icon and an order", { icon: "book" }, { order: "1" }],
  ] as const)("%s apart do not clash", (_what, pa, pb) => {
    const log = new TestLog();
    const made = log.put("a", newProject(log.view(), "m", { name: "Math" }));
    const seen = log.viewOf([made.id]);
    log.put("a", setProject(seen, "m", pa));
    log.put("b", setProject(seen, "m", pb));
    expect(log.view().conflicts).toEqual([]);
    expect(log.view().byId.get("m")).toMatchObject({ ...pa, ...pb });
  });

  test("the same value written apart is no conflict", () => {
    const log = new TestLog();
    const made = log.put("a", newProject(log.view(), "m", { name: "Math" }));
    const seen = log.viewOf([made.id]);
    log.put("a", setProject(seen, "m", { name: "Maths" }));
    log.put("b", setProject(seen, "m", { name: "Maths" }));
    expect(log.view().conflicts).toEqual([]);
    expect(log.view().heads.get("parm.project:m/name")?.length).toBe(2);
  });

  test("a device's own later write replaces its earlier one even with an empty base", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "m", { name: "Math" }));
    log.put("a", { kind: "parm.project.set", payload: { v: 1, project: "m", name: "Maths", base: [] } });
    expect(log.view().conflicts).toEqual([]);
    expect(log.view().byId.get("m")?.name).toBe("Maths");
  });

  test("two moves of one page apart: both kept, the later shown", () => {
    const log = new TestLog();
    const a = log.put("a", newProject(log.view(), "x", { name: "X" }));
    const b = log.put("a", newProject(log.viewOf([a.id]), "y", { name: "Y" }));
    const seen = log.viewOf([a.id, b.id]);
    log.put("a", moveItem(seen, page("p1"), "x"), 3000);
    log.put("b", moveItem(seen, page("p1"), "y"), 3001);
    const v = log.view();
    expect(projectOf(v, page("p1"))).toBe("y");
    expect(v.conflicts.map((c) => c.target)).toEqual(["parm.item:page:p1"]);
  });

  test("a remove and a restore apart: a conflict on its life", () => {
    const log = new TestLog();
    const made = log.put("a", newProject(log.view(), "m", { name: "M" }));
    const rm = log.put("a", removeProject(log.viewOf([made.id]), "m"));
    const seen = log.viewOf([made.id, rm.id]);
    log.put("a", restoreProject(seen, "m"), 5000);
    log.put("b", { kind: "parm.project.remove", payload: { v: 1, project: "m", base: [rm.id] } }, 5001);
    const v = log.view();
    expect(v.conflicts.map((c) => c.target)).toEqual(["parm.project:m/life"]);
    expect(v.removed.map((p) => p.id)).toEqual(["m"]);
  });

  test("bases that name each other in a ring keep both rather than none", () => {
    const v = fold([
      { id: "e1", device: "a", seq: 1, time: 1, kind: "parm.project.set", payload: { v: 1, project: "m", name: "A", base: ["e2"] } },
      { id: "e2", device: "b", seq: 1, time: 2, kind: "parm.project.set", payload: { v: 1, project: "m", name: "B", base: ["e1"] } },
    ]);
    expect(v.byId.get("m")?.name).toBe("B");
    expect(v.conflicts.length).toBe(1);
  });
});

describe("pins", () => {
  test("a track can be pinned to many projects; an unpin takes it off one", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "m", { name: "M" }));
    log.put("a", newProject(log.view(), "n", { name: "N" }));
    log.put("a", pinTrack(log.view(), "m", "calc", true));
    log.put("a", pinTrack(log.view(), "n", "calc", true));
    log.put("a", pinTrack(log.view(), "m", "algebra", true));
    expect(pinsOf(log.view(), "m")).toEqual(["algebra", "calc"]);
    expect(projectsPinning(log.view(), "calc").map((p) => p.id)).toEqual(["m", "n"]);
    log.put("a", pinTrack(log.view(), "m", "calc", false));
    expect(pinsOf(log.view(), "m")).toEqual(["algebra"]);
    expect(projectsPinning(log.view(), "calc").map((p) => p.id)).toEqual(["n"]);
    expect(pinsOf(log.view(), "nowhere")).toEqual([]);
  });
});

describe("the log as it comes", () => {
  test("other kinds are passed over; a pärm entry that does not read is skipped and counted", () => {
    const v = fold([
      { id: "e1", device: "a", seq: 1, time: 1, kind: "page.create", payload: { v: 1, page: "p1", title: "x" } },
      { id: "e2", device: "a", seq: 2, time: 2, kind: "parm.project.set", payload: { v: 1, project: "m", name: "", base: [] } },
      { id: "e3", device: "a", seq: 3, time: 3, kind: "parm.item.move", payload: null },
      { id: "e4", device: "a", seq: 4, time: 4, kind: "parm.project.set", payload: { v: 1, project: "m", name: "M", base: [] } },
    ]);
    expect(v.skipped).toBe(2);
    expect(v.projects.map((p) => p.name)).toEqual(["Notes", "M"]);
  });

  test("an entry that comes twice counts once", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "m", { name: "M" }));
    log.put("a", moveItem(log.view(), page("p1"), "m"));
    expect(fold([...log.entries, ...log.entries])).toEqual(log.view());
  });

  test("the order entries come in does not change the view", () => {
    const log = new TestLog();
    log.put("a", newProject(log.view(), "m", { name: "M" }));
    log.put("a", moveItem(log.view(), page("p1"), "m"));
    log.put("a", removeProject(log.view(), "m"));
    log.put("a", restoreProject(log.view(), "m"));
    const reversed = fold([...log.entries].reverse());
    expect(reversed.projects).toEqual(log.view().projects);
    expect(projectOf(reversed, page("p1"))).toBe("m");
  });
});
