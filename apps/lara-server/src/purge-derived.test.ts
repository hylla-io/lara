/**
 * What the Mac made from a note deleted for good is cleared, and only that: its vectors in every model's index (search by
 * meaning off or on, nothing sent), the tutor's talks about it, the text copied beside an explainer made from it, and the
 * file it was first imported from. Everything of another note, a note in the trash too, stays as it was.
 */
import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeIndex } from "karta";
import { encodeStroke } from "linje";
import { fakeEmbedder, fakeModel } from "uttag";
import { nodeLogFiles, openChangeLog } from "./changelog.ts";
import { courseGraph } from "./course-fixture.ts";
import { forgetNoteText, nodeExplainerFiles } from "./explainers.ts";
import { meaningSearcher, nodeIndexFiles, wordSearcher } from "./meaning.ts";
import { createPageStore } from "./pages.ts";
import { derivedCleaner, madeFrom } from "./purge-derived.ts";
import type { SearchDoc } from "./search.ts";
import { importLegacy } from "./store.ts";
import { counterIds, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";
import { removeTempDirs, tempDirSync } from "./test-tmp.ts";
import { API_TUTOR, createTutorRoute, larareTutorMaker, type TalkAside } from "./tutor-route.ts";

afterAll(removeTempDirs);

test("an index item is the note's by its page; an older reading's by no page left having it", () => {
  const gone = madeFrom(new Set(["alg"]), new Set(["r-bio"]));
  expect(["section:alg/s1", "section:alg/", "section:alg/s1#2", "reading:region:alg/r1", "reading:region:alg/r1#3", "reading:r-alg"].map(gone)).toEqual([true, true, true, true, true, true]);
  expect(["section:alg-2/s1", "section:bio/alg", "reading:region:bio/alg", "reading:r-bio", "concept:alg", "explainer:alg"].map(gone)).toEqual([false, false, false, false, false, false]);
});

const stroke = (id: string): unknown =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] }));
const TURN = (question: string, where: unknown) => ({ at: 1, question, blocks: [{ kind: "text", text: "about " + question }], problemId: null, hintLevel: 0, gaveAnswer: false, askedForSolution: false, where });
test("a file named after a deleted note goes only when the note's strokes were read from it: a ledger, or any other file, is never touched", async () => {
  const dir = tempDirSync("lara-purge-legacy-");
  const raw = await openChangeLog({ dir: "/data", files: memoryLogFiles(), backup: false });
  const newId = counterIds();
  const spend = '{"at":1,"usd":0.02}\n';
  const add = (id: string): string => JSON.stringify({ op: "add", stroke: stroke(id) }) + "\n";
  for (const [name, text] of [["ledger", spend], ["ledger-tutor", spend], ["mixed", add("m") + spend], ["old", add("o") + '{"op":"add","str']] as const) await writeFile(join(dir, name + ".jsonl"), text);
  await importLegacy({ dir, files: nodeLogFiles, log: raw, now: () => 1500 });
  // Written after the import, so nothing of it was read: strokes in it are not the note's as far as the log knows.
  await writeFile(join(dir, "later.jsonl"), add("l"));
  const names = ["ledger", "ledger-tutor", "mixed", "old", "later"];
  await raw.append(names.map((page, i) => ({ id: newId(), device: "dev-1", seq: i + 1, time: 1600, kind: "page.create", payload: { v: 1, page, title: page } })));
  const pages = createPageStore({ log: raw, now: () => 2000, newId });
  for (const p of names) (await pages.remove(p), await pages.purge(p));
  await raw.compactPurged();
  const said: string[] = [];
  await derivedCleaner({ dataDir: dir, log: raw, search: { folder: null, forget: wordSearcher().forget }, tutor: async () => undefined, explainers: async () => undefined, say: (l) => said.push(l) })();
  expect(names.map((n) => [n, existsSync(join(dir, n + ".jsonl"))])).toEqual([["ledger", true], ["ledger-tutor", true], ["mixed", true], ["old", false], ["later", true]]);
  expect(said).toEqual([]);
});

test("the talks about a note deleted for good are set aside before they leave the session; when they cannot be, they stay", async () => {
  const talk = memoryTextFile(JSON.stringify(session()));
  const aside: TalkAside[] = [];
  let fail = true;
  const tutor = createTutorRoute({
    make: null, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: talk, log: () => undefined,
    setAside: async (talks) => (fail ? Promise.reject(new Error("no space")) : void aside.push(...talks)),
  });
  await expect(tutor.forgetNotes(new Set(["alg"]))).rejects.toThrow("no space");
  expect(talk.writes).toBe(0);
  fail = false;
  await tutor.forgetNotes(new Set(["alg"]));
  expect(aside).toEqual([{ page: "alg", turn: session().turns[0] }, { page: "alg", hint: { key: "note:alg/s1", level: 2 } }] as never);
  expect(talk.text).not.toContain("Q-alg");
  // Brought back at a recovered note's own id, every other talk as it was.
  expect(await tutor.bringBack(aside, "new-alg")).toBe(1);
  const now = JSON.parse(talk.text!) as { turns: { question: string; where: unknown }[]; hints: Record<string, number> };
  expect(now.turns.map((t) => t.question).sort()).toEqual(["Q-alg", "Q-bio", "Q-limit"]);
  expect(now.turns.find((t) => t.question === "Q-alg")!.where).toEqual({ kind: "note", page: "new-alg", section: "s1", text: "SECRET-TEXT" });
  expect(now.hints).toEqual({ "note:new-alg/s1": 2, "note:bio/s1": 1, "p/limit-1": 1 });
});

const session = () => ({
  format: "lara-tutor-session", version: 1, learner: "me",
  turns: [
    TURN("Q-alg", { kind: "note", page: "alg", section: "s1", text: "SECRET-TEXT" }), TURN("Q-bio", { kind: "note", page: "bio", section: "s1", text: "bio text" }),
    TURN("Q-limit", { kind: "concept", conceptId: "c/limit" }),
  ],
  hints: { "note:alg/s1": 2, "note:bio/s1": 1, "p/limit-1": 1 },
});
const explainer = (id: string, place: unknown) => ({
  v: 1, id, madeAt: 5, model: "fake", for: { place, question: "Why?" },
  doc: { lara: "explainer", v: 1, title: "Kept " + id, concepts: ["c/limit"], gist: "A gist.", steps: [{ idea: "One idea.", math: "x" }], newIdeas: [] },
});

async function setup(searchOn: boolean | null) {
  const dir = tempDirSync("lara-purge-derived-");
  const raw = await openChangeLog({ dir: "/data", files: memoryLogFiles(), backup: false });
  const newId = counterIds();
  await raw.append(["alg", "bio", "geo"].map((page, i) => ({ id: newId(), device: "dev-1", seq: i + 1, time: 1000 + i, kind: "page.create", payload: { v: 1, page, title: page } })));
  const pages = createPageStore({ log: raw, now: () => 2000, newId });
  // The index in use, made for three notes and a concept; another model's folder holds the same places.
  const docs: SearchDoc[] = ["alg", "bio", "geo"].flatMap((page) => [{ page, section: "s1", text: page + " words" }, { page, section: null, region: "r1", text: page + " region" }]) as SearchDoc[];
  const active = nodeIndexFiles(join(dir, "search", "v1-now-native"));
  const embedder = fakeEmbedder();
  let on = true;
  let fire: (() => void) | null = null;
  const searcher = await meaningSearcher({ embedder, files: active, docs: async () => docs, concepts: async () => [{ id: "alg", title: "Algebra", gist: "g", aliases: [] }], enabled: async () => on, schedule: (run) => ((fire = run), () => undefined), log: () => undefined });
  searcher.changed();
  fire!();
  await searcher.idle();
  const stored = (await active.read())!;
  const other = nodeIndexFiles(join(dir, "search", "v1-old_model-256"));
  await other.write(stored.header, stored.body);
  const sent = embedder.requests.length;
  on = searchOn === true;
  const talk = memoryTextFile(JSON.stringify(session()));
  const tutor = createTutorRoute({ make: larareTutorMaker({ model: fakeModel([]), dataDir: dir, now: () => 1 }), graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: talk, log: () => undefined });
  const explainers = nodeExplainerFiles(join(dir, "explainers"));
  await explainers.write("x1", JSON.stringify(explainer("x1", { note: { page: "alg", section: "s1", text: "SECRET-TEXT" } })));
  await explainers.write("x2", JSON.stringify(explainer("x2", { note: { page: "bio", section: "s1", text: "bio text" } })));
  await mkdir(dir, { recursive: true });
  // The files the two notes were first read from, as the import read them.
  for (const p of ["alg", "bio"]) await writeFile(join(dir, p + ".jsonl"), JSON.stringify({ op: "add", stroke: stroke("first-" + p) }) + "\n");
  expect(await importLegacy({ dir, files: nodeLogFiles, log: raw, now: () => 1500 })).toEqual({ added: 2, skipped: 0 });
  const said: string[] = [];
  const clean = derivedCleaner({
    dataDir: dir,
    log: raw,
    search: searchOn === null ? { folder: null, forget: wordSearcher().forget } : { folder: "v1-now-native", forget: searcher.forget },
    tutor: (gone) => tutor.forgetNotes(gone),
    explainers: (gone) => forgetNoteText(explainers, gone),
    say: (l) => said.push(l),
  });
  const ids = async (files: typeof active): Promise<string[]> => {
    const f = (await files.read())!;
    const read = decodeIndex(f.header, f.body);
    if (!read.ok) throw new Error("the index does not read");
    // The vectors left are the ones each item had.
    const was = decodeIndex(stored.header, stored.body);
    if (was.ok) for (const i of read.value.items) expect(i.vector).toEqual(was.value.items.find((x) => x.id === i.id)!.vector);
    return read.value.items.map((i) => i.id).sort();
  };
  return { dir, raw, pages, clean, ids, active, other, talk, tutor, explainers, said, embedder, sent, searcher };
}

for (const searchOn of [true, false, null]) {
  test("cleared for the note deleted for good and nothing else; search by meaning " + (searchOn === null ? "not set up" : searchOn ? "on" : "switched off"), async () => {
    const s = await setup(searchOn);
    // In the trash only: nothing is touched.
    await s.pages.remove("alg");
    await s.pages.remove("geo");
    await s.clean();
    expect((await s.ids(s.active)).length).toBe(7);
    expect(s.talk.writes).toBe(0);
    await s.pages.purge("alg");
    await s.clean();
    const left = ["concept:alg", "reading:region:bio/r1", "reading:region:geo/r1", "section:bio/s1", "section:geo/s1"];
    expect(await s.ids(s.active)).toEqual(left);
    expect(await s.ids(s.other)).toEqual(left);
    expect(s.embedder.requests.length).toBe(s.sent);
    if (searchOn !== null) expect(s.searcher.status().notes).toBe(4);
    // The tutor: the note's talk and its hint level went; the others are as they were, and GET agrees.
    const kept = JSON.parse(s.talk.text!) as ReturnType<typeof session>;
    expect(kept).toEqual({ ...session(), turns: session().turns.slice(1), hints: { "note:bio/s1": 1, "p/limit-1": 1 } } as never);
    const got = (await (await s.tutor.get(API_TUTOR, new URLSearchParams({ note: "alg", section: "s1" })))!.json()) as { turns: unknown[] };
    expect(got.turns).toEqual([]);
    // The explainer stays, without the copied text; the other note's keeps its own.
    expect(JSON.parse((await s.explainers.read("x1"))!)).toEqual(explainer("x1", { note: { page: "alg", section: "s1", text: "" } }));
    expect(JSON.parse((await s.explainers.read("x2"))!)).toEqual(explainer("x2", { note: { page: "bio", section: "s1", text: "bio text" } }));
    // The first file waits for the compaction (its lines are in the safety copy from then on); the other note's never goes.
    expect(existsSync(join(s.dir, "alg.jsonl"))).toBe(true);
    await s.raw.compactPurged();
    const writes = s.talk.writes;
    await s.clean();
    expect(existsSync(join(s.dir, "alg.jsonl"))).toBe(false);
    expect(existsSync(join(s.dir, "bio.jsonl"))).toBe(true);
    // Run again: nothing left to clear, nothing written.
    expect(s.talk.writes).toBe(writes);
    expect(s.said).toEqual([]);
  });
}
