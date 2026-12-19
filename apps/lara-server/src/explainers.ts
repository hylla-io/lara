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
import { explainerText, formatSpec, issueLines, validateExplainer, type ExplainerDoc } from "@hylla-io/paj/explainer";
import type { Graph } from "karta";
import { COURSE_NOT_BUILT, isRecord, TUTOR_OFF } from "lara-delat";
import { conceptsByWords, type Where } from "lara-larare";
import type { JsonSchema, Message, Model, Response as ModelResponse } from "uttag";
import type { ExplainerSearchDoc } from "./search.ts";
import { keyOfPlace, MAX_QUESTION, type Place, readPlace, type TutorRouteDeps, whereOf } from "./tutor-route.ts";

export const API_EXPLAINERS = "/api/explainers";
export const API_EXPLAINERS_MAKE = "/api/explainers/make";
export const API_EXPLAINERS_GRAPH = "/api/explainers/graph";
/** The most explainers kept; making one more is refused until one is deleted. */
export const MAX_EXPLAINERS = 500;
export const EXPLAINER_MAX_OUTPUT_TOKENS = 6000;
export const NOT_MADE = "The explainer did not come out right this time. Try again, or ask in other words.";
export const MAKER_FAILED = "The tutor could not make the explainer just now. Try again in a moment.";

/** The system prompt: short; the format follows it, written from the same data the check uses. */
export const EXPLAINER_SYSTEM_LINES: readonly string[] = [
  "You are Lärare. You write short explainers for one adult who is relearning maths.",
  "Reply only with one lara-explainer JSON document, exactly as the format below says.",
  "Start high: the first step gives the whole idea in plain words; each next step adds one idea.",
  "Use a picture only where it shows the idea better than words; most steps need one or none.",
  "Name only concept ids the context lists; an idea with no id there goes in newIdeas.",
  "Short plain sentences, common words; never say the same thing twice.",
];
export const explainerSystem = (): string => EXPLAINER_SYSTEM_LINES.join("\n") + "\n\n" + formatSpec();

/** Loose on purpose: the real check is paj's, whose words name every problem for the repair round. */
export const EXPLAINER_SCHEMA: JsonSchema = {
  type: "object",
  required: ["lara", "v", "title", "concepts", "gist", "steps"],
  properties: { lara: { type: "string" }, v: { type: "integer" }, title: { type: "string" }, concepts: { type: "array", items: { type: "string" } }, gist: { type: "string" }, steps: { type: "array", items: { type: "object" } }, newIdeas: { type: "array", items: { type: "object" } } },
};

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
}

const ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
export const isExplainerId = (s: string): boolean => ID.test(s);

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
  return { v: 1, id: v.id, madeAt: v.madeAt, model: v.model, for: { place: place.place, question: question as string | null }, doc: doc.value };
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

/** The ids the model may name, with titles and gists: the place's concepts, what they need and open, and words found. */
function candidates(graph: Graph, focus: readonly string[], question: string | null): string[] {
  const out = new Set<string>(focus);
  for (const id of focus) {
    for (const e of graph.edges) {
      if (e.kind !== "prereq" && e.kind !== "uses" && e.kind !== "next-step") continue;
      if (e.to === id) out.add(e.from);
      if (e.from === id) out.add(e.to);
    }
  }
  if (question !== null) for (const id of conceptsByWords(graph, question).slice(0, 6)) out.add(id);
  return [...out].slice(0, 24);
}

const flat = (blocks: readonly { kind: string; text?: string; latex?: string; items?: string[] }[]): string =>
  blocks.map((b) => b.text ?? (b.latex !== undefined ? "$" + b.latex + "$" : (b.items ?? []).join("; "))).filter((s) => s !== "").join(" ");

/**
 * The context of one making, as plain lines: where he is (the place's own data), the concepts the explainer may
 * name, and the question. A problem's answer, hints and solution are never in it.
 */
export function explainerContext(graph: Graph, where: Where | undefined, question: string | null): { text: string; focus: string[] } {
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const sources = new Map(graph.sources.map((s) => [s.id, s.title]));
  const lines: string[] = [];
  let focus: string[] = [];
  if (where?.kind === "concept") {
    const c = concepts.get(where.conceptId);
    if (c !== undefined) {
      focus = [c.id];
      lines.push("Explain the concept " + c.id + ": " + c.title + ". " + c.one_line, "Its short note: " + c.short);
      const needs = graph.edges.filter((e) => e.kind === "prereq" && e.to === c.id).map((e) => concepts.get(e.from)).filter((x) => x !== undefined);
      if (needs.length > 0) lines.push("It needs: " + needs.map((n) => n.id + " " + n.title).join("; ") + ".");
      for (const s of c.spans.slice(0, 4)) lines.push("In his book " + (sources.get(s.source) ?? s.source) + (s.chapter ? ", chapter " + s.chapter : "") + (s.section ? ", section " + s.section : "") + ".");
    }
  } else if (where?.kind === "problem") {
    const p = graph.problems.find((x) => x.id === where.problemId);
    if (p !== undefined) {
      focus = p.concepts.filter((id) => concepts.has(id));
      lines.push("He is working this problem; explain the idea behind it, and do not solve it: " + flat(p.statement as never));
    }
  } else if (where?.kind === "unit") {
    focus = where.conceptIds.filter((id) => concepts.has(id)).slice(0, 8);
    lines.push('Explain what the unit "' + where.title + '" of his course is about, as one connected story.');
  } else if (where?.kind === "note") {
    lines.push("Explain what this part of his notes is about: " + where.text.slice(0, 1500));
  }
  const ids = candidates(graph, focus, question);
  if (ids.length > 0) lines.push("Course concepts you may name (id: title. gist):", ...ids.map((id) => "- " + id + ": " + concepts.get(id)!.title + ". " + concepts.get(id)!.one_line));
  else lines.push("No course concept is near this; put every idea you use in newIdeas.");
  lines.push(question !== null ? "His question: " + question : "Explain this to him.");
  return { text: lines.join("\n"), focus };
}

/** The reply's JSON: checked structured output, or JSON in the text (fences allowed). */
function jsonOf(r: ModelResponse): unknown {
  if (r.json !== undefined) return r.json;
  const text = r.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The document checked by paj and against the course: every concept id must be the course's. */
export function checkAgainstCourse(value: unknown, graph: Graph): { ok: true; doc: ExplainerDoc } | { ok: false; problems: string[] } {
  if (value === undefined) return { ok: false, problems: ["the reply is not one JSON object"] };
  const r = validateExplainer(value);
  const known = new Set(graph.concepts.map((c) => c.id));
  // Both checks at once, so one repair round can fix every problem.
  const ids = isRecord(value) && Array.isArray(value.concepts) ? value.concepts : [];
  const unknown = ids.flatMap((id, i) => (typeof id !== "string" || known.has(id) ? [] : ["concepts[" + i + "]: no course concept has the id " + JSON.stringify(id) + "; name it in newIdeas instead"]));
  const problems = [...(r.ok ? [] : issueLines(r.errors)), ...unknown];
  return problems.length > 0 || !r.ok ? { ok: false, problems } : { ok: true, doc: r.value };
}

/** A new idea named exactly as a concept of the course (its title or an alias) is that concept: linked, not listed as new. */
export function joinKnownIdeas(doc: ExplainerDoc, graph: Graph): ExplainerDoc {
  const byName = new Map<string, string>();
  for (const c of graph.concepts) for (const n of [c.title, ...(c.aliases ?? [])]) byName.set(n.trim().toLowerCase(), c.id);
  const concepts = [...doc.concepts];
  const rest: { name: string; why?: string }[] = [];
  for (const n of doc.newIdeas ?? []) {
    const id = byName.get(n.name.trim().toLowerCase());
    if (id !== undefined && concepts.length < 6) {
      if (!concepts.includes(id)) concepts.push(id);
    } else rest.push(n);
  }
  const { newIdeas: _old, ...base } = doc;
  return { ...base, concepts, ...(rest.length > 0 ? { newIdeas: rest } : {}) };
}

export type MakeOutcome = { readonly ok: true; readonly doc: ExplainerDoc; readonly model: string; readonly calls: number } | { readonly ok: false; readonly problems: readonly string[]; readonly calls: number };

/** Asks the model once, and once more naming every problem when the first reply fails the check. Model errors are thrown. */
export async function askForExplainer(model: Model, graph: Graph, where: Where | undefined, question: string | null): Promise<MakeOutcome> {
  const { text } = explainerContext(graph, where, question);
  const first: Message = { role: "user", parts: [{ type: "text", text }] };
  const send = (messages: Message[], tag: string) =>
    model.complete({ system: explainerSystem(), messages, json: { schema: EXPLAINER_SCHEMA, name: "lara_explainer" }, maxOutputTokens: EXPLAINER_MAX_OUTPUT_TOKENS, tag });
  const reply = await send([first], "explainer");
  const once = checkAgainstCourse(jsonOf(reply), graph);
  if (once.ok) return { ok: true, doc: joinKnownIdeas(once.doc, graph), model: reply.model, calls: 1 };
  const again = await send([
    first,
    { role: "assistant", parts: [{ type: "text", text: reply.text !== "" ? reply.text : JSON.stringify(reply.json ?? null) }] },
    { role: "user", parts: [{ type: "text", text: "That explainer cannot be used. Fix these problems and send the whole JSON again:\n" + once.problems.slice(0, 20).map((p) => "- " + p).join("\n") }] },
  ], "explainer-repair");
  const twice = checkAgainstCourse(jsonOf(again), graph);
  if (twice.ok) return { ok: true, doc: joinKnownIdeas(twice.doc, graph), model: again.model, calls: 2 };
  return { ok: false, problems: twice.problems, calls: 2 };
}

/** The explainer node and its "explains" edges, beside the course graph: one node per kept explainer. */
export function explainerLinks(records: readonly ExplainerRecord[], graph: Graph | null): { nodes: { id: string; kind: "explainer"; title: string }[]; edges: { from: string; to: string; kind: "explains" }[] } {
  const known = new Set((graph?.concepts ?? []).map((c) => c.id));
  return {
    nodes: records.map((r) => ({ id: "explainer:" + r.id, kind: "explainer", title: r.doc.title })),
    edges: records.flatMap((r) => r.doc.concepts.filter((id) => graph === null || known.has(id)).map((id) => ({ from: "explainer:" + r.id, to: id, kind: "explains" as const }))),
  };
}

/** What search holds of the kept explainers: one document each, its title, gist and steps. */
export const explainerSearchDocs = (records: readonly ExplainerRecord[]): ExplainerSearchDoc[] => records.map((r) => ({ id: r.id, title: r.doc.title, text: explainerText(r.doc) }));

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
  if (path === API_EXPLAINERS || path === API_EXPLAINERS_GRAPH) return ["GET"];
  return ["GET", "DELETE"];
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

export function createExplainersRoute(deps: ExplainersDeps): ExplainersRoute {
  let turn: Promise<unknown> = Promise.resolve();

  const records = async (): Promise<ExplainerRecord[]> => {
    const ids = await deps.files.ids();
    const read = await Promise.all(ids.map(async (id) => parseRecord(await deps.files.read(id))));
    return read.filter((r): r is ExplainerRecord => r !== null).sort((a, b) => b.madeAt - a.madeAt || (a.id < b.id ? -1 : 1));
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
    const r = parseRecord(await deps.files.read(id));
    if (r === null) return refuse(404, "not-found", "no explainer has this id");
    const names = await titles();
    return json(200, { v: 1, explainer: { ...r, concepts: r.doc.concepts.map((c) => ({ id: c, title: names.get(c) ?? c })) } });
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
    const run = turn.then(() => askForExplainer(model, graph, found.where, question));
    turn = run.catch(() => undefined);
    let outcome: MakeOutcome;
    try {
      outcome = await run;
    } catch (e) {
      deps.log("lara-server: an explainer could not be made: " + (e as Error).message);
      return refuse(503, "tutor", MAKER_FAILED);
    }
    if (!outcome.ok) {
      deps.log("lara-server: an explainer failed its check twice: " + outcome.problems.slice(0, 5).join("; "));
      return refuse(422, "not-made", NOT_MADE);
    }
    const record: ExplainerRecord = { v: 1, id: deps.newId(), madeAt: deps.now(), model: outcome.model, for: { place: asked.place, question }, doc: outcome.doc };
    await deps.files.write(record.id, JSON.stringify(record) + "\n");
    deps.changed?.();
    return json(200, { on: true, explainer: summary(record, await titles()), placeKey: keyOfPlace(asked.place) });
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
