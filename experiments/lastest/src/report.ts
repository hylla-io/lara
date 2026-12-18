/** The report as Markdown: one table per condition, a per-item breakdown, the worst misreadings. */
import type { Condition } from "./results.ts";
import { type ContestantSummary, type ItemScore, summariseScores, worstMisreadings } from "./scoring.ts";

export const CONDITION_TITLES: Readonly<Record<Condition, string>> = {
  plain: "No style sheet",
  style: "With the style sheet",
};

export interface ReportOptions {
  readonly scores: readonly ItemScore[];
  readonly seed: number;
  readonly capUsd: number;
  readonly spentUsd: number;
  /** Items in the set, so items with no result yet still show. */
  readonly itemIds: readonly string[];
}

const pct = (x: number | undefined): string => (x === undefined ? "n/a" : `${Math.round(x * 100)}%`);
const usd = (x: number): string => `$${x.toFixed(4)}`;

/** A table cell holding text as code, safe for pipes, backticks and line breaks. */
export function codeCell(text: string): string {
  if (text === "") return "(nothing read)";
  const flat = text.replace(/\r?\n/g, " ⏎ ").replace(/\|/g, "\\|");
  const ticks = flat.includes("`") ? "``" : "`";
  return `${ticks} ${flat} ${ticks}`;
}

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  return [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

function summaryTable(rows: readonly ContestantSummary[]): string {
  return table(
    ["Contestant", "Pages", "Failed", "Lines right", "Character error rate", "Math right", "Labels right", "Errors near a doubt", "Doubts on or beside an error", "Doubts with a look-alike reading", "Cost per page", "Seconds per page"],
    [...rows]
      .sort((a, b) => a.cer - b.cer || (a.contestant < b.contestant ? -1 : 1))
      .map((r) => [
        r.contestant, String(r.pages), String(r.failed), pct(r.linesRight), r.cer.toFixed(3), pct(r.mathRight), pct(r.labelsRight),
        pct(r.doubtsCaught), pct(r.doubtsNearError), pct(r.doubtsLookAlike), usd(r.costPerPageUsd), r.secondsPerPage.toFixed(1),
      ]),
  );
}

function itemTable(scores: readonly ItemScore[], contestants: readonly string[], itemIds: readonly string[]): string {
  const cell = (s: ItemScore | undefined): string =>
    s === undefined ? "not run" : s.outcome !== "ok" ? s.outcome : `${s.linesRight}/${s.truthLines} lines, CER ${s.page.cer.toFixed(2)}`;
  return table(
    ["Item", ...contestants],
    itemIds.map((id) => [id, ...contestants.map((c) => cell(scores.find((s) => s.itemId === id && s.contestant === c)))]),
  );
}

function lostLine(scores: readonly ItemScore[]): string[] {
  const n = scores.filter((s) => s.outcome === "lost").length;
  return n === 0 ? [] : ["", `${n} ${n === 1 ? "reading was" : "readings were"} possibly paid, result lost: shown as "lost" per item and left out of the tables. Run with --retry-lost to read them again.`];
}

export function renderReport(options: ReportOptions): string {
  const out: string[] = [
    "# Blind reading test",
    "",
    `Seed ${options.seed}. Spent ${usd(options.spentUsd)} of a cap of ${usd(options.capUsd)}. ${options.itemIds.length} items in the set.`,
    ...lostLine(options.scores),
    "",
    "Lines right: truth lines read exactly, after normalisation. Character error rate: edit distance over the length of the truth, lower is better. Math right: math lines whose LaTeX is equivalent after normalisation. Labels right: of the list numbers in the truth (\"2.\"), those read with the same number; labels are compared apart from the lines. Errors near a doubt: the share of wrongly read characters under a doubt mark or right beside one. Doubts on or beside an error: the share of doubt marks with a wrong character under them or right beside them. Doubts with a look-alike reading: the share of doubt marks whose other readings differ only by case, accent or a shape that looks alike (Ä or A, 0 or O, 1 or 7), so the doubt was fair even where the reading was right. n/a: nothing to measure.",
  ];
  const summaries = summariseScores(options.scores);
  for (const condition of ["plain", "style"] as const) {
    const rows = summaries.filter((s) => s.condition === condition);
    if (rows.length === 0) continue;
    const scores = options.scores.filter((s) => s.condition === condition);
    const contestants = [...new Set(rows.map((r) => r.contestant))].sort();
    out.push("", `## ${CONDITION_TITLES[condition]}`, "", summaryTable(rows), "", `### Per item: ${CONDITION_TITLES[condition].toLowerCase()}`, "", itemTable(scores, contestants, options.itemIds));
    out.push("", `### Worst misreadings: ${CONDITION_TITLES[condition].toLowerCase()}`);
    for (const c of contestants) {
      const worst = worstMisreadings(scores.filter((s) => s.contestant === c));
      out.push("", `#### ${c}`, "");
      out.push(worst.length === 0 ? "No misread lines." : table(["Item", "Truth", "Reading", "Edits"], worst.map((m) => [m.itemId, codeCell(m.truth), codeCell(m.reading), String(m.distance)])));
    }
  }
  if (summaries.length === 0) out.push("", "No results yet.");
  return `${out.join("\n")}\n`;
}
