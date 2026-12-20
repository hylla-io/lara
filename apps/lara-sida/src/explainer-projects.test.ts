import { expect, test } from "bun:test";
import { foldProjects, type Json, type LoggedEntry, type ProjectItem, projectsReply } from "lara-delat";
import { ALL_PROJECTS, explainerProject, projectViews } from "./explainer-projects.ts";
import { pageProjectNames, parseProjects } from "./projects-data.ts";
import { hitRows } from "./shell.ts";

let n = 0;
const e = (kind: string, payload: unknown): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "x" + n, device: "ipad", seq: n, time: n, kind, payload: payload as Json } };
};
const state = (log: LoggedEntry[], known: ProjectItem[]) => parseProjects(JSON.parse(JSON.stringify(projectsReply(foldProjects(log), known, "1.1"))))!;
const math = [e("parm.project.set", { v: 1, project: "math", name: "Math", order: "W", base: [] }), e("parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] })];
const known: ProjectItem[] = [
  { kind: "page", id: "p1" },
  { kind: "page", id: "p2" },
  { kind: "explainer", id: "a", from: "p1" },
  { kind: "explainer", id: "b" },
];

test("an explainer follows the page it was made from; one the server does not know is in Notes", () => {
  const s = state(math, known);
  expect(explainerProject(s, "a")).toBe("math");
  expect(explainerProject(s, "b")).toBe("notes");
  expect(explainerProject(s, "unknown")).toBe("notes");
});

test("View offers All and each project holding an explainer, only when they are in two projects or more", () => {
  const s = state(math, known);
  expect(projectViews(s, ["a", "b"])).toEqual([{ id: ALL_PROJECTS, label: "All" }, { id: "notes", label: "Notes" }, { id: "math", label: "Math" }]);
  expect(projectViews(s, ["a"])).toEqual([]);
  expect(projectViews(state([], known), ["a", "b"])).toEqual([]);
  expect(projectViews(null, ["a", "b"])).toEqual([]);
});

test("search rows name a page's project once there is more than Notes", () => {
  const answer = { hits: [{ page: "p1", region: "r1", snippet: "x = 1", score: 1, by: "words" }, { page: "p2", region: "r2", snippet: "y = 2", score: 0.5, by: "words" }], meaning: "off" };
  const pages = { pages: [{ id: "p1", title: "Algebra", created: 0, updated: 0, strokes: 1 }, { id: "p2", title: "Home", created: 0, updated: 0, strokes: 1 }] };
  expect(hitRows(answer, pages, pageProjectNames(state(math, known))).map((r) => r.where)).toEqual(["Algebra · Math", "Home · Notes"]);
  expect(hitRows(answer, pages, pageProjectNames(state([], known))).map((r) => r.where)).toEqual(["Algebra", "Home"]);
});
