/**
 * Explainers the tutor makes: the system prompt, the place's context, the check of a reply against
 * paj's format and the course, and the making with one repair round. Shared by the server
 * (lara-server explainers.ts, which keeps them) and the page inside Zephium with the Mac off, so
 * the two cannot drift. Pure: the model is passed in; no Node or Bun API.
 */
import { formatSpec, issueLines, validateExplainer, type ExplainerDoc } from "@hylla-io/paj/explainer";
import type { Graph } from "karta";
import type { JsonSchema, Message, Model, Response as ModelResponse } from "uttag/core";
import type { Where } from "./context.ts";
import { conceptsByWords } from "./search.ts";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const EXPLAINER_MAX_OUTPUT_TOKENS = 6000;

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

/**
 * The forms a name is matched by: lower case, punctuation and a leading "the", "a" or "an" left out, spaces made one,
 * and its singular and plural ("span" and "spans", "basis" and "bases" are the same concept; "matrices" is "matrix").
 */
export function nameForms(name: string): string[] {
  const base = name.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim().replace(/^(?:the|a|an) /, "");
  if (base === "") return [];
  const forms = new Set([base]);
  const words = base.split(" ");
  const last = words[words.length - 1] ?? "";
  const swap = (w: string): void => void forms.add([...words.slice(0, -1), w].join(" "));
  if (/ices$/.test(last)) swap(last.replace(/ices$/, "ix"));
  else if (/ix$/.test(last)) swap(last.replace(/ix$/, "ices"));
  else if (/ies$/.test(last)) swap(last.replace(/ies$/, "y"));
  else if (/[^aeiou]y$/.test(last)) swap(last.replace(/y$/, "ies"));
  else if (/ses$/.test(last)) swap(last.replace(/es$/, "is"));
  else if (/sis$/.test(last)) swap(last.replace(/is$/, "es"));
  else if (/(?:ch|sh|x|ss)es$/.test(last)) swap(last.replace(/es$/, ""));
  else if (/s$/.test(last) && !/(?:ss|is|us)$/.test(last)) swap(last.replace(/s$/, ""));
  else if (!/s$/.test(last)) swap(last + (/(?:ch|sh|x|ss)$/.test(last) ? "es" : "s"));
  return [...forms];
}

/**
 * A new idea named as a concept of the course (its title or an alias, in any case, singular or plural) is that
 * concept: linked, not listed as new. Only ideas no concept is stay new. Used when an explainer is made, and again
 * when a kept one is read, so the list follows the course as it grows.
 */
export function joinKnownIdeas(doc: ExplainerDoc, graph: Graph): ExplainerDoc {
  const byName = new Map<string, string>();
  for (const c of graph.concepts) for (const n of [c.title, ...(c.aliases ?? [])]) for (const f of nameForms(n)) if (!byName.has(f)) byName.set(f, c.id);
  const concepts = [...doc.concepts];
  const rest: { name: string; why?: string }[] = [];
  for (const n of doc.newIdeas ?? []) {
    const id = nameForms(n.name).map((f) => byName.get(f)).find((x) => x !== undefined);
    if (id !== undefined && concepts.length < 6) {
      if (!concepts.includes(id)) concepts.push(id);
    } else rest.push(n);
  }
  const { newIdeas: _old, ...base } = doc;
  return { ...base, concepts, ...(rest.length > 0 ? { newIdeas: rest } : {}) };
}

export type MakeOutcome = { readonly ok: true; readonly doc: ExplainerDoc; readonly model: string; readonly calls: number } | { readonly ok: false; readonly problems: readonly string[]; readonly calls: number };

/** Asks the model once, and once more naming every problem when the first reply fails the check. Model errors are thrown. */
export async function askForExplainer(
  model: Model,
  graph: Graph,
  where: Where | undefined,
  question: string | null,
  options: { readonly unavailable?: readonly string[]; readonly signal?: AbortSignal; readonly onDelta?: (text: string) => void } = {},
): Promise<MakeOutcome> {
  const context = explainerContext(graph, where, question).text;
  // What cannot be seen this time (the Mac off), said before the rest so nothing is guessed.
  const text = options.unavailable !== undefined && options.unavailable.length > 0 ? "Not available to you this time (never guess it):\n" + options.unavailable.map((l) => "- " + l).join("\n") + "\n" + context : context;
  const first: Message = { role: "user", parts: [{ type: "text", text }] };
  const send = (messages: Message[], tag: string) =>
    model.complete({
      system: explainerSystem(), messages, json: { schema: EXPLAINER_SCHEMA, name: "lara_explainer" }, maxOutputTokens: EXPLAINER_MAX_OUTPUT_TOKENS, tag,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      ...(options.onDelta !== undefined && tag === "explainer" ? { onDelta: options.onDelta } : {}),
    });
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
