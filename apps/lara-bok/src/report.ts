import { type Concept, type Graph, studyOrder } from "karta";

/**
 * Text as Markdown that renders as the same text: no markup, no HTML, one line. Model text
 * goes through here, so a title can never become a link, a tag or a table cell break.
 */
export function mdText(text: string): string {
  return text.replace(/\s+/gu, " ").trim().replace(/[\\`*_[\]<>#|&~]/gu, (c) => `\\${c}`);
}

/**
 * What a pass understood, as Markdown for a person to read: the concepts by chapter, the
 * prerequisite chains in study order, the concepts with no prerequisite link either way
 * (likely extraction misses), and the same-as joins across books with their definitions side
 * by side. Pure.
 */
export function graphReport(graph: Graph): string {
  const out: string[] = ["# What the pass understood", ""];
  const sourceTitle = new Map(graph.sources.map((s) => [s.id, s.title]));
  const bookOf = (id: string): string => sourceTitle.get(id) ?? id;
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const title = (id: string): string => mdText(byId.get(id)?.title ?? id);
  const prereqs = graph.edges.filter((e) => e.kind === "prereq");
  const contrasts = graph.edges.filter((e) => e.kind === "contrasts");
  out.push(`Books: ${graph.sources.map((s) => mdText(s.title)).join("; ") || "none"}. Concepts: ${graph.concepts.length}. Prerequisite links: ${prereqs.length}. Problems: ${graph.problems.length}.`, "");

  out.push("## Concepts by chapter", "");
  const chapters = new Map<string, Concept[]>();
  for (const c of graph.concepts) {
    const s = c.spans[0];
    const where = s === undefined ? "No span" : `${bookOf(s.source)}, ${s.chapter ?? "no chapter"}`;
    chapters.set(where, [...(chapters.get(where) ?? []), c]);
  }
  if (chapters.size === 0) out.push("None.", "");
  for (const [where, cs] of chapters) {
    out.push(`### ${mdText(where)}`, "");
    for (const c of cs) out.push(`- ${mdText(c.title)} (${c.kind}): ${mdText(c.one_line)}`);
    out.push("");
  }

  out.push("## Prerequisite chains in study order", "");
  const order = studyOrder(graph);
  if (!order.ok) out.push(`No study order: ${mdText(order.faults.map((f) => f.message).join("; "))}`, "");
  else out.push(...chainLines(order.value, prereqs, title), "");

  out.push("## Concepts with no prerequisite and none depending on them", "");
  out.push("Each is likely a miss of the extraction: a link the pass did not see.", "");
  const linked = new Set(prereqs.flatMap((e) => [e.from, e.to]));
  const alone = graph.concepts.filter((c) => !linked.has(c.id));
  out.push(...(alone.length === 0 ? ["None."] : alone.map((c) => {
    const other = graph.edges.filter((e) => e.kind !== "prereq" && (e.from === c.id || e.to === c.id)).length;
    return `- ${mdText(c.title)} (${c.kind})${other > 0 ? `, ${other} other link${other === 1 ? "" : "s"}` : ", no link at all"}`;
  })), "");

  out.push("## Same-as joins across books", "");
  if (graph.merges.length === 0) out.push("None.", "");
  for (const m of graph.merges) {
    out.push(`### ${title(m.canonical)}`, "", ...sideBySide(m.members, bookOf), "");
  }
  if (contrasts.length > 0) {
    out.push("## Related but different", "");
    for (const e of contrasts) {
      const pair = [byId.get(e.from), byId.get(e.to)].filter((c) => c !== undefined);
      out.push(`### ${title(e.from)} and ${title(e.to)}`, "", ...sideBySide(pair, bookOf), "");
    }
  }
  return `${out.join("\n").replace(/\n+$/u, "")}\n`;
}

/**
 * The study order with each concept's direct prerequisites, then for each concept that nothing
 * needs, the longest chain of prerequisites that leads to it.
 */
function chainLines(order: readonly string[], prereqs: readonly { from: string; to: string }[], title: (id: string) => string): string[] {
  if (prereqs.length === 0) return ["No prerequisite links."];
  const into = new Map<string, string[]>();
  for (const e of prereqs) into.set(e.to, [...(into.get(e.to) ?? []), e.from]);
  const lines = ["Study order:", ""];
  order.forEach((id, i) => {
    const needs = into.get(id) ?? [];
    lines.push(`${i + 1}. ${title(id)}${needs.length > 0 ? `, needs ${needs.map(title).join(", ")}` : ""}`);
  });
  // Longest chain ending at each concept, built in study order so every prerequisite is done first.
  const chain = new Map<string, string[]>();
  for (const id of order) {
    let best: string[] = [];
    for (const p of into.get(id) ?? []) if ((chain.get(p)?.length ?? 0) > best.length) best = chain.get(p)!;
    chain.set(id, [...best, id]);
  }
  const needed = new Set(prereqs.map((e) => e.from));
  const ends = order.filter((id) => !needed.has(id) && into.has(id));
  lines.push("", "Longest chains:", "");
  for (const id of ends) lines.push(`- ${chain.get(id)!.map(title).join(" → ")}`);
  return lines;
}

/** Concepts side by side as a table: one column each, rows for book, title, kind, one line and short. */
function sideBySide(cs: readonly Concept[], bookOf: (id: string) => string): string[] {
  const row = (name: string, cell: (c: Concept) => string): string => `| ${name} | ${cs.map((c) => mdText(cell(c))).join(" | ")} |`;
  return [
    `| | ${cs.map((_, i) => `Concept ${i + 1}`).join(" | ")} |`,
    `|---|${cs.map(() => "---").join("|")}|`,
    row("Book", (c) => [...new Set(c.spans.map((s) => bookOf(s.source)))].join(", ")),
    row("Title", (c) => c.title),
    row("Kind", (c) => c.kind),
    row("One line", (c) => c.one_line),
    row("Short", (c) => c.short),
  ];
}
