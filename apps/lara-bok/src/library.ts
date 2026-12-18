import { type Asserter, type Graph, readGraph, type Source } from "karta";
import type { StateStore } from "./state.ts";

/** A book of the library: its source and the graph read from it, kept apart from every other book. */
export interface LibraryBook {
  source: Source;
  graph: Graph;
}

/** One concept of one book: the book's source id and the concept's id in that book's graph. */
export interface ConceptRef {
  book: string;
  concept: string;
}

export const JOIN_VERDICTS = ["same", "different", "one-generalises-the-other"] as const;
export type JoinVerdict = (typeof JOIN_VERDICTS)[number];

/**
 * One judgement about a pair of concepts from two books. It is data, not an act: the merged
 * graph is rebuilt from the books and the decisions in force, so dropping or overruling a
 * decision undoes its merge.
 */
export interface JoinDecision {
  /** Stable for the pair: "d-" and a hash of both refs. */
  id: string;
  a: ConceptRef;
  b: ConceptRef;
  /** A hash of both definitions as judged; when either changes, the pair is asked again. */
  basis: string;
  /** agreement is absent in decisions made before it was kept. */
  scores: { name: number; definition: number; agreement?: number };
  /** undecided: the model's answer was refused twice or its call was lost; nothing is done. */
  verdict: JoinVerdict | "undecided";
  /** For one-generalises-the-other: which side is the general one. */
  general?: "a" | "b";
  reason: string;
  /** How the two books write the concept differently (symbols, letters, words), or null. */
  notation: string | null;
  by: Asserter;
  /**
   * Set, with the reason, when a "same" verdict is not applied until a person accepts it: the
   * names differ, or the definitions agree too little beyond common words, so the verdict may
   * rest on the model's word alone.
   */
  held?: string;
  faults?: string[];
}

/** A person's ruling on a decision; the newest one for a decision is in force. */
export interface Overrule {
  decision: string;
  verdict: JoinVerdict;
  general?: "a" | "b";
  reason: string;
  /** The person's name as they gave it. */
  by: string;
}

export interface Library {
  format: "lara-bok-library";
  version: 1;
  books: LibraryBook[];
  decisions: JoinDecision[];
  overrules: Overrule[];
}

export function emptyLibrary(): Library {
  return { format: "lara-bok-library", version: 1, books: [], decisions: [], overrules: [] };
}

/** The library file inside a library folder. */
export function libraryFile(dir: string): string {
  return `${dir.replace(/\/+$/u, "")}/library.json`;
}

/** The library in dir, or an empty one when there is none. Throws when the file is not a library this version reads. */
export async function loadLibrary(store: StateStore, dir: string): Promise<Library> {
  const text = await store.read(libraryFile(dir));
  if (text === null) return emptyLibrary();
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("lara-bok: the library file is not JSON");
  }
  const o = v as Partial<Library> | null;
  if (o === null || typeof o !== "object" || o.format !== "lara-bok-library" || o.version !== 1 || !Array.isArray(o.books)
    || !Array.isArray(o.decisions) || !Array.isArray(o.overrules))
    throw new Error("lara-bok: the library file is not a lara-bok library of version 1");
  for (const b of o.books) {
    const g = readGraph(b.graph);
    if (!g.ok) throw new Error(`lara-bok: the graph of book "${String(b.source?.id)}" in the library is broken: ${g.faults[0]?.message ?? ""}`);
  }
  return o as Library;
}

export async function saveLibrary(store: StateStore, dir: string, library: Library): Promise<void> {
  await store.write(libraryFile(dir), `${JSON.stringify(library, null, 2)}\n`);
}

/**
 * The library with the book added. The graph must hold exactly one source, the book's own.
 * A book whose id is there already is refused unless replace is set; decisions about its
 * concepts stay, and are asked again when a definition they judged has changed.
 */
export function addBook(library: Library, graph: Graph, o: { replace?: boolean } = {}): Library {
  const checked = readGraph(graph);
  if (!checked.ok) throw new Error(`the graph is not a valid karta graph: ${checked.faults[0]?.message ?? ""}`);
  if (graph.sources.length !== 1) throw new Error(`a library book is one book's graph; this graph holds ${graph.sources.length} sources`);
  const source = graph.sources[0]!;
  if (graph.merges.length > 0) throw new Error("a library book is one book's own graph; this graph already holds same-as joins");
  const foreign = graph.concepts.filter((c) => c.spans.some((s) => s.source !== source.id));
  if (foreign.length > 0) throw new Error(`concept "${foreign[0]!.id}" has a span outside the book "${source.id}"`);
  const at = library.books.findIndex((b) => b.source.id === source.id);
  if (at >= 0 && o.replace !== true) throw new Error(`the library holds the book "${source.id}" already; give --replace to read it in again`);
  const books = [...library.books];
  if (at >= 0) books[at] = { source, graph };
  else books.push({ source, graph });
  return { ...library, books };
}

/** The ruling in force for a decision: the newest person's overrule, else the decision itself. */
export function inForce(library: Library, d: JoinDecision): { verdict: JoinVerdict | "undecided"; general?: "a" | "b"; by: Asserter; overruled: boolean; held: boolean } {
  const o = [...library.overrules].reverse().find((x) => x.decision === d.id);
  if (o !== undefined) return { verdict: o.verdict, ...(o.general ? { general: o.general } : {}), by: { by: "person", id: o.by }, overruled: true, held: false };
  return { verdict: d.verdict, ...(d.general ? { general: d.general } : {}), by: d.by, overruled: false, held: d.held !== undefined };
}

/** The library with a person's ruling on a decision added; clear drops every ruling on it, so the model's verdict is in force again. */
export function overrule(library: Library, ruling: Overrule | { decision: string; clear: true }): Library {
  if (!library.decisions.some((d) => d.id === ruling.decision)) throw new Error(`the library holds no decision "${ruling.decision}"`);
  if ("clear" in ruling) return { ...library, overrules: library.overrules.filter((o) => o.decision !== ruling.decision) };
  if (ruling.verdict === "one-generalises-the-other" && ruling.general === undefined) throw new Error("say which side is the general one");
  if (ruling.reason.trim() === "") throw new Error("give the reason for the ruling");
  if (ruling.by.trim() === "") throw new Error("give the name of the person who rules");
  return { ...library, overrules: [...library.overrules, ruling] };
}
