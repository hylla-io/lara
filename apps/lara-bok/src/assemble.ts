import {
  allocateIds, baseId, checkGraph, type Concept, type Edge, foldEdges, type Graph, type Limits, normaliseTitle, type Problem,
  shortHash, type Source, type Span, sourceMayShare,
} from "karta";
import type { WindowAnswer } from "./answer.ts";
import { copiedRunFaults, words } from "./quote.ts";
import type { Justification, Window } from "./types.ts";

/** Who asserts the links lara-bok reads: an agent, since a model proposed them. */
export const EXTRACTOR = { by: "agent", id: "lara-bok" } as const;

export interface AssembleContext {
  source: Source;
  window: Window;
  maxQuotedWords: number;
  limits?: Limits;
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
 * Refused, with every fault: a title that names no concept, text copied past the limit from a
 * source that may not be shared, or anything karta's checker finds in the result.
 */
export function assemble(graph: Graph, answer: WindowAnswer, ctx: AssembleContext): Assembled {
  const { source, window } = ctx;
  const span = spanOf(source, window);
  const faults: string[] = [];
  if (!sourceMayShare(source)) faults.push(...copiedRunFaults(textFields(answer), window.text, ctx.maxQuotedWords));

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
    problems.push(problemOf(id, p, conceptIds, span));
  }

  if (faults.length > 0) return { ok: false, faults };
  const next: Graph = { ...graph, concepts, edges: foldEdges([...graph.edges, ...newEdges]), problems };
  const checked = checkGraph(next, ctx.limits ? { limits: ctx.limits } : {});
  if (checked.length > 0) return { ok: false, faults: checked.map((f) => f.message) };
  return { ok: true, graph: next, justifications };
}

function problemOf(id: string, p: WindowAnswer["problems"][number], concepts: string[], span: Span): Problem {
  return {
    id,
    statement: [{ kind: "text", text: p.statement }],
    concepts,
    difficulty: p.difficulty,
    answer: { kind: "free", value: p.answer ?? "", check: { method: "person" } },
    hints: [],
    solution: p.answer_where !== null && p.answer_where.trim() !== "" ? [{ kind: "text", text: `The book gives the answer: ${p.answer_where}.` }] : [],
    span,
  };
}

function textFields(answer: WindowAnswer): { name: string; text: string }[] {
  return [
    ...answer.concepts.flatMap((c) => [
      { name: `concept "${c.title}" one_line`, text: c.one_line },
      { name: `concept "${c.title}" short`, text: c.short },
    ]),
    ...answer.links.map((l) => ({ name: `link "${l.from}" ${l.kind} "${l.to}" sentence`, text: l.sentence })),
    ...answer.problems.flatMap((p, i) => [
      { name: `problem ${i + 1} statement`, text: p.statement },
      { name: `problem ${i + 1} answer`, text: p.answer ?? "" },
    ]),
  ];
}

function sameSpan(a: Span, b: Span): boolean {
  return a.source === b.source && a.chapter === b.chapter && a.section === b.section && a.pages?.from === b.pages?.from && a.pages?.to === b.pages?.to;
}
