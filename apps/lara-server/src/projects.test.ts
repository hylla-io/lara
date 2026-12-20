import { expect, test } from "bun:test";
import { newTutorState } from "lara-larare";
import { bodyLimit, isApiPath } from "./api.ts";
import { openChangeLog } from "./changelog.ts";
import { createPageStore } from "./pages.ts";
import { API_PROJECTS, API_PROJECTS_ENTRY, createProjectsRoute, knownItems, MAX_PROJECT_BODY, TALK_ANYWHERE, trackOf, tutorTalks } from "./projects.ts";
import { checkEntry } from "./sync.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";
import { ContractError, type Entry, validateEntry } from "lara-delat";
import type { ProjectItem } from "lara-delat";

async function setup(extra: ProjectItem[] = []) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const newId = counterIds();
  const pages = createPageStore({ log, now: () => 1000, newId });
  await pages.ensureFirst();
  const route = createProjectsRoute({ log, known: async () => knownItems(await pages.list(), [], extra), now: () => 2000, newId });
  const get = async () => (await (await route.get(API_PROJECTS))!.json()) as Record<string, any>;
  const post = async (kind: string, payload: unknown) => {
    const r = (await route.post(API_PROJECTS_ENTRY, JSON.stringify({ v: 1, kind, payload })))!;
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  return { log, pages, route, get, post };
}

test("a log with no pärm entry is one project, Notes, holding every page", async () => {
  const s = await setup();
  const v = await s.get();
  expect(v.v).toBe(1);
  expect(v.projects.map((p: { id: string; name: string }) => [p.id, p.name])).toEqual([["notes", "Notes"]]);
  expect(v.counts).toEqual({ notes: { page: 1, explainer: 0, "tutor-talk": 0, "course-track": 0 } });
  expect(v.items).toEqual({ "page:p1": "notes" });
  expect(v.placed).toEqual({});
  expect(typeof v.cursor).toBe("string");
});

test("a new project, a move into it, then counts; the entry is mac-page's with meta.seen", async () => {
  const s = await setup();
  const made = await s.post("parm.project.set", { v: 1, project: "math", name: "Math", colour: "blue", icon: "calculator", order: "W", base: [] });
  expect(made.status).toBe(200);
  expect(made.body.view.projects.map((p: { name: string }) => p.name)).toEqual(["Notes", "Math"]);
  const moved = await s.post("parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", from: "notes", base: [] });
  expect(moved.status).toBe(200);
  expect(moved.body.view.items["page:p1"]).toBe("math");
  expect(moved.body.view.counts.math.page).toBe(1);
  expect(moved.body.view.counts.notes.page).toBe(0);
  const logged = (await s.log.all()).filter((x) => x.entry.kind.startsWith("parm."));
  expect(logged.map((x) => [x.entry.device, x.entry.seq, x.entry.kind])).toEqual([
    ["mac-page", 2, "parm.project.set"],
    ["mac-page", 3, "parm.item.move"],
  ]);
  expect((logged[1]!.entry.payload as { meta: { seen: string } }).meta.seen).toBe(made.body.view.cursor);
});

test("refusals: a body that is not an entry 400, an entry pärm does not read 400 bad-entry, one admit refuses 409", async () => {
  const s = await setup();
  expect((await s.route.post(API_PROJECTS_ENTRY, "{"))!.status).toBe(400);
  expect((await s.route.post(API_PROJECTS_ENTRY, JSON.stringify({ v: 1, kind: "parm.project.set", payload: {}, extra: 1 })))!.status).toBe(400);
  const bad = await s.post("parm.project.remove", { v: 1, project: "notes", base: [] });
  expect(bad).toEqual({ status: 400, body: { error: "bad-entry", message: "parm.project.remove: the default project cannot be removed" } });
  const other = await s.post("page.create", { v: 1, page: "p2", title: "x" });
  expect(other.body.error).toBe("bad-entry");
  expect(await s.post("parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "nowhere", base: [] })).toEqual({ status: 409, body: { error: "refused", message: "That project does not exist." } });
  expect(await s.post("parm.project.set", { v: 1, project: "math", colour: "red", base: [] })).toEqual({ status: 409, body: { error: "refused", message: "A new project needs a name." } });
  const big = JSON.stringify({ v: 1, kind: "parm.project.set", payload: { pad: "x".repeat(MAX_PROJECT_BODY) } });
  expect((await s.route.post(API_PROJECTS_ENTRY, big))!.status).toBe(413);
  expect((await s.log.all()).filter((x) => x.entry.kind.startsWith("parm.")).length).toBe(0);
});

test("delete keeps the pages: they show in Notes, and a restore brings them back; deleted ones are listed", async () => {
  const s = await setup();
  await s.post("parm.project.set", { v: 1, project: "math", name: "Math", base: [] });
  await s.post("parm.item.move", { v: 1, item: { kind: "page", id: "p1" }, to: "math", base: [] });
  const life = (v: Record<string, any>) => v.heads["parm.project:math/life"] ?? [];
  const gone = await s.post("parm.project.remove", { v: 1, project: "math", base: life(await s.get()) });
  expect(gone.body.view.items["page:p1"]).toBe("notes");
  expect(gone.body.view.removed.map((p: { id: string }) => p.id)).toEqual(["math"]);
  expect(await s.pages.list()).toHaveLength(1);
  const back = await s.post("parm.project.set", { v: 1, project: "math", restore: true, base: life(gone.body.view) });
  expect(back.body.view.items["page:p1"]).toBe("math");
  expect(back.body.view.removed).toEqual([]);
});

test("the projects paths are API paths, with a small body", () => {
  expect(isApiPath(API_PROJECTS)).toBe(true);
  expect(isApiPath(API_PROJECTS_ENTRY)).toBe(true);
  expect(bodyLimit(API_PROJECTS_ENTRY)).toBe(MAX_PROJECT_BODY);
});

test("a pushed pärm entry is checked by pärm's reader; a good one is kept", () => {
  const entry = (payload: unknown): Entry => validateEntry({ id: "0b5f8c1e-1d2a-4c3b-9a8b-7c6d5e4f3a2b", device: "ipad", seq: 1, time: 1, kind: "parm.project.set", payload });
  expect(() => checkEntry(entry({ v: 1, project: "math", name: "Math", base: [] }))).not.toThrow();
  expect(() => checkEntry(entry({ v: 1, project: "math", name: " Math", base: [] }))).toThrow(ContractError);
  expect(() => checkEntry(entry({ v: 1, project: "math", base: [] }))).toThrow(/at least one field/);
});

test("tutor talks: one per place; a note's talk follows its page, a course talk names its track", () => {
  const tracks = [{ id: "calculus", units: [{ id: "u1", concepts: ["limit"], problems: ["pr1"] }] }];
  expect(trackOf({ kind: "concept", conceptId: "limit" }, tracks)).toBe("calculus");
  expect(trackOf({ kind: "problem", problemId: "pr1" }, tracks)).toBe("calculus");
  expect(trackOf({ kind: "unit", unitId: "u1", title: "U", conceptIds: [] }, tracks)).toBe("calculus");
  expect(trackOf({ kind: "concept", conceptId: "other" }, tracks)).toBeNull();
  expect(trackOf(undefined, tracks)).toBeNull();
  const turn = (where: unknown) => ({ at: 1, question: "q", ...(where === undefined ? {} : { where }), blocks: [], problemId: null, hintLevel: 0, gaveAnswer: false, askedForSolution: false });
  const saved = { ...newTutorState("me"), turns: [turn({ kind: "note", page: "p1", text: "x" }), turn({ kind: "concept", conceptId: "limit" }), turn({ kind: "concept", conceptId: "limit" }), turn(undefined)] };
  expect(tutorTalks(saved, tracks)).toEqual([
    { kind: "tutor-talk", id: "note:p1", from: "p1" },
    { kind: "tutor-talk", id: "concept:limit", track: "calculus" },
    { kind: "tutor-talk", id: TALK_ANYWHERE },
  ]);
  expect(tutorTalks("not a session", tracks)).toEqual([]);
});

test("known items: pages, explainers with their page, talks", () => {
  expect(knownItems([{ id: "p1", title: "", created: 0, updated: 0, strokes: 0 }], [{ id: "x1", page: "p1" }, { id: "x2", page: null }], [{ kind: "tutor-talk", id: "anywhere" }])).toEqual([
    { kind: "page", id: "p1" },
    { kind: "explainer", id: "x1", from: "p1" },
    { kind: "explainer", id: "x2" },
    { kind: "tutor-talk", id: "anywhere" },
  ]);
});
