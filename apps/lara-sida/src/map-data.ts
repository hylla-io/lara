/**
 * The concept map's contract with lara-server, as plain data: the graph and what is mastered,
 * the frontier, one concept explained, and a self-grade. Parsers keep what they can read and drop
 * the rest; a missing endpoint (404) or a server without the service (503) is a normal answer the
 * page degrades on with a plain note.
 */
import type { Block as KartaBlock, Span } from "karta";
import type { Prereq } from "./graph-layout.ts";
import { serverMessage } from "./server-words.ts";

export const API_GRAPH = "/api/graph";
export const API_NEXT = "/api/next";
export const API_MASTERY = "/api/mastery";
export const API_PAGES_NEW = "/api/pages";
export const conceptPath = (id: string): string => "/api/concept/" + encodeURIComponent(id);
/** The page's own address for a concept. */
export const conceptHref = (id: string): string => "/map.html?concept=" + encodeURIComponent(id);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export interface ConceptRef {
  readonly id: string;
  readonly title: string;
  readonly one_line: string;
}

function parseRef(v: unknown): ConceptRef | undefined {
  if (!isObj(v) || typeof v.id !== "string" || v.id === "") return undefined;
  return { id: v.id, title: str(v.title, v.id) || v.id, one_line: str(v.one_line) };
}
const refs = (v: unknown): ConceptRef[] => list(v).map(parseRef).filter((r): r is ConceptRef => r !== undefined);

// ---- the graph ----------------------------------------------------------------------------------

export interface MapGraph {
  readonly concepts: readonly ConceptRef[];
  readonly prereqs: readonly Prereq[];
  readonly mastered: ReadonlySet<string>;
}

/** GET /api/graph: { graph, mastered }. Only concepts and prerequisite edges are kept; each id once. */
export function parseGraphReply(value: unknown): MapGraph {
  const o = isObj(value) ? value : {};
  const graph = isObj(o.graph) ? o.graph : {};
  const seen = new Set<string>();
  const concepts = refs(graph.concepts).filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  const prereqs: Prereq[] = list(graph.edges).flatMap((e) =>
    isObj(e) && e.kind === "prereq" && typeof e.from === "string" && typeof e.to === "string" ? [[e.from, e.to] as const] : [],
  );
  return { concepts, prereqs, mastered: new Set(strs(o.mastered)) };
}

/** GET /api/next: { frontier: [{ id, title, one_line }] }. */
export function parseNext(value: unknown): ConceptRef[] {
  return isObj(value) ? refs(value.frontier) : [];
}

/** What a concept needs first, in words for the list: "Needs Limits and Sets." or "Needs nothing first." */
export function needsText(id: string, prereqs: readonly Prereq[], title: (id: string) => string): string {
  const needs = [...new Set(prereqs.filter(([, to]) => to === id).map(([from]) => from))].map(title);
  if (needs.length === 0) return "Needs nothing first.";
  const last = needs.pop()!;
  return "Needs " + (needs.length === 0 ? last : needs.join(", ") + " and " + last) + ".";
}

/** What the map says when there is no graph yet, in plain words. */
export const EMPTY_GRAPH_NOTE =
  "There is no concept map yet. A map comes from a book: the lara-bok command reads the book and makes a graph of its concepts, and the graph is put on this server with PUT /api/graph. Then the map shows here.";

/**
 * A plain note for a map, a concept, a grade or a plan that did not come back, with the
 * server's own message from its { error, message } body when it sent one.
 */
export function mapFailure(status: number | null, what: "map" | "concept" | "grade" | "plan", body?: unknown): string {
  if (status === null) return "The server cannot be reached right now.";
  const said = serverMessage(body);
  const with_ = (s: string): string => (said === "" ? s + "." : s + ": " + said + ".");
  // The server answers 404 to a grade when the concept was taken out of the graph.
  if (status === 404 && what === "grade") return "This concept is no longer in the map, so the grade was not saved.";
  if (status === 404 && what === "concept") return "This concept is not in the map.";
  if (status === 404 && what === "plan") return "This server cannot make a study plan yet.";
  if (status === 503) return what === "grade" ? "This server does not keep what you have mastered yet." : "This server does not keep a concept map yet.";
  if (status === 404) return "This server does not keep a concept map yet.";
  if (status === 507) return with_("The record of what you have mastered is full, so this was not saved");
  if (status === 422 && what === "concept") return with_("This concept cannot be shown, because the map has a fault");
  if (status === 422 && what === "plan") return with_("No plan can be made from this");
  if (status === 400) return with_("The server could not use this request");
  if (status === 500) return with_("The server could not read what it keeps (it answered 500)");
  return with_("That did not work (the server answered " + status + ")");
}

// ---- one concept ------------------------------------------------------------------------------

const BLOCK_KINDS = new Set(["text", "list", "table", "steps", "math", "quote", "scene"]);

function parseSpan(v: unknown): Span | undefined {
  if (!isObj(v) || typeof v.source !== "string") return undefined;
  const pages = isObj(v.pages) && typeof v.pages.from === "number" && typeof v.pages.to === "number" ? { pages: { from: v.pages.from, to: v.pages.to } } : {};
  return {
    source: v.source,
    ...(typeof v.chapter === "string" ? { chapter: v.chapter } : {}),
    ...(typeof v.section === "string" ? { section: v.section } : {}),
    ...pages,
  };
}

/** One of karta's blocks; undefined for a kind or a shape this page does not know. */
export function parseKartaBlock(v: unknown): KartaBlock | undefined {
  if (!isObj(v) || typeof v.kind !== "string" || !BLOCK_KINDS.has(v.kind)) return undefined;
  switch (v.kind) {
    case "text":
      return typeof v.text === "string" ? { kind: "text", text: v.text } : undefined;
    case "list":
      return { kind: "list", items: strs(v.items) };
    case "steps":
      return { kind: "steps", steps: strs(v.steps) };
    case "table":
      return { kind: "table", header: strs(v.header), rows: list(v.rows).map(strs) };
    case "math":
      return typeof v.latex === "string" ? { kind: "math", latex: v.latex, ...(typeof v.display === "boolean" ? { display: v.display } : {}) } : undefined;
    case "quote": {
      if (typeof v.text !== "string") return undefined;
      const span = parseSpan(v.span);
      return { kind: "quote", text: v.text, ...(typeof v.by === "string" ? { by: v.by } : {}), ...(span ? { span } : {}) };
    }
    default:
      return typeof v.scene === "string" ? { kind: "scene", scene: v.scene, ...(typeof v.caption === "string" ? { caption: v.caption } : {}) } : undefined;
  }
}
const blocks = (v: unknown): KartaBlock[] => list(v).map(parseKartaBlock).filter((b): b is KartaBlock => b !== undefined);

export interface ConceptProblem {
  readonly id: string;
  readonly statement: readonly KartaBlock[];
}

export interface ConceptPage {
  readonly id: string;
  readonly title: string;
  readonly aliases: readonly string[];
  readonly kind: string;
  readonly evidence: string;
  readonly oneLine: string;
  readonly short: string;
  readonly deep: readonly KartaBlock[];
  readonly prerequisites: readonly (ConceptRef & { readonly mastered: boolean })[];
  readonly unlocks: readonly (ConceptRef & { readonly readyAfter: boolean })[];
  readonly problems: readonly { readonly difficulty: number; readonly problems: readonly ConceptProblem[] }[];
  readonly sources: readonly { readonly title: string; readonly spans: readonly Span[] }[];
}

/**
 * GET /api/concept/<id>: { explain }, where explain is karta's explain result ({ ok, value }), or
 * the explanation itself. Undefined when it holds no explanation. The problems' answers, hints
 * and solutions are not kept: the concept view never shows them.
 */
export function parseConcept(value: unknown): ConceptPage | undefined {
  const raw = isObj(value) ? value.explain : undefined;
  const e = isObj(raw) && raw.ok === true ? raw.value : raw;
  if (!isObj(e) || !isObj(e.concept) || typeof e.concept.id !== "string") return undefined;
  const c = e.concept;
  const depths = isObj(c.depths) ? c.depths : {};
  const conceptId = c.id as string;
  return {
    id: conceptId,
    title: str(c.title, conceptId) || conceptId,
    aliases: strs(c.aliases),
    kind: str(c.kind),
    evidence: str(c.evidence),
    oneLine: str(depths.one_line),
    short: str(depths.short),
    deep: blocks(depths.deep),
    prerequisites: list(e.prerequisites).flatMap((p) => {
      const ref = parseRef(p);
      return ref ? [{ ...ref, mastered: isObj(p) && p.mastered === true }] : [];
    }),
    unlocks: list(e.unlocks).flatMap((u) => {
      const ref = parseRef(u);
      return ref ? [{ ...ref, readyAfter: isObj(u) && u.readyAfter === true }] : [];
    }),
    problems: list(e.problems)
      .flatMap((g) => (isObj(g) && typeof g.difficulty === "number" ? [{ difficulty: g.difficulty, problems: list(g.problems) }] : []))
      .map((g) => ({
        difficulty: g.difficulty,
        problems: g.problems.flatMap((p) => (isObj(p) && typeof p.id === "string" ? [{ id: p.id, statement: blocks(p.statement) }] : [])),
      }))
      .filter((g) => g.problems.length > 0)
      .sort((a, b) => a.difficulty - b.difficulty),
    sources: list(e.sources).flatMap((s) => {
      if (!isObj(s)) return [];
      const id = str(s.sourceId);
      const title = isObj(s.source) ? str(s.source.title, id) : id;
      const spans = list(s.spans).map(parseSpan).filter((x): x is Span => x !== undefined);
      return title === "" ? [] : [{ title, spans }];
    }),
  };
}

/** A span in words: "chapter 2, section 2.1, pages 10–12". */
export function spanText(span: Span): string {
  const parts: string[] = [];
  if (span.chapter) parts.push("chapter " + span.chapter);
  if (span.section) parts.push("section " + span.section);
  if (span.pages) parts.push(span.pages.from === span.pages.to ? "page " + span.pages.from : "pages " + span.pages.from + "–" + span.pages.to);
  return parts.length === 0 ? "the whole source" : parts.join(", ");
}

/** "Difficulty 2 of 5". */
export const difficultyLabel = (d: number): string => "Difficulty " + d + " of 5" + (d <= 1 ? ", easy" : d >= 5 ? ", hard" : "");

/** Blocks as one line of plain text. */
export function blocksText(bs: readonly KartaBlock[]): string {
  const parts = bs.map((b) => {
    switch (b.kind) {
      case "text":
      case "quote":
        return b.text;
      case "list":
        return b.items.join("; ");
      case "steps":
        return b.steps.join("; ");
      case "table":
        return b.header.join(", ");
      case "math":
        return b.latex;
      case "scene":
        return b.caption ?? "";
    }
  });
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** The title of the page a problem is worked on: its statement as one line, cut to the title limit. */
export function problemTitle(problem: ConceptProblem, max = 200): string {
  const text = blocksText(problem.statement);
  const title = text === "" ? "Problem " + problem.id : text;
  return title.length > max ? title.slice(0, max - 1) + "…" : title;
}

export function newPageBody(title: string): string {
  return JSON.stringify({ title });
}

// ---- self-grade -------------------------------------------------------------------------------

export const GRADES = ["again", "hard", "good", "easy"] as const;
export type Grade = (typeof GRADES)[number];
export const GRADE_NAMES: Readonly<Record<Grade, string>> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };

export function masteryBody(concept: string, grade: Grade): string {
  return JSON.stringify({ concept, grade });
}

export interface MasteryReply {
  readonly mastered: readonly string[];
  readonly due: readonly { readonly id: string; readonly at: number }[];
}

const epoch = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" ? Date.parse(v) : NaN);

/** POST /api/mastery: { mastered, due: [{ id, at }] }; `at` in epoch ms or an ISO string. */
export function parseMastery(value: unknown): MasteryReply | undefined {
  if (!isObj(value)) return undefined;
  const due = list(value.due).flatMap((d) => (isObj(d) && typeof d.id === "string" && Number.isFinite(epoch(d.at)) ? [{ id: d.id, at: epoch(d.at) }] : []));
  return { mastered: strs(value.mastered), due };
}

const DAY = 24 * 60 * 60 * 1000;

/** What a person hears after a grade: the grade, whether it is mastered, and when it comes back. */
export function masteryMessage(options: { readonly concept: string; readonly grade: Grade; readonly reply: MasteryReply; readonly now: number }): string {
  const { concept, grade, reply, now } = options;
  const parts = ["Saved: " + GRADE_NAMES[grade].toLowerCase() + "."];
  if (reply.mastered.includes(concept)) parts.push("You have mastered this.");
  const due = reply.due.find((d) => d.id === concept);
  if (due) {
    const days = Math.round((due.at - now) / DAY);
    parts.push(days <= 0 ? "It comes back for review today." : days === 1 ? "It comes back for review tomorrow." : "It comes back for review in " + days + " days.");
  }
  return parts.join(" ");
}
