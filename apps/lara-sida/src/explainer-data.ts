/**
 * The kept explainers as the pages read them, as plain data (CONTRACT.md, "Explainers"): the answers of
 * GET /api/explainers and GET /api/explainers/<id> checked, the Explainers page's addresses, and the words a making
 * or a failure says. One document is sent once; Watch and Read are two views of it, picked in the shell's View slot.
 */
import { validateExplainer, type ExplainerDoc } from "@hylla-io/paj/explainer";
import type { CreditView } from "lara-delat";
import { asCredits } from "./credit-data.ts";

export const API_EXPLAINERS = "/api/explainers";
export const API_EXPLAINERS_MAKE = "/api/explainers/make";
export const EXPLAINERS_PAGE = "/paj.html";

export interface ExplainerSummary {
  readonly id: string;
  readonly title: string;
  readonly gist: string;
  readonly madeAt: number;
  readonly steps: number;
  readonly concepts: readonly { readonly id: string; readonly title: string }[];
}

export interface ExplainerList {
  /** Whether a new one can be made: the tutor is on and the course built. */
  readonly on: boolean;
  readonly reason: string | null;
  readonly explainers: readonly ExplainerSummary[];
}

/**
 * The stored content of a kept explainer as one string: its document and the question it answered, every object's
 * keys in one order, so two copies of the same content give the same string however their files were written.
 */
export function contentKey(x: { readonly doc: unknown; readonly question: string | null }): string {
  return canonical({ doc: x.doc, question: x.question });
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
  }
  return JSON.stringify(v) ?? "null";
}

/** One row of the list and every kept copy it stands for (its own id first): deleting the row deletes them all. */
export interface FoldedRow<T> {
  readonly row: T;
  readonly copies: readonly string[];
}

type Foldable = Pick<ExplainerSummary, "id" | "title" | "gist" | "madeAt" | "steps">;
const lookAlike = (groupOf: (id: string) => string, r: Foldable): string => groupOf(r.id) + "\u0000" + r.title.trim() + "\u0000" + r.gist.trim() + "\u0000" + r.steps;

/** The ids whose content must be read to know whether they are copies: those that look alike (title, gist, steps) in one group. */
export function twinCandidates(rows: readonly Foldable[], groupOf: (id: string) => string = () => ""): string[] {
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(lookAlike(groupOf, r), [...(by.get(lookAlike(groupOf, r)) ?? []), r.id]);
  return [...by.values()].filter((ids) => ids.length > 1).flat();
}

/**
 * The list as shown: explainers whose stored content is the same (contentOf: the same contentKey) in the same group
 * (groupOf: a project) are one row, the newest, standing for all of them; the order is otherwise kept. An explainer
 * whose content is not known (contentOf null), or that differs in any way, is a row of its own.
 */
export function foldExplainers<T extends Pick<ExplainerSummary, "id" | "madeAt">>(rows: readonly T[], groupOf: (id: string) => string, contentOf: (id: string) => string | null): FoldedRow<T>[] {
  const keyOf = (r: T): string => {
    const c = contentOf(r.id);
    return c === null ? "\u0001" + r.id : groupOf(r.id) + "\u0000" + c;
  };
  const groups = new Map<string, T[]>();
  for (const r of rows) groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), r]);
  const out: FoldedRow<T>[] = [];
  for (const r of rows) {
    const all = groups.get(keyOf(r))!;
    const newest = all.reduce((a, b) => (b.madeAt > a.madeAt ? b : a));
    if (newest !== r) continue;
    out.push({ row: r, copies: [r.id, ...all.filter((x) => x !== r).map((x) => x.id)] });
  }
  return out;
}

/**
 * The list folded by content: only the ones that look alike are read (read: the kept explainer, or null when it
 * cannot be read, which keeps it a row of its own), so a list with no copies reads nothing more.
 */
export async function foldKept<T extends Foldable>(rows: readonly T[], groupOf: (id: string) => string, read: (id: string) => Promise<Pick<KeptExplainer, "doc" | "question"> | null>): Promise<FoldedRow<T>[]> {
  const ids = twinCandidates(rows, groupOf);
  const keys = new Map(await Promise.all(ids.map(async (id) => [id, await read(id).then((x) => (x === null ? null : contentKey(x)), () => null)] as const)));
  return foldExplainers(rows, groupOf, (id) => keys.get(id) ?? null);
}

export interface KeptExplainer {
  readonly id: string;
  readonly madeAt: number;
  readonly model: string;
  readonly question: string | null;
  readonly doc: ExplainerDoc;
  readonly concepts: readonly { readonly id: string; readonly title: string }[];
  /** The books it is made from, as their credit; absent when none asks for credit. */
  readonly sources?: readonly CreditView[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const conceptsOf = (v: unknown): { id: string; title: string }[] =>
  Array.isArray(v) ? v.flatMap((c) => (isObj(c) && typeof c.id === "string" && typeof c.title === "string" ? [{ id: c.id, title: c.title }] : [])) : [];

function summaryOf(v: unknown): ExplainerSummary | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.title !== "string" || typeof v.gist !== "string" || typeof v.madeAt !== "number" || typeof v.steps !== "number") return null;
  return { id: v.id, title: v.title, gist: v.gist, madeAt: v.madeAt, steps: v.steps, concepts: conceptsOf(v.concepts) };
}

export function asExplainerList(v: unknown): ExplainerList | null {
  if (!isObj(v) || v.v !== 1 || typeof v.on !== "boolean" || !Array.isArray(v.explainers)) return null;
  return { on: v.on, reason: typeof v.reason === "string" ? v.reason : null, explainers: v.explainers.map(summaryOf).filter((s): s is ExplainerSummary => s !== null) };
}

/** One kept explainer; null when its document does not pass paj's check here too, so nothing unchecked is drawn. */
export function asKeptExplainer(v: unknown): KeptExplainer | null {
  if (!isObj(v) || v.v !== 1 || !isObj(v.explainer)) return null;
  const x = v.explainer;
  if (typeof x.id !== "string" || typeof x.madeAt !== "number" || typeof x.model !== "string" || !isObj(x.for)) return null;
  const doc = validateExplainer(x.doc);
  if (!doc.ok) return null;
  const sources = asCredits(x.sources);
  return { id: x.id, madeAt: x.madeAt, model: x.model, question: typeof x.for.question === "string" ? x.for.question : null, doc: doc.value, concepts: conceptsOf(x.concepts), ...(sources.length > 0 ? { sources } : {}) };
}

/** A part of the notebook an explainer is made from: its page, the section when it is one, and its converted text (at most NOTE_TEXT_MAX). */
export type NotePlace = { readonly page: string; readonly section?: string; readonly text: string };
/** The most text of a note sent with an asking (the server's MAX_NOTE_TEXT). */
export const NOTE_TEXT_MAX = 4000;

/** What a new explainer is made of: a place (a concept, a problem, a unit or a note), a question, or both. */
export type MakeAsk = { readonly concept?: string; readonly problem?: string; readonly unit?: string; readonly note?: NotePlace; readonly question?: string };

/** The views of one explainer, in the View slot. */
export type ExplainerView = "watch" | "read";
export const EXPLAINER_VIEWS: readonly { readonly id: ExplainerView; readonly label: string }[] = [
  { id: "watch", label: "Watch" },
  { id: "read", label: "Read" },
];

/** What the Explainers page shows, from its address. */
export type PajRoute =
  | { readonly kind: "list" }
  | { readonly kind: "demo"; readonly index: number }
  | { readonly kind: "kept"; readonly id: string; readonly view: ExplainerView }
  | { readonly kind: "concept"; readonly id: string }
  | { readonly kind: "make"; readonly ask: MakeAsk };

const decode = (s: string): string | null => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};

/**
 * "#x/<id>" (with "?view=read") is a kept explainer; "#concept=<id>" the ones of a concept; "#make?concept=…&q=…"
 * the making of one; "#scene-<n>" a demo; anything else the list.
 */
export function parsePajHash(hash: string, demos: number): PajRoute {
  const kept = /^#x\/([^?]+)(?:\?view=(watch|read))?$/.exec(hash);
  if (kept) {
    const id = decode(kept[1]!);
    if (id !== null && id !== "") return { kind: "kept", id, view: (kept[2] as ExplainerView | undefined) ?? "watch" };
  }
  const concept = /^#concept=(.+)$/.exec(hash);
  if (concept) {
    const id = decode(concept[1]!);
    if (id !== null && id !== "") return { kind: "concept", id };
  }
  if (hash.startsWith("#make?")) {
    const q = new URLSearchParams(hash.slice("#make?".length));
    const ask: { concept?: string; problem?: string; unit?: string; note?: NotePlace; question?: string } = {};
    for (const k of ["concept", "problem", "unit"] as const) {
      const v = q.get(k);
      if (v !== null && v !== "") ask[k] = v;
    }
    // A note: note=<page>, section=<id> when it is one, text=<its converted text>; a note with no text is no place.
    const page = q.get("note");
    const text = q.get("text");
    const section = q.get("section");
    if (page !== null && page !== "" && text !== null && text.trim() !== "") ask.note = { page, ...(section !== null && section !== "" ? { section } : {}), text: text.slice(0, NOTE_TEXT_MAX) };
    const question = q.get("q");
    if (question !== null && question.trim() !== "") ask.question = question.trim().slice(0, 2000);
    const places = ["concept", "problem", "unit", "note"].filter((k) => k in ask).length;
    if (places <= 1 && (places === 1 || ask.question !== undefined)) return { kind: "make", ask };
  }
  const demo = /^#scene-(\d{1,4})$/.exec(hash);
  if (demo) {
    const n = Number(demo[1]) - 1;
    if (n >= 0 && n < demos) return { kind: "demo", index: n };
  }
  return { kind: "list" };
}

export const keptHash = (id: string, view: ExplainerView = "watch"): string => "#x/" + encodeURIComponent(id) + (view === "read" ? "?view=read" : "");
export const conceptExplainersHref = (id: string): string => EXPLAINERS_PAGE + "#concept=" + encodeURIComponent(id);

/** The address that makes an explainer of a place or a question. */
export function makeHref(ask: MakeAsk): string {
  const q = new URLSearchParams();
  for (const k of ["concept", "problem", "unit"] as const) if (ask[k] !== undefined) q.set(k, ask[k]!);
  if (ask.note !== undefined) {
    q.set("note", ask.note.page);
    if (ask.note.section !== undefined) q.set("section", ask.note.section);
    q.set("text", ask.note.text.slice(0, NOTE_TEXT_MAX));
  }
  if (ask.question !== undefined && ask.question.trim() !== "") q.set("q", ask.question.trim());
  return EXPLAINERS_PAGE + "#make?" + q.toString();
}

/** The body of POST /api/explainers/make. */
export const makeBody = (ask: MakeAsk): string => JSON.stringify(ask);

/** "Explainers: 2", the link on a concept to its explainers; nothing for none, so no link leads nowhere. */
export const explainersCount = (n: number): string | null => (n <= 0 ? null : "Explainers: " + n);

/** What the making line says before anything is made: what it costs, in the tutor's own count. */
export const MAKE_COST = "It uses one or two of today's 50 tutor questions.";
export const MAKING = "Making it. This can take a minute.";

/** What a failed making says. */
export function makeFailure(status: number | null, body: unknown): string {
  if (status === null) return "Lära on your Mac cannot be reached. Try again when it is back.";
  const message = isObj(body) && typeof body.message === "string" ? body.message : "";
  if (status === 404) return "That idea is not in your course any more.";
  if ((status === 422 || status === 503 || status === 507) && message !== "") return message;
  return "The explainer could not be made just now. Try again in a moment.";
}

/** "18 December", the day one was made; the year only when it is not this year's. */
export function madeWords(at: number, now: number): string {
  const d = new Date(at);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const same = new Date(now).getFullYear() === d.getFullYear();
  return d.getDate() + " " + months[d.getMonth()] + (same ? "" : " " + d.getFullYear());
}

/** The list's title for the person's own: what the list holds, never a count said twice. */
export const listLede = (mine: number): string => (mine === 0 ? "Short animated scenes with captions. The tutor makes new ones from your course." : "Made for you by the tutor. Pick one to watch or read.");
export const NONE_YET = "None yet. Open an idea in your course and choose Explain this to me.";

// ---- made on a device, waiting for the Mac -------------------------------------------------------

/** Where a device-made explainer was asked from, as kept on the device. */
export type DeviceAskPlace = { readonly kind: "concept" | "problem" | "unit"; readonly id: string } | null;

/** The calm line while explainers made on this device wait for the Mac: "1 explainer waits for the Mac". */
export function waitingWords(n: number): string | null {
  return n <= 0 ? null : n === 1 ? "1 explainer waits for the Mac" : n + " explainers wait for the Mac";
}

/** The body of POST /api/explainers for one made on this device; the Mac checks it as its own. */
export function deviceKeepBody(x: KeptExplainer, place: DeviceAskPlace): string {
  return JSON.stringify({ id: x.id, madeAt: x.madeAt, model: x.model, question: x.question, place: place === null ? null : { [place.kind]: place.id }, doc: x.doc });
}

/**
 * What an answer to that POST means for the copy on this device: "kept" (the Mac has it now, or had it: the device's
 * copy goes), "stays" (the Mac will never take it: kept on this device only, and no longer said to wait), or "waits"
 * (the Mac did not answer, or is full or busy: sent again next time).
 */
export function sendOutcome(status: number | null): "kept" | "stays" | "waits" {
  if (status === 200) return "kept";
  if (status === 400 || status === 409 || status === 422) return "stays";
  return "waits";
}

/** A new id for an explainer made on this device: the time, and a little chance, so two devices never pick the same. */
export function deviceExplainerId(prefix: string, now: number, random: () => number = Math.random): string {
  return prefix + now.toString(36) + "-" + Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0");
}
