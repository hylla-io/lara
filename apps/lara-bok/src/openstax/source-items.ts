/**
 * The items file the converter writes beside a book's text: every numbered item of an OpenStax
 * book with its statement as the book prints it, and where the text came from (repository,
 * commit, collection, licence and the attribution the licence asks for). The course reads it
 * to pose problems in the book's own words (statements-from-source.ts).
 */
import { LICENCES, type Licence } from "karta";
import { BOOK_STYLES, type BookStyle, ITEM_KINDS, type SourceItem } from "./cnxml.ts";

export const ITEMS_FORMAT = "lara-bok-source-items" as const;

/** Where a book's text came from and under what terms: its licence record. */
export interface SourceRecord {
  /** The book's title as its collection names it. */
  title: string;
  /** OpenStax's slug ("precalculus-2e"); the book is at https://openstax.org/details/books/<slug>. */
  slug: string;
  publisher: string;
  /** The public repository the CNXML came from, and the commit read. */
  repository: string;
  commit: string;
  /** The collection file in that repository. */
  collection: string;
  /** The licence as the collection states it, and as karta names it. */
  licenceName: string;
  licenceUrl: string;
  licence: Licence;
  /** The attribution the licence asks for, to show with any text taken from the book. */
  attribution: string;
  /** What was changed: the conversion. */
  changes: string;
  retrieved: string;
}

export interface SourceItemsFile {
  format: typeof ITEMS_FORMAT;
  version: 1;
  style: BookStyle;
  source: SourceRecord;
  items: SourceItem[];
}

/** karta's name for a Creative Commons licence URL; unknown for anything else. */
export function licenceOfUrl(url: string): Licence {
  const m = /creativecommons\.org\/licenses\/([a-z-]+)\//iu.exec(url);
  const name = m ? ("cc-" + m[1]!.toLowerCase()) : "";
  return (LICENCES as readonly string[]).includes(name) ? (name as Licence) : "unknown";
}

/** The attribution OpenStax asks for, in the form Creative Commons recommends: title, author, source, licence, changes. */
export function openstaxAttribution(title: string, slug: string, licenceName: string, licenceUrl: string): string {
  return "\u201c" + title + "\u201d by OpenStax (Rice University), https://openstax.org/details/books/" + slug + ", licensed under " + licenceName
    + " (" + licenceUrl.replace(/^http:/u, "https:") + "). Access for free at openstax.org. Converted from the book's CNXML source to text with LaTeX by lara-bok.";
}

const isString = (v: unknown): v is string => typeof v === "string";

/** Reads an items file; every fault is named. */
export function readItemsFile(text: string, path = "the items file"): SourceItemsFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("lara-bok: " + path + " is not JSON");
  }
  const o = v as Partial<SourceItemsFile> | null;
  const faults: string[] = [];
  if (o === null || typeof o !== "object" || o.format !== ITEMS_FORMAT || o.version !== 1) faults.push('format must be "' + ITEMS_FORMAT + '" and version 1');
  if (!(BOOK_STYLES as readonly unknown[]).includes(o?.style)) faults.push("style must be one of " + BOOK_STYLES.join(", "));
  const s = o?.source as Partial<SourceRecord> | undefined;
  if (s === undefined || ![s.title, s.slug, s.repository, s.commit, s.collection, s.licenceName, s.licenceUrl, s.attribution].every(isString) || !(LICENCES as readonly unknown[]).includes(s.licence))
    faults.push("source needs title, slug, repository, commit, collection, licenceName, licenceUrl, licence and attribution");
  const items = Array.isArray(o?.items) ? o.items : (faults.push("items must be a list"), []);
  items.forEach((it, i) => {
    if (typeof it?.chapter !== "number" || !isString(it.number) || !isString(it.label) || !isString(it.statement) || !(ITEM_KINDS as readonly unknown[]).includes(it.kind))
      faults.push("items[" + i + "] needs chapter, kind, number, label and statement");
  });
  if (faults.length > 0) throw new Error("lara-bok: " + path + ": " + faults.slice(0, 5).join("; ") + (faults.length > 5 ? "; and " + (faults.length - 5) + " more" : ""));
  return o as SourceItemsFile;
}
