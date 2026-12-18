import {
  allocateIds, baseId, checkGraph, type Concept, type Edge, foldEdges, type Graph, type Limits, normaliseTitle, type Problem,
  shortHash, type Source, type Span, sourceMayShare,
} from "karta";
import { MAX_TITLE_CHARS, type WindowAnswer } from "./answer.ts";
import { ANSWER_NOT_IN_BOOK, bookAnswer } from "./answer-check.ts";
import { longestCopiedRun, words } from "./quote.ts";
import type { SeenText } from "./seen.ts";
import type { Justification, Window } from "./types.ts";

/** Who asserts the links lara-bok reads: an agent, since a model proposed them. */
export const EXTRACTOR = { by: "agent", id: "lara-bok" } as const;

export interface AssembleContext {
  source: Source;
  window: Window;
  maxQuotedWords: number;
  limits?: Limits;
  /** Book text shown in earlier windows of the job; the current window is checked exactly. */
  seen?: SeenText;
  /**
   * The text a problem's answer must be found in to be stored: the reader's notes for this place.
   * The window's own text when not given. An answer not found there is not stored.
   */
  answerEvidence?: string;
}

export type Assembled = { ok: true; graph: Graph; justifications: Justification[] } | { ok: false; faults: string[] };

/** The karta span of a window. */
export function spanOf(source: Source, window: Window): Span {
  const s = window.span;
  return {
    source: source.id,
    ...(s.chapter !== undefined ? { chapter: s.chapter } : {}),
    ...(s.section !== undefined ? { section: s.section } : {}),
    ...(s.pages !== undefined ? { pages: { ...s.pages } } : {}),
  };
}

/**
 * Adds one window's answer to the graph. A concept whose normalised title (or an alias) is
 * already in the graph gets this window's span; a new one gets a stable id from karta.
 * Refused, with every fault: a title that names no concept or is too long, text copied past
 * the limit from a source that may not be shared (each field, and the fields of one item
 * together, against this window and every window shown before), or anything karta's checker
 * finds in the result.
 */
export function assemble(graph: Graph, answer: WindowAnswer, ctx: AssembleContext): Assembled {
  const { source, window } = ctx;
  const span = spanOf(source, window);
  const faults: string[] = [];
  for (const c of answer.concepts)
    if (c.title.length > MAX_TITLE_CHARS) faults.push(`concept "${clip(c.title)}" title has ${c.title.length} characters, at most ${MAX_TITLE_CHARS}`);
  if (!sourceMayShare(source)) faults.push(...copyFaults(textGroups(answer), window.text, ctx.maxQuotedWords, ctx.seen));

  const byKey = new Map<string, string>();
  for (const c of graph.concepts) for (const t of [c.title, ...(c.aliases ?? [])]) byKey.set(normaliseTitle(t), c.id);

  const concepts = graph.concepts.map((c) => c);
  const fresh = new Map<string, Concept>();
  for (const a of answer.concepts) {
    const key = normaliseTitle(a.title);
    const known = byKey.get(key);
    if (known !== undefined) {
      const at = concepts.findIndex((c) => c.id === known);
      const c = concepts[at]!;
      if (!c.spans.some((s) => sameSpan(s, span))) concepts[at] = { ...c, spans: [...c.spans, span] };
      continue;
    }
    if (fresh.has(key)) continue;
    fresh.set(key, { id: "", title: a.title, kind: a.kind, one_line: a.one_line, short: a.short, deep: [], spans: [span], evidence: "source" });
  }
  const ids = allocateIds([...fresh.values()].map((c) => ({ sourceId: source.id, title: c.title })));
  if (!ids.ok) return { ok: false, faults: [...faults, ...ids.faults.map((f) => f.message)] };
  [...fresh.entries()].forEach(([key, c], i) => {
    c.id = ids.value[i]!;
    byKey.set(key, c.id);
    concepts.push(c);
  });

  const resolve = (title: string, where: string): string | undefined => {
    const id = byKey.get(normaliseTitle(title));
    if (id === undefined) faults.push(`${where} names "${title}", which is not a concept of this window or of the list so far`);
    return id;
  };

  const newEdges: Edge[] = [];
  const justifications: Justification[] = [];
  for (const l of answer.links) {
    const where = `link "${l.from}" ${l.kind} "${l.to}"`;
    const from = resolve(l.from, where);
    const to = resolve(l.to, where);
    if (from === undefined || to === undefined) continue;
    newEdges.push({ from, to, kind: l.kind, assertedBy: [{ ...EXTRACTOR }] });
    justifications.push({ from, to, kind: l.kind, sentence: l.sentence, window: window.index });
  }

  const problems = [...graph.problems];
  for (const p of answer.problems) {
    const id = baseId({ sourceId: source.id, title: `problem ${shortHash(words(p.statement).join(" "))}` });
    const conceptIds = [...new Set(p.concepts.flatMap((t) => resolve(t, `problem "${p.statement.slice(0, 40)}"`) ?? []))];
    if (problems.some((q) => q.id === id)) continue;
    problems.push(problemOf(id, p, conceptIds, span, ctx.answerEvidence ?? window.text));
  }

  if (faults.length > 0) return { ok: false, faults };
  const next: Graph = { ...graph, concepts, edges: foldEdges([...graph.edges, ...newEdges]), problems };
  const checked = checkGraph(next, ctx.limits ? { limits: ctx.limits } : {});
  if (checked.length > 0) return { ok: false, faults: checked.map((f) => f.message) };
  return { ok: true, graph: next, justifications };
}

/**
 * The karta problem. Its answer is stored only when the book gives it: the model names where
 * (answer_where) and the answer is found in the evidence. Otherwise the answer is empty and the
 * solution says ANSWER_NOT_IN_BOOK, so no answer the book never gave enters the graph.
 */
function problemOf(id: string, p: WindowAnswer["problems"][number], concepts: string[], span: Span, evidence: string): Problem {
  const kept = bookAnswer(p.answer, p.answer_where, evidence);
  return {
    id,
    statement: [{ kind: "text", text: p.statement }],
    concepts,
    difficulty: p.difficulty,
    answer: { kind: "free", value: kept ?? "", check: { method: "person" } },
    hints: [],
    solution: kept !== null ? [{ kind: "text", text: `The book gives the answer: ${p.answer_where!.trim()}.` }] : [{ kind: "text", text: ANSWER_NOT_IN_BOOK }],
    span,
  };
}

export interface Field {
  name: string;
  text: string;
}

/** The written fields of each item; the fields of one item are also checked joined, so a run cut across them is found. */
function textGroups(answer: WindowAnswer): { name: string; fields: Field[] }[] {
  return [
    ...answer.concepts.map((c) => ({
      name: `concept "${clip(c.title)}" title, one_line and short together`,
      fields: [
        { name: `concept "${clip(c.title)}" title`, text: c.title },
        { name: `concept "${clip(c.title)}" one_line`, text: c.one_line },
        { name: `concept "${clip(c.title)}" short`, text: c.short },
      ],
    })),
    ...answer.links.map((l) => ({ name: "", fields: [{ name: `link "${clip(l.from)}" ${l.kind} "${clip(l.to)}" sentence`, text: l.sentence }] })),
    ...answer.problems.map((p, i) => ({
      name: `problem ${i + 1} statement, answer and answer_where together`,
      fields: [
        { name: `problem ${i + 1} statement`, text: p.statement },
        { name: `problem ${i + 1} answer`, text: p.answer ?? "" },
        { name: `problem ${i + 1} answer_where`, text: p.answer_where ?? "" },
      ],
    })),
  ];
}

/** The copied-run faults of each group of fields: each field alone, and the fields of a group joined when none is at fault alone. */
export function copyFaults(groups: readonly { name: string; fields: Field[] }[], windowText: string, max: number, seen: SeenText | undefined): string[] {
  const fix = `this source may not be shared, so write at most ${max} words in a row from it and paraphrase the rest`;
  const one = (f: Field): string | undefined => {
    const run = longestCopiedRun(f.text, windowText);
    if (run > max) return `${f.name} copies ${run} words in a row from the book; ${fix}`;
    if (seen?.copies(f.text) === true) return `${f.name} copies more than ${max} words in a row from an earlier part of the book; ${fix}`;
    return undefined;
  };
  const out: string[] = [];
  for (const g of groups) {
    const each = g.fields.flatMap((f) => one(f) ?? []);
    out.push(...each);
    if (each.length === 0 && g.fields.length > 1) {
      const joined = one({ name: g.name, text: g.fields.map((f) => f.text).join(" ") });
      if (joined !== undefined) out.push(joined);
    }
  }
  return out;
}

/** A model-written name, cut short for a fault line. */
export function clip(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}...` : text;
}

function sameSpan(a: Span, b: Span): boolean {
  return a.source === b.source && a.chapter === b.chapter && a.section === b.section && a.pages?.from === b.pages?.from && a.pages?.to === b.pages?.to;
}
