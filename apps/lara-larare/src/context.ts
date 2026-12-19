import { type Block, type Graph, neighbours, prerequisites, type Problem } from "karta";
import type { TurnRules } from "./hints.ts";
import type { Note } from "./memory.ts";

/** What he is looking at when he asks. */
export type Where =
  | { kind: "concept"; conceptId: string }
  | { kind: "section"; source: string; chapter?: string; section?: string }
  | { kind: "region"; label?: string; text?: string; conceptId?: string }
  | { kind: "problem"; problemId: string }
  /** A unit of the course: the server adds its title and the ids of its concepts and problems. */
  | { kind: "unit"; unitId: string; title: string; conceptIds: string[]; problemIds?: string[] }
  /** A marked part of a notebook page: its page, its section when there is one, and its text as converted. */
  | { kind: "note"; page: string; section?: string; text: string };

/**
 * The key of a place: where a question was asked, for keeping a conversation per place. "" for a question asked
 * about nothing in particular.
 */
export function placeKey(where: Where | undefined): string {
  if (where === undefined) return "";
  switch (where.kind) {
    case "concept": return "concept:" + where.conceptId;
    case "problem": return "problem:" + where.problemId;
    case "unit": return "unit:" + where.unitId;
    case "note": return "note:" + where.page + (where.section !== undefined ? "/" + where.section : "");
    case "section": return "section:" + where.source + "/" + (where.chapter ?? "") + "/" + (where.section ?? "");
    case "region": return "region:" + (where.label ?? "");
  }
}

/** His recent work, as he wrote it. */
export interface Work {
  text?: string;
  latex?: string;
}

/** Strength now per concept id, from 0 to 1: a number, or karta's standings as they are. */
export type Mastery = Readonly<Record<string, number | { readonly strength: number }>>;

/** One part of the context: a header and lines, kept whole or cut line by line. */
export interface ContextPart {
  key: string;
  /** Lower comes first and is kept first. Priority 0 is always kept whole. */
  priority: number;
  header: string;
  lines: string[];
  /** Keep the last lines when cutting, not the first (recent work). */
  keepEnd?: boolean;
}

/** About four characters a token, the usual rough rule for English text with these models. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface Fitted {
  text: string;
  /** The sum of the counts of the kept headers and lines: never above the budget unless priority-0 parts alone are. */
  tokens: number;
  /** Lines kept per part key. */
  kept: Record<string, number>;
  /** Keys of parts dropped whole. */
  dropped: string[];
}

/**
 * Fits parts into a token budget. Parts go in priority order; a part of priority 0 is kept
 * whole; any other part keeps its header and as many lines as still fit (from the end when
 * keepEnd), or is dropped when not even one line fits. Each header and line is counted on its own
 * with its newline, so the total is an upper bound on the count of the joined text.
 */
export function fitBudget(parts: readonly ContextPart[], maxTokens: number, count: (text: string) => number = estimateTokens): Fitted {
  const order = [...parts].filter((p) => p.lines.length > 0).sort((a, b) => a.priority - b.priority);
  let used = 0;
  const kept: Record<string, number> = {};
  const dropped: string[] = [];
  const out: string[] = [];
  for (const p of order) {
    const head = count(`${p.header}\n`);
    const cost = (l: string) => count(`${l}\n`);
    if (p.priority === 0) {
      used += head + p.lines.reduce((s, l) => s + cost(l), 0);
      out.push(p.header, ...p.lines);
      kept[p.key] = p.lines.length;
      continue;
    }
    const lines = p.keepEnd ? [...p.lines].reverse() : p.lines;
    const take: string[] = [];
    let partUsed = head;
    for (const l of lines) {
      if (used + partUsed + cost(l) > maxTokens) break;
      partUsed += cost(l);
      take.push(l);
    }
    if (take.length === 0) {
      dropped.push(p.key);
      continue;
    }
    used += partUsed;
    out.push(p.header, ...(p.keepEnd ? take.reverse() : take));
    kept[p.key] = take.length;
  }
  return { text: out.join("\n"), tokens: used, kept, dropped };
}

export interface ContextInput {
  where?: Where;
  work?: Work;
  mastery?: Mastery;
  notes?: readonly Note[];
  rules: TurnRules;
  /** Concept ids search found for the question, best first. */
  related?: readonly string[];
  /** A concept below this strength is marked weak. Default 0.6. */
  weakBelow?: number;
  /** Most tokens for the context. Default 1500. */
  budget?: number;
  count?: (text: string) => number;
  /**
   * What the tutor cannot see this time, in plain lines (a device with the Mac off: the course,
   * his books, his progress). Always kept whole, right after the turn's rules, so the tutor says
   * so plainly instead of guessing.
   */
  unavailable?: readonly string[];
}

export interface BuiltContext extends Fitted {
  /** The concepts the context is about. */
  focus: string[];
  problem?: Problem;
}

/** Blocks as one line of plain text, math in dollar signs. */
export function flatten(blocks: readonly Block[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case "text": case "quote": return b.text;
        case "math": return `$${b.latex}$`;
        case "list": return b.items.join("; ");
        case "steps": return b.steps.map((s, i) => `${i + 1}. ${s}`).join(" ");
        case "table": return [b.header, ...b.rows].map((r) => r.join(" | ")).join("; ");
        case "scene": return b.caption ?? "";
      }
    })
    .filter((s) => s !== "")
    .join(" ");
}

/**
 * The context of one question, from the graph and not a huge prompt: the turn's rules, what he
 * is looking at, the book's hints allowed so far, his recent work, what the focus needs (weakest
 * first), notes about him, book sections, related concepts and what comes next, cut to the
 * budget in that order of priority.
 */
export function buildContext(graph: Graph, input: ContextInput): BuiltContext {
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const sources = new Map(graph.sources.map((s) => [s.id, s]));
  const strength = (id: string): number | undefined => {
    const m = input.mastery?.[id];
    return m === undefined ? undefined : typeof m === "number" ? m : m.strength;
  };
  const weakBelow = input.weakBelow ?? 0.6;
  const where = input.where;
  const parts: ContextPart[] = [];
  const rules = input.rules;
  let problem: Problem | undefined;
  let focus: string[] = [];
  const looking: string[] = [];

  if (where?.kind === "problem") {
    problem = graph.problems.find((p) => p.id === where.problemId);
    if (problem !== undefined) {
      focus = [...problem.concepts];
      looking.push(`problem ${problem.id} (difficulty ${problem.difficulty} of 5): ${flatten(problem.statement)}`);
    } else looking.push(`problem ${where.problemId}, which the map does not hold`);
  } else if (where?.kind === "concept") {
    focus = concepts.has(where.conceptId) ? [where.conceptId] : [];
  } else if (where?.kind === "section") {
    const src = sources.get(where.source);
    looking.push(`book ${src?.title ?? where.source}${where.chapter ? `, chapter ${where.chapter}` : ""}${where.section ? `, section ${where.section}` : ""}`);
    focus = graph.concepts
      .filter((c) => c.spans.some((s) => s.source === where.source && (where.chapter === undefined || s.chapter === where.chapter) && (where.section === undefined || s.section === where.section)))
      .slice(0, 5)
      .map((c) => c.id);
  } else if (where?.kind === "unit") {
    looking.push(`unit "${where.title}" of the course, with ${where.conceptIds.length} concepts and ${(where.problemIds ?? []).length} problems`);
    focus = where.conceptIds.filter((id) => concepts.has(id)).slice(0, 4);
    const more = where.conceptIds.filter((id) => concepts.has(id)).slice(4);
    if (more.length > 0) looking.push(`its other concepts: ${more.map((id) => `${id} ${concepts.get(id)!.title}`).join("; ")}`);
  } else if (where?.kind === "note") {
    looking.push(`a marked part of his notebook page ${where.page}${where.section !== undefined ? `, section ${where.section}` : ""}`);
    if (where.text.trim() !== "") looking.push(`it holds: ${where.text.slice(0, 1200)}`);
  } else if (where?.kind === "region") {
    if (where.label) looking.push(`a region of his page: ${where.label}`);
    if (where.text) looking.push(`it holds: ${where.text}`);
    if (where.conceptId !== undefined && concepts.has(where.conceptId)) focus = [where.conceptId];
  }
  // Concepts found only by searching the words are not where he is looking: they go with the search's own part, so the
  // tutor never calls them linked to his page.
  const searched = focus.length === 0;
  if (searched) focus = (input.related ?? []).filter((id) => concepts.has(id)).slice(0, 2);
  if (!searched) {
    for (const id of focus) {
      const c = concepts.get(id)!;
      looking.push(`concept ${c.id}: ${c.title}. ${c.one_line}`, `  ${c.short}`);
    }
  }

  const ruleLines =
    rules.problemId === null
      ? ["A free question: explain fully; hints are not needed."]
      : [
          `He is working problem ${rules.problemId}.`,
          `Highest hint level allowed now: ${rules.maxHint} (1 nudge, 2 next step, 3 worked step).`,
          rules.answerAllowed ? "He asked plainly for the answer: you may give it in an answer block." : "Do not give the final answer.",
        ];
  parts.push({ key: "rules", priority: 0, header: "Turn rules:", lines: ruleLines });
  if (input.unavailable !== undefined && input.unavailable.length > 0) {
    parts.push({
      key: "unavailable", priority: 0, header: "Not available to you this time (say so plainly when the question needs it; never guess it):",
      lines: input.unavailable.map((l) => `- ${l}`),
    });
  }
  parts.push({ key: "where", priority: 1, header: "Where he is looking:", lines: looking });

  if (problem !== undefined) {
    const hints = problem.hints.slice(0, rules.answerAllowed ? problem.hints.length : rules.maxHint).map((h, i) => `hint ${i + 1}: ${flatten(h)}`);
    if (rules.answerAllowed && problem.solution.length > 0) hints.push(`solution: ${flatten(problem.solution)}`);
    parts.push({ key: "book-hints", priority: 2, header: "The book's hints so far:", lines: hints });
  }

  const work = [...(input.work?.text?.split("\n") ?? []), ...(input.work?.latex ? [`LaTeX: ${input.work.latex}`] : [])].filter((l) => l.trim() !== "");
  parts.push({ key: "work", priority: 3, header: "His recent work (latest last):", lines: work, keepEnd: true });

  const needs = new Set<string>();
  for (const id of focus) for (const p of prerequisites(graph, id)) if (!focus.includes(p)) needs.add(p);
  const need = [...needs]
    .map((id) => ({ id, s: strength(id) }))
    .sort((a, b) => (a.s ?? -1) - (b.s ?? -1));
  parts.push({
    key: "needs", priority: 4, header: "What this needs, with his strength now (weakest first):",
    lines: need.map(({ id, s }) => {
      const c = concepts.get(id);
      const mark = s === undefined ? "not studied" : `${Math.round(s * 100)}%${s < weakBelow ? " WEAK" : ""}`;
      return `- ${id} ${c?.title ?? ""}: ${mark}`;
    }),
  });

  const about = new Set([...focus, ...needs]);
  const notes = [...(input.notes ?? [])].sort((a, b) => b.at - a.at);
  const rank = (n: Note) => (n.kind === "preference" ? 0 : n.conceptId !== undefined && about.has(n.conceptId) ? 1 : 2);
  parts.push({
    key: "notes", priority: 5, header: "Notes about him:",
    lines: notes.sort((a, b) => rank(a) - rank(b)).map((n) => `- ${n.kind}${n.conceptId ? ` (${n.conceptId})` : ""}: ${n.text}`),
  });

  parts.push({
    key: "sections", priority: 6, header: "Book sections:",
    lines: focus.flatMap((id) =>
      concepts.get(id)!.spans.map((s) => {
        const pages = s.pages ? `, pages ${s.pages.from}-${s.pages.to}` : "";
        return `- ${id}: source ${s.source} (${sources.get(s.source)?.title ?? "unknown"})${s.chapter ? `, chapter ${s.chapter}` : ""}${s.section ? `, section ${s.section}` : ""}${pages}`;
      }),
    ),
  });

  parts.push({
    key: "related", priority: searched ? 1 : 7, header: "Concepts found by searching his words (not linked to his page or problem; use one only if it fits):",
    lines: (input.related ?? []).filter((id) => (searched || !focus.includes(id)) && concepts.has(id)).flatMap((id) => {
      const c = concepts.get(id)!;
      return [`- ${id}: ${c.title}. ${c.one_line}`, ...(searched && focus.includes(id) ? [`  ${c.short}`] : [])];
    }),
  });

  const next = new Set<string>();
  for (const id of focus) for (const n of neighbours(graph, id, { kinds: ["prereq", "next-step"], direction: "out" })) if (!focus.includes(n.id)) next.add(n.id);
  parts.push({ key: "next", priority: 8, header: "What it leads to:", lines: [...next].map((id) => `- ${id}: ${concepts.get(id)?.title ?? ""}`) });

  const fitted = fitBudget(parts, input.budget ?? 1500, input.count);
  return { ...fitted, focus, ...(problem !== undefined ? { problem } : {}) };
}
