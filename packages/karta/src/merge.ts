import { checkGraph } from "./check.ts";
import type { Asserter, Concept, Edge, Fault, Graph, Lesson, MergeRecord, Problem, Result, Tour } from "./types.ts";

export interface SameAsPair {
  a: string;
  b: string;
  assertedBy: Asserter;
}

/*
 * Every operation here (union, joinSameAs, merge, unmerge) returns either a graph that passes
 * checkGraph or a refusal whose faults say what the result would have broken, for example
 * "joining lin/vector ~ lin/basis would make a prereq cycle: lin/span -> lin/vector -> lin/span".
 *
 * Edge fold rule. Edges with the same from, kind and to are one edge. When two meet, in a
 * union or because a join renamed their ends, they fold into one edge, placed where the first
 * of them was, that keeps:
 * - assertedBy: every asserter of every folded edge, each once, in order of first appearance;
 * - weight: the smallest weight any of them states (an edge with no weight states none; with
 *   none stated, the folded edge has none). The smallest is the cautious choice: on an
 *   encompasses edge it passes the least credit any asserter claimed;
 * - label: the first label stated, in graph order.
 */

/**
 * Puts two graphs into one. An id found in both is kept once when both items are equal;
 * when they differ it is a fault. Sources and scenes are shared this way too; edges fold by
 * the edge fold rule.
 */
export function union(a: Graph, b: Graph): Result<Graph> {
  const faults: Fault[] = [];
  const joinById = <T extends { id: string }>(xs: readonly T[], ys: readonly T[], kind: string): T[] => {
    const byId = new Map<string, T>();
    for (const x of [...xs, ...ys]) {
      const seen = byId.get(x.id);
      if (seen === undefined) byId.set(x.id, x);
      else if (!sameValue(seen, x))
        faults.push({ code: "union-conflict", id: x.id, message: `${x.id}: both graphs hold a ${kind} with this id, and they differ` });
    }
    return [...byId.values()];
  };
  const edges = foldEdges([...a.edges, ...b.edges]);
  // Joins nest and a canonical may be joined again, so records are not keyed by canonical:
  // equal records are kept once, in order (a's, then b's); the check judges the rest.
  const merges = uniqueBy([...a.merges, ...b.merges], stableJson);
  const graph: Graph = {
    format: a.format, version: a.version,
    sources: joinById(a.sources, b.sources, "source"),
    concepts: joinById(a.concepts, b.concepts, "concept"),
    edges,
    problems: joinById(a.problems, b.problems, "problem"),
    lessons: joinById(a.lessons, b.lessons, "lesson"),
    tours: joinById(a.tours, b.tours, "tour"),
    scenes: joinById(a.scenes, b.scenes, "scene"),
    merges,
  };
  return faults.length > 0 ? { ok: false, faults } : checked(graph, "putting these two graphs together");
}

/** union, then joinSameAs. The usual way to put a second book into a study graph. */
export function merge(options: { a: Graph; b: Graph; sameAs: readonly SameAsPair[] }): Result<Graph> {
  const joined = union(options.a, options.b);
  return joined.ok ? joinSameAs(joined.value, options.sameAs) : joined;
}

/**
 * Joins concepts asserted to be the same into one canonical concept per group (pairs chain:
 * a~b and b~c make one group). The canonical concept takes the id, kind and text of the
 * group's first member in graph order, every other title and alias as an alias, and every
 * span. A merge record keeps the originals, the pairs and who asserted them, so unmerge can
 * undo the join.
 */
export function joinSameAs(graph: Graph, pairs: readonly SameAsPair[]): Result<Graph> {
  const position = new Map(graph.concepts.map((c, i) => [c.id, i]));
  const faults: Fault[] = [];
  for (const p of pairs) {
    for (const id of [p.a, p.b])
      if (!position.has(id)) faults.push({ code: "dangling-id", id, message: `same-as pair ${p.a} ~ ${p.b}: "${id}" is not a concept` });
    if (p.a === p.b) faults.push({ code: "self-pair", id: p.a, message: `same-as pair ${p.a} ~ ${p.b}: a concept joined to itself` });
  }
  if (faults.length > 0) return { ok: false, faults };

  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r)) r = parent.get(r)!;
    return r;
  };
  for (const p of pairs) {
    const [ra, rb] = [find(p.a), find(p.b)].sort((x, y) => position.get(x)! - position.get(y)!) as [string, string];
    if (ra !== rb) parent.set(rb, ra);
  }
  const groups = new Map<string, Concept[]>();
  for (const c of graph.concepts) {
    if (!pairs.some((p) => p.a === c.id || p.b === c.id)) continue;
    const root = find(c.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(c);
  }

  let g = graph;
  for (const [root, members] of groups) {
    const ids = new Set(members.map((m) => m.id));
    g = joinGroup(g, root, members, pairs.filter((p) => ids.has(p.a)));
  }
  return checked(g, `joining ${pairs.map((p) => `${p.a} ~ ${p.b}`).join(", ")}`);
}

/**
 * The graph when it passes checkGraph; otherwise a refusal whose every fault says what doing
 * `what` would break.
 */
function checked(graph: Graph, what: string): Result<Graph> {
  const faults = checkGraph(graph);
  if (faults.length === 0) return { ok: true, value: graph };
  return {
    ok: false,
    faults: faults.map((f): Fault => {
      const cycle = /^(prereq|encompasses) edges form a cycle: (.*)$/u.exec(f.message);
      return {
        code: f.code, id: f.id,
        message: cycle ? `${what} would make a ${cycle[1]} cycle: ${cycle[2]}` : `${what} would leave this fault: ${f.message}`,
      };
    }),
  };
}

/** The canonical concept a join makes of its members (the first member is the canonical). */
function joinedConcept(members: readonly Concept[]): Concept {
  const first = members[0]!;
  const aliases = unique(members.flatMap((m) => [m.title, ...(m.aliases ?? [])])).filter((t) => t !== first.title);
  const joined: Concept = {
    ...first,
    aliases,
    spans: uniqueBy(members.flatMap((m) => m.spans), stableJson),
    mergedFrom: members.map((m) => m.id),
  };
  if (!members.every((m) => m.redistributable === true)) delete joined.redistributable;
  return joined;
}

function joinGroup(graph: Graph, canonical: string, members: Concept[], pairs: SameAsPair[]): Graph {
  const memberIds = new Set(members.map((m) => m.id));
  const joined = joinedConcept(members);

  const rename = (id: string): string => (memberIds.has(id) ? canonical : id);
  const touched = graph.edges.filter((e) => memberIds.has(e.from) || memberIds.has(e.to));
  const position = new Map(graph.concepts.map((c, i) => [c.id, i]));
  const placedAfter = members.map((m) => {
    const i = position.get(m.id)!;
    return i === 0 ? null : graph.concepts[i - 1]!.id;
  });
  const record: MergeRecord = {
    canonical, members, placedAfter, pairs: pairs.map((p) => ({ ...p })), edges: touched,
    problems: graph.problems.filter((p) => p.concepts.some((c) => memberIds.has(c) && c !== canonical)),
    lessons: graph.lessons.filter((l) => l.steps.some((s) => s.kind === "concept" && memberIds.has(s.concept) && s.concept !== canonical)),
    tours: graph.tours.filter((t) => t.steps.some((s) => memberIds.has(s) && s !== canonical)),
  };
  const changedProblems = new Set(record.problems.map((p) => p.id));
  const changedLessons = new Set(record.lessons.map((l) => l.id));
  const changedTours = new Set(record.tours.map((t) => t.id));
  return {
    ...graph,
    concepts: graph.concepts.flatMap((c) => (c.id === canonical ? [joined] : memberIds.has(c.id) ? [] : [c])),
    edges: rewriteEdges(graph.edges, rename),
    problems: graph.problems.map((p) => (changedProblems.has(p.id) ? { ...p, concepts: unique(p.concepts.map(rename)) } : p)),
    lessons: graph.lessons.map((l) =>
      changedLessons.has(l.id) ? { ...l, steps: l.steps.map((s) => (s.kind === "concept" ? { ...s, concept: rename(s.concept) } : s)) } : l,
    ),
    tours: graph.tours.map((t) => (changedTours.has(t.id) ? { ...t, steps: t.steps.map(rename) } : t)),
    merges: [...graph.merges, record],
  };
}

/** Rewrites endpoints, drops edges that became self-edges, and folds duplicates by the edge fold rule. */
function rewriteEdges(edges: readonly Edge[], rename: (id: string) => string): Edge[] {
  return foldEdges(edges.map((e) => ({ ...e, from: rename(e.from), to: rename(e.to) })).filter((e) => e.from !== e.to));
}

function edgeKey(e: Edge): string {
  return JSON.stringify([e.from, e.kind, e.to]);
}

/** Folds edges with the same from, kind and to into one, by the edge fold rule. */
export function foldEdges(edges: readonly Edge[]): Edge[] {
  const groups = new Map<string, Edge[]>();
  for (const e of edges) {
    const k = edgeKey(e);
    const g = groups.get(k);
    if (g) g.push(e);
    else groups.set(k, [e]);
  }
  return [...groups.values()].map((group) => {
    const first = group[0]!;
    const assertedBy = uniqueBy(group.flatMap((e) => e.assertedBy), stableJson);
    if (group.length === 1 && assertedBy.length === first.assertedBy.length) return first;
    const out: Edge = { ...first, assertedBy };
    const label = group.find((e) => e.label !== undefined)?.label;
    const weights = group.flatMap((e) => (e.weight === undefined ? [] : [e.weight]));
    if (label === undefined) delete out.label;
    else out.label = label;
    if (weights.length === 0) delete out.weight;
    else out.weight = Math.min(...weights);
    return out;
  });
}

/**
 * Undoes the join whose canonical concept is `canonical`. The join is re-derived from its
 * record (the originals as they were), compared with the graph now, and every difference is
 * an edit made after the join, which is carried back to an original by these rules:
 * - The canonical concept: a changed field (title, text, kind, evidence, ...) goes to the
 *   first member, which keeps the canonical id. An alias or span added after the join goes to
 *   the first member; one removed after the join is removed from every member that held it.
 * - An edge the join made: if it was deleted after the join, its originals do not come back.
 *   A changed label or weight goes to every original folded into it. An asserter added after
 *   the join goes to the first of those originals; one removed is removed from each, and an
 *   original left with no asserter does not come back.
 * - Edges added to the canonical concept after the join stay on it, so on the first member.
 * - A problem, lesson or tour the join rewrote keeps every edit made after the join. When its
 *   concept references are still exactly what the join made, they return to the originals;
 *   when they were edited, they stay as edited, so a reference to a folded member stays on
 *   the first member. One deleted after the join stays deleted.
 * Limits: an edit is carried to the first member whenever the record cannot say which member
 * it is about; and other members come back as they were at the join.
 * When this concept was joined as canonical more than once, the latest join is undone.
 * Refused while a later join holds this concept, when the canonical concept is gone, or when
 * the result would not pass checkGraph.
 */
export function unmerge(graph: Graph, canonical: string): Result<Graph> {
  let at = -1;
  graph.merges.forEach((m, i) => {
    if (m.canonical === canonical) at = i;
  });
  if (at < 0) return { ok: false, faults: [{ code: "no-merge", id: canonical, message: `${canonical}: no merge record has this canonical id` }] };
  const record = graph.merges[at]!;
  const later = graph.merges.slice(at + 1).find((m) => mentions(m, canonical));
  if (later)
    return {
      ok: false,
      faults: [{ code: "merge-held", id: canonical, message: `${canonical}: the later join "${later.canonical}" holds this concept; undo that join first` }],
    };
  const current = graph.concepts.find((c) => c.id === canonical);
  if (!current)
    return { ok: false, faults: [{ code: "merge-gone", id: canonical, message: `${canonical}: the joined concept is no longer in the graph` }] };

  const memberIds = new Set(record.members.map((m) => m.id));
  const rename = (id: string): string => (memberIds.has(id) ? canonical : id);
  const members = carryConcept(record.members, joinedConcept(record.members), current);

  const derived = new Map(rewriteEdges(record.edges, rename).map((e) => [edgeKey(e), e]));
  const now = new Map(graph.edges.map((e) => [edgeKey(e), e]));
  const firstOfKey = new Set<string>();
  const restored: Edge[] = [];
  for (const e of record.edges) {
    const r = { ...e, from: rename(e.from), to: rename(e.to) };
    if (r.from === r.to) {
      restored.push(e);
      continue;
    }
    const k = edgeKey(r);
    const cur = now.get(k);
    if (cur === undefined) continue;
    const first = !firstOfKey.has(k);
    firstOfKey.add(k);
    const back = carryEdge(e, derived.get(k)!, cur, first);
    if (back) restored.push(back);
  }
  const edges = foldEdges([...graph.edges.filter((e) => !derived.has(edgeKey(e))), ...restored]);

  const carryRefs = <T extends { id: string }, R>(current: readonly T[], originals: readonly T[], refs: (x: T) => R, put: (x: T, r: R) => T, derive: (r: R) => R): T[] => {
    const byId = new Map(originals.map((o) => [o.id, o]));
    return current.map((c) => {
      const o = byId.get(c.id);
      if (!o) return c;
      return stableJson(refs(c)) === stableJson(derive(refs(o))) ? put(c, refs(o)) : c;
    });
  };
  const problems = carryRefs<Problem, string[]>(graph.problems, record.problems, (p) => p.concepts, (p, concepts) => ({ ...p, concepts }), (cs) => unique(cs.map(rename)));
  // A lesson's concept references are its concept steps alone: a scene, problem or text step
  // edited after the join is not a reference edit, so it must not keep the originals away.
  const lessons = carryRefs<Lesson, string[]>(graph.lessons, record.lessons, conceptSteps, withConceptSteps, (ids) => ids.map(rename));
  const tours = carryRefs<Tour, string[]>(graph.tours, record.tours, (t) => t.steps, (t, steps) => ({ ...t, steps }), (steps) => steps.map(rename));

  return checked(
    {
      ...graph,
      concepts: placeMembers(graph, record, members),
      edges, problems, lessons, tours,
      merges: graph.merges.filter((_, i) => i !== at),
    },
    `undoing the join of ${canonical}`,
  );
}

/** The members with the edits made to the canonical concept after the join carried back. */
function carryConcept(members: readonly Concept[], derived: Concept, current: Concept): Concept[] {
  const listed = new Set(["id", "aliases", "spans", "mergedFrom"]);
  const first: Concept = { ...members[0]! };
  const record = first as unknown as Record<string, unknown>;
  const was = derived as unknown as Record<string, unknown>;
  const is = current as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(was), ...Object.keys(is)])) {
    if (listed.has(k) || stableJson(was[k]) === stableJson(is[k])) continue;
    if (is[k] === undefined) delete record[k];
    else record[k] = is[k];
  }
  const diff = <T>(before: readonly T[], after: readonly T[]) => {
    const b = new Set(before.map(stableJson));
    const a = new Set(after.map(stableJson));
    return { added: after.filter((x) => !b.has(stableJson(x))), removed: new Set([...b].filter((x) => !a.has(x))) };
  };
  const aliases = diff(derived.aliases ?? [], current.aliases ?? []);
  const spans = diff(derived.spans, current.spans);
  return [first, ...members.slice(1)].map((m, i) => {
    const out: Concept = { ...m, spans: m.spans.filter((s) => !spans.removed.has(stableJson(s))) };
    if (i === 0) out.spans = uniqueBy([...out.spans, ...spans.added], stableJson);
    const kept = (m.aliases ?? []).filter((a) => !aliases.removed.has(stableJson(a)));
    const all = i === 0 ? unique([...kept, ...aliases.added]).filter((a) => a !== out.title) : kept;
    if (m.aliases !== undefined || all.length > 0) out.aliases = all;
    return out;
  });
}

/** One original edge with the edits made after the join to the edge it folded into; null when no asserter is left. */
function carryEdge(original: Edge, derived: Edge, current: Edge, first: boolean): Edge | null {
  const out: Edge = { ...original };
  if (current.label !== derived.label) {
    if (current.label === undefined) delete out.label;
    else out.label = current.label;
  }
  if (current.weight !== derived.weight) {
    if (current.weight === undefined) delete out.weight;
    else out.weight = current.weight;
  }
  const had = new Set(derived.assertedBy.map(stableJson));
  const has = new Set(current.assertedBy.map(stableJson));
  out.assertedBy = [
    ...original.assertedBy.filter((a) => has.has(stableJson(a))),
    ...(first ? current.assertedBy.filter((a) => !had.has(stableJson(a))) : []),
  ];
  out.assertedBy = uniqueBy(out.assertedBy, stableJson);
  return out.assertedBy.length === 0 ? null : out;
}

/**
 * Puts the first member where the canonical concept is, and each other member back after the
 * concept it followed at join time; when that concept is gone, after the canonical place.
 */
function placeMembers(graph: Graph, record: MergeRecord, members: readonly Concept[]): Concept[] {
  const out = graph.concepts.flatMap((c) => (c.id === record.canonical ? [members[0]!] : [c]));
  const folded = canonicalIds(graph);
  members.slice(1).forEach((m, k) => {
    const after = record.placedAfter[k + 1] ?? null;
    let at = after === null ? -1 : out.findIndex((c) => c.id === after);
    if (at < 0 && after !== null) {
      const holder = folded.get(after);
      at = holder === undefined ? -1 : out.findIndex((c) => c.id === holder);
    }
    if (at < 0 && after !== null) at = out.findIndex((c) => c.id === record.canonical);
    out.splice(at + 1, 0, m);
  });
  return out;
}

/** The concept ids of a lesson's concept steps, in order. */
function conceptSteps(lesson: Lesson): string[] {
  return lesson.steps.flatMap((s) => (s.kind === "concept" ? [s.concept] : []));
}

/** The lesson with its concept steps, in order, pointing at `ids`; every other step kept as it is. */
function withConceptSteps(lesson: Lesson, ids: readonly string[]): Lesson {
  let i = 0;
  return { ...lesson, steps: lesson.steps.map((s) => (s.kind === "concept" ? { ...s, concept: ids[i++]! } : s)) };
}

function mentions(m: MergeRecord, id: string): boolean {
  return (
    m.members.some((c) => c.id === id) ||
    m.edges.some((e) => e.from === id || e.to === id) ||
    m.problems.some((p) => p.concepts.includes(id)) ||
    m.lessons.some((l) => l.steps.some((s) => s.kind === "concept" && s.concept === id)) ||
    m.tours.some((t) => t.steps.includes(id))
  );
}

/** Maps every id that a join folded away to the concept that holds it now. */
export function canonicalIds(graph: Graph): Map<string, string> {
  const direct = new Map<string, string>();
  for (const m of graph.merges) for (const c of m.members) if (c.id !== m.canonical) direct.set(c.id, m.canonical);
  const out = new Map<string, string>();
  for (const id of direct.keys()) {
    let r = id;
    const seen = new Set<string>();
    while (direct.has(r) && !seen.has(r)) {
      seen.add(r);
      r = direct.get(r)!;
    }
    out.set(id, r);
  }
  return out;
}

function unique<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}

function uniqueBy<T>(xs: readonly T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = key(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** JSON with object keys sorted, so equal data gives equal text whatever its key order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : v,
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b);
}
