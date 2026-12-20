import { expect, test } from "bun:test";
import { foldProjects, type Json, type LoggedEntry, projectsReply } from "lara-delat";
import {
  archivedCount, colourProject, renameProject, countWords, deletedWords, deleteProject, listedProjects, makeProject, movePage, newProjectId, pageProjectNames, parseEntryReply, parseProjects,
  projectById, projectOfKey, RECENTLY_DELETED_DAYS, recentlyDeleted, undoPageMove, usesProjects,
} from "./projects-data.ts";

const DAY = 24 * 60 * 60 * 1000;
let n = 0;
const e = (kind: string, payload: unknown, time = 1000): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "e" + n, device: "ipad", seq: n, time, kind, payload: payload as Json } };
};
const state = (log: LoggedEntry[], pages = ["p1", "p2"]) => parseProjects(JSON.parse(JSON.stringify(projectsReply(foldProjects(log), pages.map((id) => ({ kind: "page" as const, id })), "1." + log.length))))!;

test("the server's answer reads back into pärm's view; a broken one is null", () => {
  const s = state([e("parm.project.set", { v: 1, project: "math", name: "Math", colour: "blue", icon: "calculator", base: [] })]);
  expect(s.view.projects.map((p) => [p.id, p.name, p.colour, p.icon])).toEqual([["notes", "Notes", undefined, undefined], ["math", "Math", "blue", "calculator"]]);
  expect(s.view.byId.get("math")?.name).toBe("Math");
  expect(s.counts.get("notes")?.page).toBe(2);
  expect(projectOfKey(s, "page", "p1")).toBe("notes");
  expect(projectOfKey(s, "page", "unknown")).toBe("notes");
  expect(projectById(s, "gone").id).toBe("notes");
  expect(parseProjects({ v: 1, projects: [] })).toBeNull();
  expect(parseProjects(null)).toBeNull();
  expect(parseEntryReply({ id: "x", view: { v: 2 } })).toBeNull();
});

test("writes fill in their base from the view; a move says where the page was, and its undo goes back", () => {
  const log = [e("parm.project.set", { v: 1, project: "math", name: "Math", base: [] })];
  const s = state(log);
  expect(makeProject(s, "  ", () => 0.5)).toBeNull();
  expect(makeProject(s, "  Home\n work  ", () => 0)?.payload).toMatchObject({ project: "aaaaaaaaaa", name: "Home work", base: [] });
  expect(renameProject(s, "math", "")).toBeNull();
  expect(renameProject(s, "math", "Maths")?.payload).toMatchObject({ project: "math", name: "Maths", base: [log[0]!.entry.id] });
  const move = movePage(s, "p1", "math");
  expect(move.payload).toMatchObject({ item: { kind: "page", id: "p1" }, to: "math", from: "notes", base: [] });
  log.push(e(move.kind, move.payload));
  const after = state(log);
  expect(projectOfKey(after, "page", "p1")).toBe("math");
  const undo = undoPageMove(after, move);
  expect(undo.payload).toMatchObject({ to: "notes", from: "math", base: [log.at(-1)!.entry.id] });
  const colour = colourProject(after, "math", "green");
  expect(colour.payload).toMatchObject({ project: "math", colour: "green", base: [] });
  const gone = deleteProject(after, "math");
  // A made project has no life written yet, so its remove replaces nothing.
  expect(gone.payload).toMatchObject({ project: "math", base: [] });
});

test("a new project's id is ten letters, never notes", () => {
  expect(newProjectId(() => 0)).toBe("aaaaaaaaaa");
  expect(newProjectId(() => 0.9999)).toBe("zzzzzzzzzz");
  expect(newProjectId()).toMatch(/^[a-z]{10}$/);
});

test("the list: used lately first, then the rest in order; a query matches names without regard to accents; archived apart", () => {
  const log = [
    e("parm.project.set", { v: 1, project: "a", name: "Älgebra", order: "X", base: [] }, 10),
    e("parm.project.set", { v: 1, project: "b", name: "Home", order: "Y", base: [] }, 20),
    e("parm.project.set", { v: 1, project: "c", name: "Old", order: "Z", archived: true, base: [] }, 30),
  ];
  const s = state(log);
  expect(listedProjects(s, "").map((p) => p.id)).toEqual(["b", "a", "notes"]);
  expect(listedProjects(s, "alg").map((p) => p.id)).toEqual(["a"]);
  expect(listedProjects(s, "old").map((p) => p.id)).toEqual([]);
  expect(listedProjects(s, "", true).map((p) => p.id)).toEqual(["c"]);
  expect(archivedCount(s)).toBe(1);
});

test("counts in words", () => {
  expect(countWords(undefined)).toBe("No pages");
  expect(countWords({ page: 1, explainer: 0, "tutor-talk": 0, "course-track": 0 })).toBe("1 page");
  expect(countWords({ page: 3, explainer: 2, "tutor-talk": 1, "course-track": 1 })).toBe("3 pages, 2 explainers, 1 tutor talk");
  expect(countWords({ page: 0, explainer: 1, "tutor-talk": 0, "course-track": 0 })).toBe("No pages, 1 explainer");
});

test("recently deleted: kept 30 days, said plainly", () => {
  const now = 100 * DAY;
  const log = [
    e("parm.project.set", { v: 1, project: "a", name: "A", base: [] }, 1),
    e("parm.project.set", { v: 1, project: "b", name: "B", base: [] }, 1),
  ];
  log.push(e("parm.project.remove", { v: 1, project: "a", base: [log[0]!.entry.id] }, now - 2 * DAY));
  log.push(e("parm.project.remove", { v: 1, project: "b", base: [log[1]!.entry.id] }, now - (RECENTLY_DELETED_DAYS + 1) * DAY));
  const s = state(log);
  const kept = recentlyDeleted(s, now);
  expect(kept.map((p) => p.id)).toEqual(["a"]);
  expect(deletedWords(kept[0]!, now)).toBe("Deleted 2 days ago; kept 28 more days");
  expect(deletedWords({ ...kept[0]!, removed: now }, now)).toBe("Deleted today; kept 30 more days");
});

test("projects are named in search only once there is more than Notes", () => {
  const none = state([]);
  expect(usesProjects(none)).toBe(false);
  expect(pageProjectNames(none).size).toBe(0);
  const log = [e("parm.project.set", { v: 1, project: "math", name: "Math", base: [] })];
  log.push(e("parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] }));
  expect([...pageProjectNames(state(log))]).toEqual([["p1", "Math"], ["p2", "Notes"]]);
});
