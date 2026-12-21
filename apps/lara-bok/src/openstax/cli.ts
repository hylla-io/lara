/**
 * lara-bok openstax: turns an OpenStax book's CNXML source into the course's text and items.
 *
 *   bun apps/lara-bok/src/openstax/cli.ts convert --bundle <repository folder> --collection <slug> --style precalculus|calculus
 *       --repository <url> --commit <sha> --out <folder> [--pdf-text <the old text from the PDF>]
 *     Writes <out>/<slug>.md (the book as Markdown with LaTeX), <out>/<slug>.items.json (every numbered item with its
 *     statement, and the licence record) and <out>/<slug>.source.json (the licence record alone). Prints the coverage:
 *     modules, items, MathML converted and what was not. With --pdf-text, checks the numbers against the old text.
 *   bun apps/lara-bok/src/openstax/cli.ts use-source --library <course folder> --book <source id> --items <path from the course folder>
 *       [--join-held-by-rule]
 *     Points a book of course.json at its items file (statementsFrom) and sets its licence record from the items file's
 *     licence, redistributable when the licence allows it. Writes course.json after a copy course.pre-openstax.bak.json.
 *   bun apps/lara-bok/src/openstax/cli.ts media --book <book folder> [--dry-run] [--section 1.1] [--max-total-mb <n>]
 *     The book's figures as files (media.ts): reads <book>/web/<slug>.items.json and fetches only the media files its
 *     items show, from the book's own public repository at the commit its record names, into <book>/media/ with
 *     manifest.json. --dry-run lists what it would fetch and asks for nothing; --section only that section's files.
 *
 * convert and use-source read and write only the files named and send nothing; media asks the book's repository for
 * its media files and nothing else.
 */
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { licenceAllowsRedistribution } from "karta";
import { BOOK_STYLES, type BookStyle, convertBook, type ConvertedBook } from "./cnxml.ts";
import { checkNumbers, type NumberCheck } from "./check-numbers.ts";
import { ITEMS_FORMAT, licenceOfUrl, openstaxAttribution, readItemsFile, type SourceItemsFile, type SourceRecord } from "./source-items.ts";
import { DEFAULT_MAX_TOTAL_BYTES, fetchMedia, type Http, mediaLines, nodeMediaFolder, realHttp } from "./media.ts";
import { readdirSync } from "node:fs";

function flags(args: readonly string[]): { rest: string[]; f: Record<string, string | true> } {
  const f: Record<string, string | true> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) {
      rest.push(a);
      continue;
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) f[a.slice(2)] = true;
    else {
      f[a.slice(2)] = next;
      i++;
    }
  }
  return { rest, f };
}

const need = (f: Record<string, string | true>, k: string): string => {
  const v = f[k];
  if (typeof v !== "string") throw new Error("lara-bok openstax: give --" + k);
  return v;
};

/** The converted book and its items file, from a repository folder. */
export function convertFolder(bundle: string, slug: string, style: BookStyle, repository: string, commit: string, retrieved: string): { book: ConvertedBook; file: SourceItemsFile } {
  const collection = "collections/" + slug + ".collection.xml";
  const preamble = (title: string, record: SourceRecord): string[] => [
    title, "", record.attribution, "Source: " + record.repository + " at commit " + record.commit + ", " + record.collection + ".",
  ];
  const text = readFileSync(join(bundle, collection), "utf8");
  // Converted once for the title and licence, then with the preamble that names them.
  const first = convertBook({ collection: text, module: () => null, style });
  const record: SourceRecord = {
    title: first.title, slug, publisher: "OpenStax, Rice University", repository, commit, collection,
    licenceName: first.licence.name, licenceUrl: first.licence.url, licence: licenceOfUrl(first.licence.url),
    attribution: openstaxAttribution(first.title, slug, first.licence.name, first.licence.url),
    changes: "Converted from CNXML to Markdown with LaTeX; numbers of examples, Try Its, checkpoints and exercises reproduced by the book's printed rule.",
    retrieved,
  };
  const book = convertBook({
    collection: text, style, preamble: preamble(first.title, record),
    module: (id) => {
      const p = join(bundle, "modules", id, "index.cnxml");
      return existsSync(p) ? readFileSync(p, "utf8") : null;
    },
  });
  return { book, file: { format: ITEMS_FORMAT, version: 1, style, source: record, items: book.items } };
}

/** The coverage of a conversion in lines. */
export function coverageLines(b: ConvertedBook, check?: NumberCheck): string[] {
  const s = b.stats;
  const list = (m: Map<string, number>): string => (m.size === 0 ? "none" : [...m].sort((x, y) => y[1] - x[1]).map(([k, v]) => JSON.stringify(k) + " " + v).join(", "));
  const lines = [
    b.title + ": " + s.chapters + " chapters, " + s.modules + " modules" + (s.missing.length > 0 ? "; MISSING modules: " + s.missing.join(", ") : "") + "; " + s.otherEdition + " sections of another edition left out.",
    "Items: " + s.items.example + " examples, " + s.items["try-it"] + " Try Its, " + s.items.checkpoint + " checkpoints, " + s.items.exercise + " exercises.",
    "Figures: " + s.figures.files + " media files kept as pictures, shown by " + s.figures.items + " items; " + s.figures.words + " pictures left as words (in a table's cell, or with no file).",
    "MathML: " + s.maths + " formulas, " + s.tally.converted + " elements converted; elements not converted (content kept): " + list(s.tally.elements)
      + "; characters with no LaTeX (kept as they are): " + list(s.tally.symbols) + "; approximated: " + list(s.tally.approximated) + ".",
    "CNXML elements with no rule (content kept): " + list(s.unhandled) + ".",
    "Licence: " + b.licence.name + " (" + b.licence.url + ").",
  ];
  if (check !== undefined) {
    const kinds = Object.keys(check.compared);
    lines.push("Numbers against the old PDF text: " + kinds.map((k) => k + " " + (check.matched[k] ?? 0) + " of " + check.compared[k] + " agree").join("; ")
      + "; " + check.mismatched.length + " do not (" + Object.values(check.missing).reduce((n, x) => n + x, 0) + " with no item of that number).");
    for (const m of check.mismatched.slice(0, 12)) lines.push("  " + m.where + ": PDF " + JSON.stringify(m.pdf.slice(0, 80)) + " / source " + JSON.stringify(m.source.trim().slice(0, 80)));
  }
  return lines;
}

/** The network and the clock of the media command: real ones unless a test gives its own. */
export interface MediaDeps {
  http: Http;
  sleep: (ms: number) => Promise<void>;
}
const realMediaDeps: MediaDeps = { http: realHttp, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

export async function main(argv: readonly string[], print: (s: string) => void = console.log, mediaDeps: MediaDeps = realMediaDeps): Promise<number> {
  const [cmd, ...rest] = argv;
  const { f } = flags(rest);
  if (cmd === "media") {
    const book = need(f, "book");
    const web = join(book, "web");
    const names = existsSync(web) ? readdirSync(web).filter((n) => n.endsWith(".items.json")) : [];
    if (names.length !== 1) throw new Error("lara-bok openstax: " + web + " must hold one items file (it holds " + names.length + ")");
    const items = readItemsFile(await readFile(join(web, names[0]!), "utf8"), names[0]);
    const mb = f["max-total-mb"];
    const maxTotalBytes = typeof mb === "string" ? Number(mb) * 1024 * 1024 : DEFAULT_MAX_TOTAL_BYTES;
    if (!Number.isFinite(maxTotalBytes) || maxTotalBytes <= 0) throw new Error("lara-bok openstax: --max-total-mb must be a positive number");
    const section = typeof f.section === "string" ? f.section : undefined;
    const dryRun = f["dry-run"] === true;
    const r = await fetchMedia({ items, folder: nodeMediaFolder(join(book, "media")), ...mediaDeps, ...(section !== undefined ? { section } : {}), dryRun, maxTotalBytes, say: print });
    print(items.source.title + (section !== undefined ? ", section " + section : "") + ": from " + items.source.repository + " at " + items.source.commit + ".");
    for (const l of mediaLines(r, dryRun)) print(l);
    return r.failed.length > 0 && !dryRun ? 1 : 0;
  }
  if (cmd === "convert") {
    const style = need(f, "style");
    if (!(BOOK_STYLES as readonly string[]).includes(style)) throw new Error("lara-bok openstax: --style must be one of " + BOOK_STYLES.join(", "));
    const slug = need(f, "collection");
    const out = need(f, "out");
    const { book, file } = convertFolder(need(f, "bundle"), slug, style as BookStyle, need(f, "repository"), need(f, "commit"), new Date().toISOString().slice(0, 10));
    await mkdir(out, { recursive: true });
    await writeFile(join(out, slug + ".md"), book.markdown);
    await writeFile(join(out, slug + ".items.json"), JSON.stringify(file, null, 1) + "\n");
    await writeFile(join(out, slug + ".source.json"), JSON.stringify(file.source, null, 2) + "\n");
    const check = typeof f["pdf-text"] === "string" ? checkNumbers(await readFile(f["pdf-text"], "utf8"), book.items, style as BookStyle) : undefined;
    for (const l of coverageLines(book, check)) print(l);
    print("Wrote " + join(out, slug + ".md") + ", " + slug + ".items.json and " + slug + ".source.json.");
    return 0;
  }
  if (cmd === "use-source") {
    const dir = need(f, "library");
    const id = need(f, "book");
    const itemsPath = need(f, "items");
    const items = readItemsFile(await readFile(join(dir, itemsPath), "utf8"), itemsPath);
    const coursePath = join(dir, "course.json");
    const text = await readFile(coursePath, "utf8");
    const course = JSON.parse(text) as { books: { source: { id: string; licence: string; redistributable: boolean }; statementsFrom?: string }[]; joinHeldByRule?: boolean };
    const entry = course.books.find((b) => b.source.id === id);
    if (entry === undefined) throw new Error("lara-bok openstax: course.json has no book " + id);
    const before = JSON.stringify(entry.source);
    entry.statementsFrom = itemsPath;
    entry.source.licence = items.source.licence;
    entry.source.redistributable = licenceAllowsRedistribution(items.source.licence);
    if (f["join-held-by-rule"] === true) course.joinHeldByRule = true;
    const backup = join(dir, "course.pre-openstax.bak.json");
    if (!existsSync(backup)) await copyFile(coursePath, backup);
    await writeFile(coursePath, JSON.stringify(course, null, 2) + "\n");
    print(id + ": " + before + " -> " + JSON.stringify(entry.source) + "; statementsFrom " + itemsPath + (f["join-held-by-rule"] === true ? "; joinHeldByRule true" : "") + ". The old course.json is in " + backup + ".");
    return 0;
  }
  print("lara-bok openstax: give convert, use-source or media (see the head of this file)");
  return 2;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
