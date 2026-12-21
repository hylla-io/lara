/**
 * A book's credit as the page reads it (lara-delat CreditView), from karta's Source as lara-bok course credit filled
 * it; and the attribution a quoted problem's statement carries, taken off so the page's credit line says it once.
 * Pure.
 */
import type { Block, Graph, Problem, Source } from "karta";
import type { CreditView } from "lara-delat";

/** Licences that ask for no credit line: his own private book, and Lära's own text. */
const NO_CREDIT: ReadonlySet<string> = new Set(["owned-private", "apache-2.0"]);

const orNull = (s: string | undefined): string | null => (s !== undefined && s.trim() !== "" ? s.trim() : null);

/** The credit of a source, or null when its licence asks for none. Nothing not recorded is filled in. */
export function creditView(s: Source): CreditView | null {
  if (NO_CREDIT.has(s.licence)) return null;
  return {
    book: s.id, title: s.title, authors: [...s.authors], publisher: orNull(s.publisher), licence: s.licence, licenceName: orNull(s.licenceName),
    licenceUrl: orNull(s.licenceUrl), url: orNull(s.url), changes: orNull(s.changes),
  };
}

/** The credits of a graph's sources that ask for one, by source id. */
export const creditsOf = (graph: Graph): Map<string, CreditView> =>
  new Map(graph.sources.flatMap((s) => { const c = creditView(s); return c === null ? [] : [[s.id, c] as const]; }));

/** The words of a text, lower case, for finding a quoted run. */
const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");

/** Whether b holds a run of at least n words of a, in order: a quotation of it. */
export function quotesRun(a: string, b: string, n = 8): boolean {
  const aw = wordsOf(a);
  if (aw.length < n) return false;
  const runs = new Set<string>();
  for (let i = 0; i + n <= aw.length; i++) runs.add(aw.slice(i, i + n).join(" "));
  const bw = wordsOf(b);
  for (let i = 0; i + n <= bw.length; i++) if (runs.has(bw.slice(i, i + n).join(" "))) return true;
  return false;
}

/** The text of a tutor reply's blocks, as one string. */
const replyText = (blocks: readonly unknown[]): string =>
  blocks.map((b) => (typeof b === "object" && b !== null ? ["text", "question", "answer"].map((k) => (b as Record<string, unknown>)[k]).filter((x) => typeof x === "string").join(" ") : "")).join("\n");

/**
 * The credits a tutor's reply carries: the books its section pointers name, and the book of the problem it is about
 * when it quotes the problem's statement (eight words in a row). Each book once, in the order met; none that asks
 * for no credit.
 */
export function replyCredits(graph: Graph, blocks: readonly unknown[], problemId: string | null): CreditView[] {
  const credits = creditsOf(graph);
  const out = new Map<string, CreditView>();
  const add = (source: string): void => {
    const c = credits.get(source);
    if (c !== undefined && !out.has(source)) out.set(source, c);
  };
  for (const b of blocks) if (typeof b === "object" && b !== null && (b as { kind?: unknown }).kind === "section" && typeof (b as { source?: unknown }).source === "string") add((b as { source: string }).source);
  const p = problemId === null ? undefined : graph.problems.find((x) => x.id === problemId);
  if (p?.span !== undefined) {
    const source = graph.sources.find((s) => s.id === p.span!.source);
    const statement = (quotedStatement(p, source)?.statement ?? p.statement).map((x) => ("text" in x ? x.text : "latex" in x ? x.latex : "items" in x ? x.items.join(" ") : "")).join(" ");
    if (quotesRun(statement, replyText(blocks))) add(p.span.source);
  }
  return [...out.values()];
}

/**
 * The credits of what an explainer is made from: the books of the concepts it names, and of the problem it was made
 * for. Each book once, in the order met; none that asks for no credit.
 */
export function explainerCredits(graph: Graph, conceptIds: readonly string[], problemId: string | null): CreditView[] {
  const credits = creditsOf(graph);
  const out = new Map<string, CreditView>();
  const add = (source: string): void => {
    const c = credits.get(source);
    if (c !== undefined && !out.has(source)) out.set(source, c);
  };
  const p = problemId === null ? undefined : graph.problems.find((x) => x.id === problemId);
  if (p?.span !== undefined) add(p.span.source);
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  for (const id of conceptIds) for (const s of concepts.get(id)?.spans ?? []) add(s.source);
  return [...out.values()];
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
/** Credits read back from a kept file; one that does not read is left out. */
export function readCredits(v: unknown): CreditView[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    if (typeof c !== "object" || c === null) return [];
    const o = c as Record<string, unknown>;
    if (typeof o.book !== "string" || typeof o.title !== "string" || typeof o.licence !== "string" || !Array.isArray(o.authors) || !o.authors.every((a) => typeof a === "string")) return [];
    return [{ book: o.book, title: o.title, authors: o.authors as string[], licence: o.licence, publisher: str(o.publisher), licenceName: str(o.licenceName), licenceUrl: str(o.licenceUrl), url: str(o.url), changes: str(o.changes) }];
  });
}

/**
 * A problem posed in its book's own words: from the book's structured source (lara-bok book-problems.ts), its item
 * says where it is ("section 1.1, Example 7"); by the older pass (statements-from-source.ts) it ends with a text block
 * "From <title>, <where>: <the attribution>". Its statement without that block, and where in the book it is; null for
 * any other problem, whose statement is left as it is.
 */
export function quotedStatement(p: Problem, source: Source | undefined): { statement: Block[]; where: string } | null {
  // Posed from the book's structured source (lara-bok book-problems.ts): its item says where, and no attribution is in the statement.
  if (p.item !== undefined && p.redistributable === true && source !== undefined) return { statement: p.statement, where: p.item.where + ", " + p.item.label };
  if (p.redistributable !== true || source === undefined || p.statement.length < 2) return null;
  const last = p.statement.at(-1)!;
  const lead = "From " + source.title + ", ";
  if (last.kind !== "text" || !last.text.startsWith(lead)) return null;
  const colon = last.text.indexOf(": ", lead.length);
  const rest = colon < 0 ? "" : last.text.slice(colon + 2);
  // The attribution names the licence: a block that does not is the problem's own text.
  if (colon < 0 || !/licen[cs]ed under/iu.test(rest)) return null;
  return { statement: p.statement.slice(0, -1), where: last.text.slice(lead.length, colon) };
}
