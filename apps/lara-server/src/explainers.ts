/**
 * Explainers the tutor makes, kept, and joined to the course (CONTRACT.md, "Explainers"). The tutor's model is asked
 * once with a short system prompt, the lara-explainer format and the place's own data (a concept's gist, what it
 * needs and its book sections; a problem's statement, never its answer; a unit's ideas), and its reply is checked by
 * paj's strict check; a reply that fails is sent back once with every problem named, then the making fails plainly.
 * A kept explainer is one JSON file under <data>/explainers/, and joins the graph: an explainer node with "explains"
 * edges to its concepts, its text in search, and the new ideas it named that no concept is, listed, never made.
 */
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { explainerText, validateExplainer, type ExplainerDoc } from "@hylla-io/paj/explainer";
import type { Graph } from "karta";
import { COURSE_NOT_BUILT, type CostView, type CreditView, isRecord, TUTOR_OFF } from "lara-delat";
import { explainerCredits, readCredits } from "./credit.ts";
import { askForExplainer, checkAgainstCourse, joinKnownIdeas, type MakeOutcome } from "lara-larare";
import type { Model } from "uttag";
import type { ExplainerSearchDoc } from "./search.ts";
import { type CostMeter, isExplainerCall, metered } from "./spend.ts";
import { keyOfPlace, MAX_QUESTION, type Place, readPlace, type TutorRouteDeps, whereOf } from "./tutor-route.ts";

export const API_EXPLAINERS = "/api/explainers";
export const API_EXPLAINERS_MAKE = "/api/explainers/make";
export const API_EXPLAINERS_GRAPH = "/api/explainers/graph";
/** The most explainers kept; making one more is refused until one is deleted. */
export const MAX_EXPLAINERS = 500;
export const NOT_MADE = "The explainer did not come out right this time. Try again, or ask in other words.";
export const MAKER_FAILED = "The tutor could not make the explainer just now. Try again in a moment.";
// The prompt, the context, the check and the making are shared with the page (lara-larare explainer.ts).
export {
  askForExplainer, checkAgainstCourse, EXPLAINER_MAX_OUTPUT_TOKENS, EXPLAINER_SCHEMA, EXPLAINER_SYSTEM_LINES, explainerContext, explainerSystem, joinKnownIdeas, type MakeOutcome,
} from "lara-larare";
/** One kept explainer: the document as the model wrote it, checked, and what it was made for. */
export interface ExplainerRecord {
  readonly v: 1;
  readonly id: string;
  /** Epoch ms. */
  readonly madeAt: number;
  /** The model that wrote it, as the provider named it. */
  readonly model: string;
  readonly for: { readonly place: Place | null; readonly question: string | null };
  readonly doc: ExplainerDoc;
  /** Its narration, once one is made: the narration's id, its voice and the sentences it was made for. */
  readonly voice?: ExplainerVoiceRef;
  /** The books it is made from, as their credit (credit.ts explainerCredits), kept as made; absent when none asks for credit. */
  readonly sources?: readonly CreditView[];
}

/** The narration kept with an explainer (narration-route.ts VoiceRef). */
export interface ExplainerVoiceRef {
  readonly narration: string;
  readonly voice: string;
  readonly sentences: readonly string[];
}

/** A kept narration reference read back; a damaged one reads as none, so the explainer itself is still shown. */
export function readVoiceRef(v: unknown): ExplainerVoiceRef | null {
  if (!isRecord(v) || typeof v.narration !== "string" || !/^[a-z0-9][a-z0-9-]{7,63}$/.test(v.narration) || typeof v.voice !== "string" || v.voice.length > 200) return null;
  if (!Array.isArray(v.sentences) || v.sentences.length > 400 || !v.sentences.every((s) => typeof s === "string" && s.length <= 2000)) return null;
  return { narration: v.narration, voice: v.voice, sentences: v.sentences as string[] };
}

const ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
export const isExplainerId = (s: string): boolean => ID.test(s);
/** The id of an explainer made on a device (lara-sida device-tutor.ts DEVICE_EXPLAINER_PREFIX). */
export const DEVICE_PREFIX = "device-";

/** A kept record read back, or null when it is not one: a damaged file is left out of every list. */
export function parseRecord(text: string | null): ExplainerRecord | null {
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(v) || v.v !== 1 || typeof v.id !== "string" || !isExplainerId(v.id) || typeof v.madeAt !== "number" || typeof v.model !== "string" || !isRecord(v.for)) return null;
  const place = v.for.place === null ? { ok: true as const, place: null } : isRecord(v.for.place) ? readPlace(v.for.place) : { ok: false as const };
  const question = v.for.question;
  if (!place.ok || (question !== null && typeof question !== "string")) return null;
  const doc = validateExplainer(v.doc);
  if (!doc.ok) return null;
  const voice = readVoiceRef(v.voice);
  const sources = readCredits(v.sources);
  return { v: 1, id: v.id, madeAt: v.madeAt, model: v.model, for: { place: place.place, question: question as string | null }, doc: doc.value, ...(voice === null ? {} : { voice }), ...(sources.length > 0 ? { sources } : {}) };
}

/**
 * Drops the copied note text of every kept explainer made from one of these pages (purge-derived.ts). The explainer, its
 * question and the place's name stay, as he kept them; its text is asked for again only from a note that is still there.
 */
export async function forgetNoteText(files: ExplainerFiles, pages: ReadonlySet<string>): Promise<void> {
  for (const id of await files.ids()) {
    await writing(files, async () => {
      const text = await files.read(id);
      const place = parseRecord(text)?.for.place ?? null;
      if (place === null || !("note" in place) || place.note.text === "" || !pages.has(place.note.page)) return;
      const raw = JSON.parse(text!) as { for: { place: { note: object } } };
      await files.write(id, JSON.stringify({ ...raw, for: { ...raw.for, place: { note: { ...raw.for.place.note, text: "" } } } }) + "\n");
    });
  }
}

/** The last change of kept records asked for, by their folder's files: a change reads its file afresh, after the one before. */
const writes = new WeakMap<object, Promise<unknown>>();
function writing<T>(files: ExplainerFiles, run: () => Promise<T>): Promise<T> {
  const next = (writes.get(files) ?? Promise.resolve()).then(run);
  writes.set(files, next.catch(() => undefined));
  return next;
}

/** Where the records live: one file each. Tests pass a memory one. */
export interface ExplainerFiles {
  ids(): Promise<string[]>;
  read(id: string): Promise<string | null>;
  write(id: string, text: string): Promise<void>;
  remove(id: string): Promise<boolean>;
}

/** <dir>/<id>.json, each written whole (mode 0600, renamed into place), the folder mode 0700. */
export function nodeExplainerFiles(dir: string): ExplainerFiles {
  const path = (id: string): string => join(dir, id + ".json");
  return {
    async ids() {
      try {
        return (await readdir(dir)).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).filter(isExplainerId);
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return [];
        throw e;
      }
    },
    async read(id) {
      try {
        return await readFile(path(id), "utf8");
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
    },
    async write(id, text) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = path(id) + ".tmp-" + process.pid;
      const handle = await open(tmp, "w", 0o600);
      try {
        await handle.writeFile(text, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, path(id));
    },
    async remove(id) {
      try {
        await rm(path(id));
        return true;
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return false;
        throw e;
      }
    },
  };
}

/**
 * The explainer node and its "explains" edges, beside the course graph: one node per kept explainer, an edge to each
 * of its concepts, and, for one made from a note, an edge back to that page or section, named as the tutor keys the
 * place ("note:<page>" or "note:<page>/<section>"), so the notebook can count and open the explainers of its notes.
 */
export function explainerLinks(records: readonly ExplainerRecord[], graph: Graph | null): { nodes: { id: string; kind: "explainer"; title: string }[]; edges: { from: string; to: string; kind: "explains" }[] } {
  const known = new Set((graph?.concepts ?? []).map((c) => c.id));
  const noteEdge = (r: ExplainerRecord): { from: string; to: string; kind: "explains" }[] =>
    r.for.place !== null && "note" in r.for.place ? [{ from: "explainer:" + r.id, to: keyOfPlace(r.for.place), kind: "explains" }] : [];
  return {
    nodes: records.map((r) => ({ id: "explainer:" + r.id, kind: "explainer", title: r.doc.title })),
    edges: records.flatMap((r) => [...r.doc.concepts.filter((id) => graph === null || known.has(id)).map((id) => ({ from: "explainer:" + r.id, to: id, kind: "explains" as const })), ...noteEdge(r)]),
  };
}

/** What an explainer means, for search by meaning: its title, gist and each step's idea, text only (no formula, no narration). */
export const explainerMeaningText = (doc: ExplainerDoc): string => [doc.title, doc.gist, ...doc.steps.map((s) => s.idea)].join("\n");

/** What search holds of the kept explainers: one document each, its title, gist and steps, and its meaning text. */
export const explainerSearchDocs = (records: readonly ExplainerRecord[]): ExplainerSearchDoc[] =>
  records.map((r) => ({ id: r.id, title: r.doc.title, text: explainerText(r.doc), meaning: explainerMeaningText(r.doc) }));

export interface ExplainersDeps {
  readonly files: ExplainerFiles;
  /** The tutor's model, behind the tutor's ledger and caps; null when the tutor is off (offReason says why). */
  readonly model: Model | null;
  readonly offReason?: string;
  readonly graph: () => Promise<Graph | null>;
  readonly unit?: TutorRouteDeps["unit"];
  readonly now: () => number;
  readonly newId: () => string;
  /** Told after one is kept or deleted, so search can index it again. */
  readonly changed?: () => void;
  readonly log: (line: string) => void;
  /** The tutor's ledger, so a made explainer says what it cost. */
  readonly cost?: CostMeter;
}

export interface ExplainersRoute {
  get(path: string, query: URLSearchParams): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
  delete(path: string): Promise<Response | null>;
  /** Every kept record, newest first. */
  records(): Promise<ExplainerRecord[]>;
}

export const isExplainersPath = (path: string): boolean => path === API_EXPLAINERS || path.startsWith(API_EXPLAINERS + "/");
export function explainersMethods(path: string): readonly string[] {
  if (path === API_EXPLAINERS_MAKE) return ["POST"];
  if (path === API_EXPLAINERS) return ["GET", "POST"];
  if (path === API_EXPLAINERS_GRAPH) return ["GET"];
  return ["GET", "DELETE"];
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

export function createExplainersRoute(deps: ExplainersDeps): ExplainersRoute {
  let turn: Promise<unknown> = Promise.resolve();

  // A kept explainer's new ideas are matched against the course each time it is read: one the course holds is linked
  // as a concept, never listed as "not in your course yet". The file stays as it was made.
  const joined = (r: ExplainerRecord, graph: Graph | null): ExplainerRecord => (graph === null ? r : { ...r, doc: joinKnownIdeas(r.doc, graph) });
  const records = async (): Promise<ExplainerRecord[]> => {
    const ids = await deps.files.ids();
    const read = await Promise.all(ids.map(async (id) => parseRecord(await deps.files.read(id))));
    const graph = await deps.graph();
    return read.filter((r): r is ExplainerRecord => r !== null).map((r) => joined(r, graph)).sort((a, b) => b.madeAt - a.madeAt || (a.id < b.id ? -1 : 1));
  };

  const titles = async (): Promise<Map<string, string>> => new Map(((await deps.graph())?.concepts ?? []).map((c) => [c.id, c.title]));
  const summary = (r: ExplainerRecord, names: Map<string, string>) => ({
    id: r.id, title: r.doc.title, gist: r.doc.gist, madeAt: r.madeAt, steps: r.doc.steps.length,
    concepts: r.doc.concepts.map((id) => ({ id, title: names.get(id) ?? id })),
  });
  const reason = async (): Promise<string | null> => (deps.model === null ? (deps.offReason ?? TUTOR_OFF) : (await deps.graph()) === null ? COURSE_NOT_BUILT : null);

  const list = async (query: URLSearchParams): Promise<Response> => {
    const concept = query.get("concept");
    const names = await titles();
    const all = await records();
    const shown = concept === null || concept === "" ? all : all.filter((r) => r.doc.concepts.includes(concept));
    const why = await reason();
    return json(200, { v: 1, on: why === null, reason: why, explainers: shown.map((r) => summary(r, names)) });
  };

  const one = async (id: string): Promise<Response> => {
    if (!isExplainerId(id)) return refuse(404, "not-found", "no explainer has this id");
    const read = parseRecord(await deps.files.read(id));
    if (read === null) return refuse(404, "not-found", "no explainer has this id");
    const graph = await deps.graph();
    const r = joined(read, graph);
    const names = await titles();
    // One kept before explainers kept their sources is credited from the course as it is now; the file stays as it was.
    const sources = r.sources ?? (graph === null ? [] : explainerCredits(graph, r.doc.concepts, r.for.place !== null && "problem" in r.for.place ? r.for.place.problem : null));
    return json(200, { v: 1, explainer: { ...r, concepts: r.doc.concepts.map((c) => ({ id: c, title: names.get(c) ?? c })), ...(sources.length > 0 ? { sources } : {}) } });
  };

  const make = async (raw: string): Promise<Response> => {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
    if (!isRecord(body)) return refuse(400, "bad-request", "send { concept | problem | unit, question? }");
    const q = body.question;
    if (q !== undefined && (typeof q !== "string" || q.trim() === "" || q.length > MAX_QUESTION)) return refuse(400, "bad-request", "question must be 1 to " + MAX_QUESTION + " characters");
    const asked = readPlace(body);
    if (!asked.ok) return refuse(400, "bad-request", asked.message);
    const question = typeof q === "string" ? q.trim() : null;
    if (asked.place === null && question === null) return refuse(400, "bad-request", "name a place or ask a question");
    for (const k of Object.keys(body)) if (!["concept", "problem", "unit", "note", "question"].includes(k)) return refuse(400, "bad-request", "unknown field " + k);
    if (deps.model === null) return json(200, { on: false, reason: deps.offReason ?? TUTOR_OFF });
    const graph = await deps.graph();
    if (graph === null) return json(200, { on: false, reason: COURSE_NOT_BUILT });
    const found = await whereOf(asked.place, graph, deps.unit);
    if (!found.ok) return refuse(404, "not-found", found.message);
    if ((await deps.files.ids()).length >= MAX_EXPLAINERS) return refuse(507, "full", "At most " + MAX_EXPLAINERS + " explainers are kept. Delete one to make room.");
    const model = deps.model;
    // One making at a time.
    const run = turn.then(() => metered(deps.cost, isExplainerCall, () => askForExplainer(model, graph, found.where, question)));
    turn = run.catch(() => undefined);
    let outcome: MakeOutcome;
    let cost: CostView | null = null;
    try {
      const done = await run;
      outcome = done.value;
      cost = done.cost;
    } catch (e) {
      deps.log("lara-server: an explainer could not be made: " + (e as Error).message);
      return refuse(503, "tutor", MAKER_FAILED);
    }
    if (!outcome.ok) {
      deps.log("lara-server: an explainer failed its check twice: " + outcome.problems.slice(0, 5).join("; "));
      return refuse(422, "not-made", NOT_MADE);
    }
    const sources = explainerCredits(graph, outcome.doc.concepts, asked.place !== null && "problem" in asked.place ? asked.place.problem : null);
    const record: ExplainerRecord = {
      v: 1, id: deps.newId(), madeAt: deps.now(), model: outcome.model, for: { place: asked.place, question }, doc: outcome.doc, ...(sources.length > 0 ? { sources } : {}),
    };
    await deps.files.write(record.id, JSON.stringify(record) + "\n");
    deps.changed?.();
    return json(200, { on: true, explainer: summary(record, await titles()), placeKey: keyOfPlace(asked.place), ...(cost !== null ? { cost } : {}) });
  };

  /**
   * An explainer a device made while the Mac was off, sent when the Mac is back (POST /api/explainers, signed by the
   * device through Zephium). Checked as the Mac checks its own (paj's strict check, then against the course), kept once
   * by its id: the same one sent again is answered as kept, so a retry never makes a second.
   */
  const keepFromDevice = async (raw: string): Promise<Response> => {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
    if (!isRecord(body)) return refuse(400, "bad-request", "send { id, madeAt, model, question, place, doc }");
    for (const k of Object.keys(body)) if (!["id", "madeAt", "model", "question", "place", "doc"].includes(k)) return refuse(400, "bad-request", "unknown field " + k);
    const { id, madeAt, model, question } = body;
    if (typeof id !== "string" || !isExplainerId(id) || !id.startsWith(DEVICE_PREFIX)) return refuse(400, "bad-request", "id must be a device explainer's id");
    if (typeof madeAt !== "number" || !Number.isSafeInteger(madeAt) || madeAt <= 0) return refuse(400, "bad-request", "madeAt must be epoch milliseconds");
    if (typeof model !== "string" || model === "" || model.length > 200) return refuse(400, "bad-request", "model must be 1 to 200 characters");
    if (question !== null && (typeof question !== "string" || question.trim() === "" || question.length > MAX_QUESTION)) return refuse(400, "bad-request", "question must be null or 1 to " + MAX_QUESTION + " characters");
    const place = body.place === null || body.place === undefined ? { ok: true as const, place: null } : isRecord(body.place) ? readPlace(body.place) : { ok: false as const, message: "place must be an object" };
    if (!place.ok) return refuse(400, "bad-request", "place: " + ("message" in place ? place.message : "does not read"));
    const graph = await deps.graph();
    const checked = graph === null ? validateExplainer(body.doc) : checkAgainstCourse(body.doc, graph);
    if (!checked.ok) return refuse(422, "not-made", NOT_MADE);
    const doc = "doc" in checked ? checked.doc : checked.value;
    const sources = graph === null ? [] : explainerCredits(graph, doc.concepts, place.place !== null && "problem" in place.place ? place.place.problem : null);
    const record: ExplainerRecord = { v: 1, id, madeAt, model, for: { place: place.place, question: question as string | null }, doc, ...(sources.length > 0 ? { sources } : {}) };
    const had = await deps.files.read(id);
    if (had !== null) {
      const old = parseRecord(had);
      if (old !== null && JSON.stringify(old.doc) === JSON.stringify(record.doc)) return json(200, { kept: id, already: true });
      return refuse(409, "taken", "another explainer has this id");
    }
    if ((await deps.files.ids()).length >= MAX_EXPLAINERS) return refuse(507, "full", "At most " + MAX_EXPLAINERS + " explainers are kept. Delete one to make room.");
    const turned = turn.then(() => deps.files.write(id, JSON.stringify(record) + "\n"));
    turn = turned.catch(() => undefined);
    await turned;
    deps.changed?.();
    return json(200, { kept: id, explainer: summary(record, await titles()) });
  };

  return {
    records,
    async get(path, query) {
      if (path === API_EXPLAINERS) return list(query);
      if (path === API_EXPLAINERS_GRAPH) return json(200, { v: 1, ...explainerLinks(await records(), await deps.graph()) });
      if (path.startsWith(API_EXPLAINERS + "/") && path !== API_EXPLAINERS_MAKE) return one(decodeURIComponent(path.slice(API_EXPLAINERS.length + 1)));
      return null;
    },
    async post(path, raw) {
      if (path === API_EXPLAINERS) return keepFromDevice(raw);
      return path === API_EXPLAINERS_MAKE ? make(raw) : null;
    },
    async delete(path) {
      if (!path.startsWith(API_EXPLAINERS + "/") || path === API_EXPLAINERS_MAKE || path === API_EXPLAINERS_GRAPH) return null;
      const id = decodeURIComponent(path.slice(API_EXPLAINERS.length + 1));
      if (!isExplainerId(id) || !(await deps.files.remove(id))) return refuse(404, "not-found", "no explainer has this id");
      deps.changed?.();
      return json(200, { deleted: id });
    },
  };
}

/**
 * The kept explainers as the voice sees them: an explainer's kept narration, written into its own file beside the
 * document (every other field kept as it was), and the sentence lists of the voiced ones.
 */
export function explainerVoiceStore(files: ExplainerFiles): {
  read(id: string): Promise<{ readonly ref: ExplainerVoiceRef | null; readonly madeAt: number } | null>;
  write(id: string, ref: ExplainerVoiceRef): Promise<void>;
  voiced(): Promise<(readonly string[])[]>;
} {
  return {
    async read(id) {
      if (!isExplainerId(id)) return null;
      const r = parseRecord(await files.read(id));
      return r === null ? null : { ref: r.voice ?? null, madeAt: r.madeAt };
    },
    async write(id, ref) {
      if (!isExplainerId(id)) return;
      // One write at a time, each reading the file afresh, so two plays never lose a field.
      await writing(files, async () => {
        const text = await files.read(id);
        if (parseRecord(text) === null) return;
        const raw = JSON.parse(text!) as Record<string, unknown>;
        await files.write(id, JSON.stringify({ ...raw, voice: { narration: ref.narration, voice: ref.voice, sentences: [...ref.sentences] } }) + "\n");
      });
    },
    async voiced() {
      const ids = await files.ids();
      const out: (readonly string[])[] = [];
      for (const id of ids) {
        const r = parseRecord(await files.read(id));
        if (r?.voice !== undefined) out.push(r.voice.sentences);
      }
      return out;
    },
  };
}
