/**
 * Reading a marked section of the canvas, sent as one PNG, into text, LaTeX or a graph. Built for
 * open models that follow a schema less reliably: a tolerant extractor, one repair round that
 * names the exact fault, LaTeX checked by parsing, and an optional second pass on tokens small
 * models tend to add. The model is always injected.
 */
import { parse } from "kvot";
import { extractJson, repairValue } from "./extract.ts";
import { addUsage, type Message, type Model, type ModelReply, type Usage } from "./model.ts";
import { findSuspects, readYesNo } from "./region-check.ts";
import {
  REGION_SCHEMA,
  REGION_SCHEMA_NAME,
  REGION_SYSTEM,
  regionPrompt,
  regionRepairPrompt,
  type RegionDelivery,
  type RegionHints,
  type RegionWant,
  symbolQuestion,
} from "./region-prompts.ts";

export type RegionKind = "text" | "latex" | "graph" | "image";

/** Something the reader is unsure of: what was read, and what else it could be. */
export interface RegionDoubt {
  readonly text: string;
  readonly alternatives?: readonly string[];
}

export interface GraphNode {
  readonly id: string;
  /** Words, with any mathematics as LaTeX between $ signs. */
  readonly label: string;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
}

export interface RegionGraph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

/** The reading of a region: the field its kind names is present ("image" has none, only a note). */
export interface RegionResult {
  readonly kind: RegionKind;
  readonly text?: string;
  /** One line as read, or several in an aligned environment, one row per written line. */
  readonly latex?: string;
  readonly graph?: RegionGraph;
  readonly doubts: readonly RegionDoubt[];
  readonly note?: string;
}

/** The optional second pass: asks, per suspect token, whether it is on the page. */
export interface RegionVerify {
  /** A cheap model for the yes-or-no question; the reading model when absent. */
  readonly model?: Model;
  /** The most questions asked; suspects beyond it are counted as skipped. */
  readonly maxChecks: number;
}

export interface ReadRegionOptions {
  /** The section as one PNG: raw bytes, or base64 text. */
  readonly png: Uint8Array | string;
  readonly want: RegionWant;
  /**
   * The endpoint's capability: true sends the JSON schema for native structured output; false
   * asks for JSON in a fenced block and reads it with the tolerant extractor.
   */
  readonly structuredOutput: boolean;
  readonly hints?: RegionHints;
  readonly verify?: RegionVerify;
  /** 2, the default, allows one repair round; 1 gives up on the first faulty reply. */
  readonly maxCalls?: 1 | 2;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
  readonly tag?: string;
}

export interface RegionChecks {
  readonly asked: number;
  readonly onPage: number;
  readonly notOnPage: number;
  readonly unclear: number;
  readonly skipped: number;
}

export interface RegionMeta {
  /** Reading calls: 1, or 2 after a repair round. Check calls are counted in checks. */
  readonly calls: number;
  /** All calls, the checks included. */
  readonly usage: Usage;
  readonly model: string;
  /** What the extractor and the checks repaired by rule. */
  readonly fixes: readonly string[];
  readonly checks: RegionChecks;
}

export interface RegionOutcome {
  readonly result: RegionResult;
  readonly meta: RegionMeta;
}

export type RegionErrorKind = "malformed" | "bad-input";

/** A reading that could not be made. It says what was wrong; it never carries the picture. */
export class RegionReadError extends Error {
  readonly kind: RegionErrorKind;
  readonly faults: readonly string[];
  readonly calls: number;
  constructor(options: { kind: RegionErrorKind; faults: readonly string[]; calls: number }) {
    super("blicka readRegion: " + options.kind + ": " + options.faults.slice(0, 3).join("; "));
    this.name = "RegionReadError";
    this.kind = options.kind;
    this.faults = options.faults;
    this.calls = options.calls;
  }
}

/** Limits that keep a result within the canvas contract. */
export const REGION_LIMITS = {
  text: 20_000,
  note: 2000,
  label: 200,
  nodes: 200,
  edges: 400,
  doubts: 20,
  alternatives: 5,
  doubtText: 500,
} as const;

const KINDS: readonly RegionKind[] = ["text", "latex", "graph", "image"];
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
const show = (v: unknown) => (v === undefined ? "nothing" : cut(JSON.stringify(v) ?? String(v), 60));

/** A reply that passed the schema check, before LaTeX is parsed. */
export interface CheckedRegion {
  readonly kind: RegionKind;
  readonly text?: string;
  readonly latex?: readonly string[];
  readonly graph?: { readonly nodes: readonly GraphNode[]; readonly edges: readonly GraphEdge[] };
  readonly doubts: readonly RegionDoubt[];
  readonly note?: string;
}

function optString(o: Obj, key: string, faults: string[]): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") faults.push('"' + key + '" must be a string or null; got ' + show(v));
  return typeof v === "string" ? v : undefined;
}

function checkDoubts(v: unknown, faults: string[], fixes: string[]): RegionDoubt[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    faults.push('"doubts" must be a list of { "read", "alternatives" }; got ' + show(v));
    return [];
  }
  const out: RegionDoubt[] = [];
  v.forEach((d, i) => {
    if (typeof d === "string") {
      fixes.push("a doubt given as a bare string read as its reading");
      out.push({ text: d });
      return;
    }
    if (!isObj(d) || typeof d.read !== "string") {
      faults.push('"doubts"[' + i + '] must be { "read": a string, "alternatives": a list of strings }; got ' + show(d));
      return;
    }
    let alts: unknown = d.alternatives ?? [];
    if (typeof alts === "string") alts = [alts];
    if (!Array.isArray(alts) || !alts.every((a) => typeof a === "string")) {
      faults.push('"doubts"[' + i + '].alternatives must be a list of strings; got ' + show(d.alternatives));
      return;
    }
    const read = d.read;
    const alternatives = [...new Set(alts as string[])].filter((a) => a !== read);
    out.push(alternatives.length > 0 ? { text: read, alternatives } : { text: read });
  });
  return out;
}

function checkLatex(v: unknown, faults: string[], fixes: string[]): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "string") {
    fixes.push('"latex" given as one string read as one line');
    return v.trim().length > 0 ? [v] : [];
  }
  if (!Array.isArray(v) || !v.every((l) => typeof l === "string")) {
    faults.push('"latex" must be a list of strings, one per written line; got ' + show(v));
    return undefined;
  }
  return (v as string[]).filter((l) => l.trim().length > 0);
}

function checkGraph(v: unknown, faults: string[], fixes: string[]): CheckedRegion["graph"] {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v) || !Array.isArray(v.nodes) || !Array.isArray(v.edges)) {
    faults.push('"graph" must be { "nodes": [...], "edges": [...] }; got ' + show(v));
    return undefined;
  }
  const nodes: GraphNode[] = [];
  v.nodes.forEach((n, i) => {
    if (!isObj(n)) return void faults.push('"graph".nodes[' + i + '] must be { "id", "label" }; got ' + show(n));
    let id = n.id;
    if (typeof id === "number" && Number.isFinite(id)) {
      fixes.push("a node id given as a number read as text");
      id = String(id);
    }
    if (typeof id !== "string" || id.length === 0) return void faults.push('"graph".nodes[' + i + '].id must be a non-empty string; got ' + show(n.id));
    if (typeof n.label !== "string") return void faults.push('"graph".nodes[' + i + '].label must be a string; got ' + show(n.label));
    nodes.push({ id, label: n.label });
  });
  const edges: GraphEdge[] = [];
  v.edges.forEach((e, i) => {
    if (!isObj(e)) return void faults.push('"graph".edges[' + i + '] must be { "from", "to", "label" }; got ' + show(e));
    const end = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? String(x) : x);
    const from = end(e.from);
    const to = end(e.to);
    if (typeof from !== "string" || typeof to !== "string") {
      return void faults.push('"graph".edges[' + i + '] must have "from" and "to" as node ids; got ' + show(e));
    }
    if (e.label !== undefined && e.label !== null && typeof e.label !== "string") {
      return void faults.push('"graph".edges[' + i + '].label must be a string or null; got ' + show(e.label));
    }
    edges.push(typeof e.label === "string" && e.label.length > 0 ? { from, to, label: e.label } : { from, to });
  });
  return { nodes, edges };
}

/**
 * Checks a parsed reply against the region schema, by hand, naming each fault exactly. Small
 * slips with one reading (a missing kind when one was asked, latex as one string) are fixed and
 * reported in fixes. Pure.
 */
export function checkRegionValue(value: unknown, want: RegionWant): { ok: true; checked: CheckedRegion; fixes: string[] } | { ok: false; faults: string[] } {
  if (!isObj(value)) return { ok: false, faults: ["the answer must be one JSON object with the keys kind, text, latex, graph, doubts, note; got " + show(value)] };
  const faults: string[] = [];
  const fixes: string[] = [];
  let kind = value.kind;
  if ((kind === undefined || kind === null) && want !== "auto") {
    fixes.push('a missing "kind" set to "' + want + '", as asked');
    kind = want;
  }
  if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) {
    faults.push('"kind" must be one of ' + (want === "auto" ? KINDS : [want]).map((k) => '"' + k + '"').join(", ") + "; got " + show(value.kind));
    return { ok: false, faults };
  }
  if (want !== "auto" && kind !== want) {
    faults.push('"kind" must be "' + want + '", as asked; got "' + kind + '"');
    return { ok: false, faults };
  }
  const k = kind as RegionKind;
  const text = optString(value, "text", faults);
  const latex = checkLatex(value.latex, faults, fixes);
  const graph = checkGraph(value.graph, faults, fixes);
  const doubts = checkDoubts(value.doubts, faults, fixes);
  const note = optString(value, "note", faults)?.trim();
  if (k === "text" && text === undefined) faults.push('kind "text" needs "text": the words as written');
  if (k === "latex" && (latex === undefined || (latex.length === 0 && !note))) {
    faults.push('kind "latex" needs "latex": a list with one LaTeX string per written line');
  }
  if (k === "graph" && graph === undefined) faults.push('kind "graph" needs "graph": { "nodes": [...], "edges": [...] }');
  if (k === "graph" && graph !== undefined && graph.nodes.length === 0 && !note) faults.push('"graph".nodes is empty: give one node per box or circle');
  if (k === "image" && !note) faults.push('kind "image" needs "note": one plain sentence saying what is drawn');
  if (faults.length > 0) return { ok: false, faults };
  const checked: CheckedRegion = {
    kind: k,
    ...(k === "text" && text !== undefined ? { text } : {}),
    ...(k === "latex" && latex !== undefined ? { latex } : {}),
    ...(k === "graph" && graph !== undefined ? { graph } : {}),
    doubts,
    ...(note ? { note } : {}),
  };
  return { ok: true, checked, fixes };
}

/** The LaTeX between $ signs in a text, each piece in order. */
function dollarPieces(text: string): string[] {
  return text.split(/(?<!\\)\$/).filter((_, i) => i % 2 === 1);
}

/** A doubt for each piece of LaTeX that does not parse; the piece stays in the reading. Pure. */
function parseDoubts(pieces: ReadonlyArray<{ where: string; latex: string }>): RegionDoubt[] {
  const out: RegionDoubt[] = [];
  for (const p of pieces) {
    const r = parse(p.latex);
    if (!r.ok) out.push({ text: cut(p.where + " does not parse as LaTeX (" + r.error.message + "): " + p.latex, REGION_LIMITS.doubtText) });
  }
  return out;
}

/** Joins written lines into one LaTeX string: one line as it is, several as rows of aligned. */
export function joinLatexLines(lines: readonly string[]): string {
  if (lines.length === 1) return lines[0]!;
  return "\\begin{aligned}\n" + lines.join(" \\\\\n") + "\n\\end{aligned}";
}

/** The result, before the second pass: LaTeX parsed, graph edges checked, limits applied. Pure. */
export function settleRegion(checked: CheckedRegion): RegionResult {
  const notes: string[] = checked.note ? [checked.note] : [];
  const problems: RegionDoubt[] = [];
  let text: string | undefined;
  let latex: string | undefined;
  let graph: RegionGraph | undefined;
  if (checked.text !== undefined) {
    text = checked.text;
    problems.push(...parseDoubts(dollarPieces(text).map((latex, i) => ({ where: "the math piece " + (i + 1) + " in the text", latex }))));
    if (text.length > REGION_LIMITS.text) {
      text = cut(text, REGION_LIMITS.text);
      notes.push("the text was cut to " + REGION_LIMITS.text + " characters");
    }
  }
  if (checked.latex !== undefined) {
    problems.push(...parseDoubts(checked.latex.map((l, i) => ({ where: "line " + (i + 1), latex: l }))));
    latex = checked.latex.length === 0 ? "" : joinLatexLines(checked.latex);
    if (latex.length > REGION_LIMITS.text) {
      latex = cut(latex, REGION_LIMITS.text);
      notes.push("the LaTeX was cut to " + REGION_LIMITS.text + " characters");
    }
  }
  if (checked.graph !== undefined) {
    const ids = new Set<string>();
    const nodes: GraphNode[] = [];
    const twice: string[] = [];
    for (const n of checked.graph.nodes) {
      const id = cut(n.id, 64);
      if (ids.has(id)) {
        twice.push(id);
        continue;
      }
      if (nodes.length >= REGION_LIMITS.nodes) continue;
      ids.add(id);
      nodes.push({ id, label: cut(n.label, REGION_LIMITS.label) });
    }
    if (twice.length > 0) notes.push("nodes given twice were kept once: " + twice.join(", "));
    const edges: GraphEdge[] = [];
    const unknown: string[] = [];
    for (const e of checked.graph.edges) {
      if (!ids.has(e.from) || !ids.has(e.to)) {
        unknown.push(e.from + " → " + e.to);
        continue;
      }
      if (edges.length >= REGION_LIMITS.edges) continue;
      edges.push(e.label !== undefined ? { ...e, label: cut(e.label, REGION_LIMITS.label) } : e);
    }
    if (unknown.length > 0) notes.push("edges to nodes not in the list were dropped: " + unknown.join(", "));
    if (checked.graph.nodes.length - twice.length > REGION_LIMITS.nodes || checked.graph.edges.length - unknown.length > REGION_LIMITS.edges) {
      notes.push("the graph was cut to " + REGION_LIMITS.nodes + " nodes and " + REGION_LIMITS.edges + " edges");
    }
    problems.push(
      ...parseDoubts(nodes.flatMap((n) => dollarPieces(n.label).map((latex) => ({ where: 'the label of node "' + n.id + '"', latex })))),
      ...parseDoubts(edges.flatMap((e) => dollarPieces(e.label ?? "").map((latex) => ({ where: "the label of edge " + e.from + " → " + e.to, latex })))),
    );
    graph = { nodes, edges };
  }
  const result: RegionResult = {
    kind: checked.kind,
    ...(text !== undefined ? { text } : {}),
    ...(latex !== undefined ? { latex } : {}),
    ...(graph !== undefined ? { graph } : {}),
    doubts: [...problems, ...checked.doubts.map(capDoubt)],
  };
  return withNotes(capDoubts(result), notes);
}

function capDoubt(d: RegionDoubt): RegionDoubt {
  const text = cut(d.text, REGION_LIMITS.doubtText);
  const alts = d.alternatives?.slice(0, REGION_LIMITS.alternatives).map((a) => cut(a, REGION_LIMITS.doubtText));
  return alts && alts.length > 0 ? { text, alternatives: alts } : { text };
}

function capDoubts(r: RegionResult): RegionResult {
  if (r.doubts.length <= REGION_LIMITS.doubts) return r;
  const over = r.doubts.length - REGION_LIMITS.doubts;
  return withNotes({ ...r, doubts: r.doubts.slice(0, REGION_LIMITS.doubts) }, [over + " more doubts were not kept"]);
}

function withNotes(r: RegionResult, more: readonly string[]): RegionResult {
  const all = [...(r.note ? [r.note] : []), ...more].filter((n) => n.length > 0);
  if (all.length === 0) return r;
  const { note: _old, ...rest } = r;
  return { ...rest, note: cut([...new Set(all)].join(". "), REGION_LIMITS.note) };
}

/** The lines of a result the as-written check looks at: LaTeX lines, and text lines with math. */
function readingLines(checked: CheckedRegion): string[] {
  if (checked.latex) return [...checked.latex];
  if (checked.text !== undefined) return checked.text.split("\n");
  return [];
}

/** Reads a reply into a checked value, or the faults that stop it. */
function understand(reply: ModelReply, want: RegionWant): { ok: true; checked: CheckedRegion; fixes: string[] } | { ok: false; faults: string[] } {
  let value: unknown;
  let fixes: string[];
  let doubts: readonly RegionDoubt[];
  if (reply.json !== undefined) {
    const r = repairValue(reply.json);
    value = r.value;
    fixes = r.fixes;
    doubts = r.doubts;
  } else {
    const r = extractJson(reply.text);
    if (!r.ok) return { ok: false, faults: [r.fault] };
    value = r.value;
    fixes = [...r.fixes];
    doubts = r.doubts;
  }
  const c = checkRegionValue(value, want);
  if (!c.ok) return c;
  // A repair the rules could not settle stays a doubt on the reading, ahead of the model's own.
  const checked = doubts.length > 0 ? { ...c.checked, doubts: [...doubts, ...c.checked.doubts] } : c.checked;
  return { ok: true, checked, fixes: [...fixes, ...c.fixes] };
}

/**
 * Reads a marked region of the canvas into text, LaTeX or a graph ("auto" lets the model choose,
 * "image" included). One call, a repair round on a faulty reply that names the fault, then
 * RegionReadError "malformed" with the faults: never a guessed reading. LaTeX that does not
 * parse is kept and marked as a doubt. With verify, suspect tokens are put to a second pass.
 */
export async function readRegion(model: Model, options: ReadRegionOptions): Promise<RegionOutcome> {
  const maxCalls = options.maxCalls ?? 2;
  if (maxCalls !== 1 && maxCalls !== 2) throw new RegionReadError({ kind: "bad-input", faults: ["maxCalls must be 1 or 2"], calls: 0 });
  if (options.png.length === 0) throw new RegionReadError({ kind: "bad-input", faults: ["the picture is empty"], calls: 0 });
  const maxChecks = options.verify?.maxChecks ?? 0;
  if (!Number.isSafeInteger(maxChecks) || maxChecks < 0) throw new RegionReadError({ kind: "bad-input", faults: ["verify.maxChecks must be a whole number, 0 or more"], calls: 0 });
  const delivery: RegionDelivery = options.structuredOutput ? "json-schema" : "fenced";
  const image = { type: "image", mediaType: "image/png", data: options.png } as const;
  const first: Message = { role: "user", parts: [image, { type: "text", text: regionPrompt(options.want, delivery, options.hints) }] };
  const common = {
    system: REGION_SYSTEM,
    temperature: options.temperature ?? 0,
    ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const ask = (messages: readonly Message[]) =>
    model.complete({
      ...common,
      messages,
      ...(delivery === "json-schema" ? { json: { schema: REGION_SCHEMA, name: REGION_SCHEMA_NAME } } : {}),
      ...(options.tag !== undefined ? { tag: options.tag } : {}),
    });

  let reply = await ask([first]);
  let usage = reply.usage;
  let calls = 1;
  let got = understand(reply, options.want);
  if (!got.ok) {
    if (maxCalls === 1) throw new RegionReadError({ kind: "malformed", faults: got.faults, calls });
    const own = reply.text.length > 0 ? reply.text : JSON.stringify(reply.json ?? null);
    reply = await ask([
      first,
      { role: "assistant", parts: [{ type: "text", text: own }] },
      { role: "user", parts: [{ type: "text", text: regionRepairPrompt(got.faults, delivery) }] },
    ]);
    usage = addUsage(usage, reply.usage);
    calls = 2;
    got = understand(reply, options.want);
    if (!got.ok) throw new RegionReadError({ kind: "malformed", faults: got.faults, calls });
  }

  let result = settleRegion(got.checked);
  const checks = { asked: 0, onPage: 0, notOnPage: 0, unclear: 0, skipped: 0 };
  const suspects = findSuspects(readingLines(got.checked));
  const flagged: RegionDoubt[] = [];
  const checker = options.verify?.model ?? model;
  for (const s of suspects) {
    if (checks.asked >= maxChecks) {
      checks.skipped++;
      continue;
    }
    checks.asked++;
    const answer = await checker.complete({
      ...common,
      maxOutputTokens: 16,
      messages: [{ role: "user", parts: [image, { type: "text", text: symbolQuestion(s.what, s.line) }] }],
      ...(options.tag !== undefined ? { tag: options.tag + ":check" } : {}),
    });
    usage = addUsage(usage, answer.usage);
    const said = readYesNo(answer.text);
    if (said === "yes") checks.onPage++;
    else if (said === "unclear") checks.unclear++;
    else {
      checks.notOnPage++;
      flagged.push(capDoubt({ text: '"' + s.token + '" in line ' + s.lineNumber + " may not be on the page: a second look said no", alternatives: [s.without] }));
    }
  }
  if (flagged.length > 0) result = capDoubts({ ...result, doubts: [...flagged, ...result.doubts] });
  return { result, meta: { calls, usage, model: reply.model, fixes: [...new Set(got.fixes)], checks } };
}
