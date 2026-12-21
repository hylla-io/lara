import { findCycles } from "./cycles.ts";
import { licenceAllowsRedistribution, sourceMayShare } from "./licence.ts";
import { DEFAULT_LIMITS, type Limits, wordCount } from "./limits.ts";
import { type Block, type Edge, type EdgeKind, type Fault, type Graph, isFigureFile, type Span } from "./types.ts";

export interface CheckOptions {
  limits?: Limits;
}

/** Thrown by assertGraph. `faults` holds every fault; the message lists them. */
export class GraphFaults extends Error {
  readonly faults: Fault[];
  constructor(faults: Fault[]) {
    super(`the graph has ${faults.length} fault(s):\n${faults.map((f) => `- ${f.message}`).join("\n")}`);
    this.name = "GraphFaults";
    this.faults = faults;
  }
}

/** Refuses a broken graph: throws GraphFaults when checkGraph finds any fault. */
export function assertGraph(graph: Graph, options: CheckOptions = {}): void {
  const faults = checkGraph(graph, options);
  if (faults.length > 0) throw new GraphFaults(faults);
}

/** Checks a graph whose shape is already valid. Returns every fault, in a stable order. */
export function checkGraph(graph: Graph, options: CheckOptions = {}): Fault[] {
  const limits = options.limits ?? DEFAULT_LIMITS;
  const faults: Fault[] = [];
  const add = (code: string, id: string, message: string): void => {
    faults.push({ code, id, message });
  };

  // One id space for every item, so a reference can never be read two ways.
  const kindOf = new Map<string, string>();
  const register = (id: string, kind: string): void => {
    if (id.trim() === "" || /\s/u.test(id)) add("bad-id", id, `${kind} id "${id}" is empty or holds whitespace`);
    const seen = kindOf.get(id);
    if (seen !== undefined) add("duplicate-id", id, `id "${id}" is used twice (${seen} and ${kind})`);
    else kindOf.set(id, kind);
  };
  for (const s of graph.sources) register(s.id, "source");
  for (const c of graph.concepts) register(c.id, "concept");
  for (const p of graph.problems) register(p.id, "problem");
  for (const l of graph.lessons) register(l.id, "lesson");
  for (const t of graph.tours) register(t.id, "tour");
  for (const s of graph.scenes) register(s.id, "scene");

  const expect = (ref: string, kind: string, owner: string, where: string): void => {
    const found = kindOf.get(ref);
    if (found === undefined) add("dangling-id", owner, `${owner}: ${where} names "${ref}", which does not exist`);
    else if (found !== kind) add("wrong-kind", owner, `${owner}: ${where} names "${ref}", a ${found}, where a ${kind} is needed`);
  };
  const checkSpan = (span: Span, owner: string): void => {
    expect(span.source, "source", owner, "a span");
    if (span.pages) {
      const { from, to } = span.pages;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from)
        add("bad-pages", owner, `${owner}: page range ${from}-${to} is not a valid range`);
    }
  };
  const checkBlocks = (blocks: readonly Block[], owner: string): void => {
    for (const b of blocks) {
      if (b.kind === "scene") expect(b.scene, "scene", owner, "a scene block");
      if (b.kind === "figure" && !isFigureFile(b.file)) add("bad-figure", owner, `${owner}: a figure's file "${b.file.slice(0, 80)}" is not a picture's name`);
      if (b.kind === "quote" && b.span) checkSpan(b.span, owner);
      if (b.kind === "table") {
        // A table the book printed with no header row has none (header []): its rows agree with each other instead.
        const width = b.header.length > 0 ? b.header.length : (b.rows[0]?.length ?? 0);
        for (const row of b.rows)
          if (row.length !== width)
            add("bad-table", owner, b.header.length > 0 ? `${owner}: a table row has ${row.length} cells, the header has ${b.header.length}` : `${owner}: a table row has ${row.length} cells, the first row has ${width}`);
      }
    }
  };
  const sourceById = new Map(graph.sources.map((s) => [s.id, s]));
  const checkShare = (owner: string, marked: boolean | undefined, spans: readonly Span[]): void => {
    if (marked !== true) return;
    for (const span of spans) {
      const src = sourceById.get(span.source);
      if (src && !sourceMayShare(src))
        add("not-redistributable", owner, `${owner}: text is marked redistributable, but source "${src.id}" (${src.licence}) forbids it`);
    }
  };
  const checkTitle = (owner: string, title: string): void => {
    if (title.trim() === "") add("empty-title", owner, `${owner}: the title is empty`);
    else if (wordCount(title) > limits.titleWords)
      add("too-long", owner, `${owner}: the title has ${wordCount(title)} words, at most ${limits.titleWords}`);
  };
  const checkOneLine = (owner: string, text: string): void => {
    if (text.trim() === "") add("empty-one-line", owner, `${owner}: one_line is empty`);
    else if (text.length > limits.oneLineChars)
      add("too-long", owner, `${owner}: one_line has ${text.length} characters, at most ${limits.oneLineChars}`);
  };

  for (const s of graph.sources) {
    if (s.redistributable && !licenceAllowsRedistribution(s.licence))
      add("licence-conflict", s.id, `${s.id}: the source is marked redistributable, but its licence "${s.licence}" forbids it`);
  }

  for (const c of graph.concepts) {
    checkTitle(c.id, c.title);
    checkOneLine(c.id, c.one_line);
    if (wordCount(c.short) > limits.shortWords)
      add("too-long", c.id, `${c.id}: short has ${wordCount(c.short)} words, at most ${limits.shortWords}`);
    if (c.evidence === "source" && c.spans.length === 0)
      add("evidence-without-span", c.id, `${c.id}: evidence is "source" but the concept has no span`);
    for (const span of c.spans) checkSpan(span, c.id);
    checkBlocks(c.deep, c.id);
    checkShare(c.id, c.redistributable, [...c.spans, ...quoteSpans(c.deep)]);
    for (const m of c.mergedFrom ?? []) {
      if (!graph.merges.some((r) => r.canonical === c.id && r.members.some((x) => x.id === m)))
        add("dangling-merge", c.id, `${c.id}: mergedFrom names "${m}", but no merge record holds it`);
    }
  }

  const edgeKeys = new Set<string>();
  for (const e of graph.edges) {
    const name = `edge ${e.from} -${e.kind}-> ${e.to}`;
    expect(e.from, "concept", name, "from");
    expect(e.to, "concept", name, "to");
    if (e.from === e.to) add("self-edge", name, `${name}: an edge from a concept to itself`);
    const key = JSON.stringify([e.from, e.kind, e.to]);
    if (edgeKeys.has(key)) add("duplicate-edge", name, `${name}: the same edge is given twice`);
    edgeKeys.add(key);
    if (e.label !== undefined && wordCount(e.label) > limits.labelWords)
      add("too-long", name, `${name}: the label has ${wordCount(e.label)} words, at most ${limits.labelWords}`);
    if (e.weight !== undefined && !(Number.isFinite(e.weight) && e.weight > 0 && e.weight <= 1))
      add("bad-weight", name, `${name}: weight ${e.weight} is not in (0, 1]`);
    if (e.assertedBy.length === 0) add("no-asserter", name, `${name}: nobody asserts this edge`);
    for (const a of e.assertedBy) if (a.by === "source") expect(a.id, "source", name, "assertedBy");
  }

  for (const kind of ["prereq", "encompasses"] as const satisfies readonly EdgeKind[]) {
    for (const cycle of findCycles(adjacency(graph.edges, kind))) {
      if (cycle.length <= 2) continue; // a self-edge, already reported
      add(`${kind}-cycle`, cycle[0]!, `${kind} edges form a cycle: ${cycle.join(" -> ")}`);
    }
  }

  for (const p of graph.problems) {
    // A problem of a problem set (it points to its text in a local file) may wait untied: it is in its set's unit, not on a concept.
    if (p.concepts.length === 0 && p.local === undefined) add("problem-without-concept", p.id, `${p.id}: the problem exercises no concept`);
    for (const c of p.concepts) expect(c, "concept", p.id, "concepts");
    if (!Number.isInteger(p.difficulty) || p.difficulty < 1 || p.difficulty > 5)
      add("bad-difficulty", p.id, `${p.id}: difficulty ${p.difficulty} is not an integer from 1 to 5`);
    if (p.statement.length === 0) add("empty-statement", p.id, `${p.id}: the statement is empty`);
    if (p.span) checkSpan(p.span, p.id);
    for (const blocks of [p.statement, p.solution, ...p.hints]) checkBlocks(blocks, p.id);
    const a = p.answer;
    if (a.kind === "choice") {
      const ids = new Set(a.options.map((o) => o.id));
      for (const v of a.value) if (!ids.has(v)) add("bad-answer", p.id, `${p.id}: the answer names option "${v}", which is not offered`);
      if (a.value.length === 0) add("bad-answer", p.id, `${p.id}: a choice answer names no correct option`);
    }
    if (a.kind === "number" && !Number.isFinite(a.value)) add("bad-answer", p.id, `${p.id}: the number answer is not finite`);
    const allBlocks = [p.statement, p.solution, ...p.hints].flat();
    checkShare(p.id, p.redistributable, [...(p.span ? [p.span] : []), ...quoteSpans(allBlocks)]);
  }

  for (const l of graph.lessons) {
    checkTitle(l.id, l.title);
    checkOneLine(l.id, l.one_line);
    if (l.steps.length === 0) add("empty-steps", l.id, `${l.id}: the lesson has no steps`);
    l.steps.forEach((step, i) => {
      const where = `step ${i + 1}`;
      if (step.kind === "concept") expect(step.concept, "concept", l.id, where);
      else if (step.kind === "problem") expect(step.problem, "problem", l.id, where);
      else if (step.kind === "scene") expect(step.scene, "scene", l.id, where);
      else checkBlocks(step.blocks, l.id);
    });
  }

  for (const t of graph.tours) {
    checkTitle(t.id, t.title);
    checkOneLine(t.id, t.one_line);
    if (t.steps.length === 0) add("empty-steps", t.id, `${t.id}: the tour has no steps`);
    t.steps.forEach((s, i) => expect(s, "concept", t.id, `step ${i + 1}`));
  }

  for (const s of graph.scenes) checkTitle(s.id, s.title);

  // Joins nest: a canonical concept may be joined again, as canonical (a later record with the
  // same canonical id; unmerge undoes the latest first) or as a member of a later join. So a
  // record's canonical is either a concept now or a member of a later record.
  graph.merges.forEach((r, i) => {
    const heldLater = graph.merges.slice(i + 1).some((later) => later.members.some((m) => m.id === r.canonical));
    if (!heldLater) expect(r.canonical, "concept", `merge ${r.canonical}`, "canonical");
  });

  return faults;
}

function quoteSpans(blocks: readonly Block[]): Span[] {
  const out: Span[] = [];
  for (const b of blocks) if (b.kind === "quote" && b.span) out.push(b.span);
  return out;
}

/** Adjacency lists of one edge kind; every endpoint appears as a key. */
export function adjacency(edges: readonly Edge[], kind: EdgeKind): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind !== kind) continue;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from)!.push(e.to);
  }
  return adj;
}
