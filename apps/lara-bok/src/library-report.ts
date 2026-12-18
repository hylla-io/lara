import type { Span } from "karta";
import { placeOf } from "./library-join.ts";
import type { MergedLibrary } from "./library-merge.ts";
import { inForce, type JoinDecision, type Library } from "./library.ts";
import { mdText } from "./report.ts";

/**
 * The library as Markdown for a person: the books, each concept found in more than one book
 * with its name, definition and place in each, the notation differences, the generalisations,
 * the pairs kept apart with their reasons, what waits for a person, and every decision with the
 * command that overrules it. Model text goes through mdText, so it renders as plain text. Pure.
 */
export function libraryReport(library: Library, merged: MergedLibrary): string {
  const out: string[] = ["# The library", ""];
  const bookTitle = new Map(library.books.map((b) => [b.source.id, b.source.title]));
  const concept = new Map(library.books.flatMap((b) => b.graph.concepts.map((c) => [c.id, c] as const)));
  const name = (book: string, id: string): string => {
    const c = concept.get(id);
    return `"${mdText(c?.title ?? id)}" in ${mdText(bookTitle.get(book) ?? book)}${c ? ` (${mdText(placeOf(c))})` : ""}`;
  };

  out.push("## Books", "");
  for (const b of library.books) out.push(`- ${mdText(b.source.title)} (${mdText(b.source.id)}): ${b.graph.concepts.length} concepts`);
  out.push("", `Merged graph: ${merged.graph.concepts.length} concepts, ${merged.graph.edges.length} links.`, "");

  out.push("## Concepts in more than one book", "");
  const shared = merged.concepts.filter((c) => new Set(c.books.map((b) => b.book)).size > 1);
  if (shared.length === 0) out.push("None.", "");
  for (const c of shared) {
    out.push(`### ${mdText(c.title)}`, "", "| Book | Name there | Definition there | Where |", "|---|---|---|---|");
    for (const b of c.books)
      out.push(`| ${mdText(b.bookTitle)} | ${mdText([b.name, ...b.aliases].join(", "))} | ${mdText(`${b.one_line} ${b.short}`)} | ${mdText(b.where.map(where).join("; "))} |`);
    out.push("");
    if (c.notation.length > 0) {
      out.push("Notation:", "");
      for (const n of c.notation) out.push(`- ${mdText(bookTitle.get(n.books[0]) ?? n.books[0])} and ${mdText(bookTitle.get(n.books[1]) ?? n.books[1])}: ${mdText(n.note)}`);
      out.push("");
    }
  }

  const ruled = library.decisions.map((d) => ({ d, f: inForce(library, d) }));
  const staleIds = new Set(merged.stale);
  const current = ruled.filter((x) => !staleIds.has(x.d.id));
  const refusedBy = new Map(merged.refused.map((r) => [r.decision, r.faults]));

  out.push("## One generalises the other", "");
  const gen = current.filter((x) => x.f.verdict === "one-generalises-the-other");
  out.push(...(gen.length === 0 ? ["None."] : gen.map(({ d, f }) => {
    const [g, s] = f.general === "b" ? [d.b, d.a] : [d.a, d.b];
    return `- ${name(g.book, g.concept)} generalises ${name(s.book, s.concept)}: ${mdText(reasonOf(library, d))}`;
  })), "");

  out.push("## Kept apart", "");
  const apart = current.filter((x) => x.f.verdict === "different");
  out.push(...(apart.length === 0 ? ["None."] : apart.map(({ d }) => `- ${name(d.a.book, d.a.concept)} and ${name(d.b.book, d.b.concept)}: ${mdText(reasonOf(library, d))}`)), "");

  out.push("## Waiting for a person", "");
  const waiting = [
    ...current.filter((x) => x.f.held).map(({ d }) => `- ${d.id}: ${name(d.a.book, d.a.concept)} and ${name(d.b.book, d.b.concept)} held: ${mdText(d.held ?? "")}`),
    ...current.filter((x) => x.f.verdict === "undecided").map(({ d }) => `- ${d.id}: ${name(d.a.book, d.a.concept)} and ${name(d.b.book, d.b.concept)} undecided: ${mdText((d.faults ?? []).join("; ") || "no answer")}`),
    ...[...refusedBy].map(([id, faults]) => `- ${id}: the graph could not take it: ${mdText(faults.join("; "))}`),
    ...merged.stale.map((id) => `- ${id}: a definition it judged has changed; the next join asks again`),
  ];
  out.push(...(waiting.length === 0 ? ["None."] : waiting), "");

  out.push("## Every decision", "", "Overrule one with: lara-bok library overrule <decision> --library <folder> --verdict same|different|a-generalises|b-generalises --reason <why> --by <your name>; undo a ruling with --clear.", "");
  out.push("| Decision | A | B | In force | By | Name score | Definition score | Agreement beyond common words |", "|---|---|---|---|---|---|---|---|");
  for (const { d, f } of ruled) {
    const verdict = f.verdict === "one-generalises-the-other" ? `${f.general === "a" ? "A" : "B"} generalises` : f.verdict;
    const note = f.overruled ? " (overruled)" : f.held ? " (held)" : staleIds.has(d.id) ? " (stale)" : "";
    out.push(`| ${d.id} | ${name(d.a.book, d.a.concept)} | ${name(d.b.book, d.b.concept)} | ${verdict}${note} | ${mdText(`${f.by.by} ${f.by.id}`)} | ${d.scores.name} | ${d.scores.definition} | ${d.scores.agreement ?? "not kept"} |`);
  }
  return `${out.join("\n").replace(/\n+$/u, "")}\n`;
}

function reasonOf(library: Library, d: JoinDecision): string {
  const o = [...library.overrules].reverse().find((x) => x.decision === d.id);
  return o !== undefined ? `${o.reason} (ruled by ${o.by})` : d.reason;
}

function where(s: Span): string {
  const pages = s.pages ? (s.pages.from === s.pages.to ? `page ${s.pages.from}` : `pages ${s.pages.from}-${s.pages.to}`) : undefined;
  return [s.chapter, s.section, pages].filter((x) => x !== undefined).join(", ") || "place unknown";
}
