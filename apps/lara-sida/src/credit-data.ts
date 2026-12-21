/**
 * The credit a book's text carries on a page, in words: one quiet line ("From Precalculus 2e · OpenStax · CC BY-NC-SA
 * 4.0") and, opened on request, the full attribution with its links and what was changed. Every place that shows
 * course text from a book uses these words (credit-view.ts draws them). Nothing not recorded is said: an unknown
 * licence reads "Licence not recorded". Pure.
 */
import type { CreditView } from "lara-delat";

/**
 * What the text on the page is, made from the book:
 * - summary: a concept's gist and summary, written by Lära from the book;
 * - based: a problem Lära wrote from the book's exercise;
 * - quoted: a problem in the book's own words;
 * - pointer: a tutor's pointer to a place in the book;
 * - explainer: an explainer made from the book's ideas.
 */
export type CreditUse = "summary" | "based" | "quoted" | "pointer" | "explainer";

/** One piece of an opened credit: words, or a link out (opened in a new tab). */
export type CreditPiece = { readonly text: string } | { readonly text: string; readonly href: string; readonly label: string };

const SHORT: Readonly<Record<string, string>> = {
  "cc-by": "CC BY", "cc-by-sa": "CC BY-SA", "cc-by-nc": "CC BY-NC", "cc-by-nc-sa": "CC BY-NC-SA", "public-domain": "Public domain",
};
export const NOT_RECORDED = "Licence not recorded";

/** "CC BY-NC-SA 4.0" (the version read from the licence's address), "Public domain", or "Licence not recorded". */
export function licenceLabel(c: Pick<CreditView, "licence" | "licenceUrl">): string {
  const short = SHORT[c.licence];
  if (short === undefined) return NOT_RECORDED;
  const version = c.licenceUrl === null ? null : /\/(\d+\.\d+)(?:\/|$)/u.exec(c.licenceUrl)?.[1] ?? null;
  return version !== null && c.licence !== "public-domain" ? short + " " + version : short;
}

/** "A. Author and B. Author", "A. Author, B. Author and C. Author"; the first two and "others" past three. */
export function authorsWords(authors: readonly string[]): string {
  const a = authors.map((x) => x.trim()).filter((x) => x !== "");
  if (a.length === 0) return "";
  if (a.length > 3) return a[0] + ", " + a[1] + " and others";
  return a.length === 1 ? a[0]! : a.slice(0, -1).join(", ") + " and " + a.at(-1);
}

const uniq = (xs: readonly string[]): string[] => [...new Set(xs.filter((x) => x !== ""))];

/** "Precalculus 2e", "Precalculus 2e and Calculus Volume 1", or "3 books". */
function titlesWords(cs: readonly CreditView[]): string {
  const t = uniq(cs.map((c) => c.title));
  return t.length <= 2 ? t.join(" and ") : t.length + " books";
}

const LEADS: Readonly<Record<CreditUse, string>> = { summary: "From", based: "Based on", quoted: "From", pointer: "From", explainer: "From" };

/**
 * The one quiet line: "From Precalculus 2e · OpenStax · CC BY-NC-SA 4.0"; a problem's says its place in the book
 * ("Based on Precalculus 2e, section 1.1 · …"). Several books share one line, their authors and licences said once.
 */
export function creditLine(cs: readonly CreditView[], use: CreditUse, where: string | null = null): string {
  if (cs.length === 0) return "";
  const who = uniq(cs.map((c) => authorsWords(c.authors)));
  const licences = uniq(cs.map(licenceLabel));
  const place = where !== null && where.trim() !== "" && cs.length === 1 ? ", " + where.trim() : "";
  return [LEADS[use] + " " + titlesWords(cs) + place, who.length <= 2 ? who.join(", ") : "", licences.join(", ")].filter((x) => x !== "").join(" · ");
}

/** A link's host for its words: "openstax.org"; the address itself when it does not read. */
export function hostWords(href: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:www\.)?([^/?#:]+)/iu.exec(href);
  return m?.[1] ?? href;
}

/** Only web addresses are links; anything else is said as words. */
const isWeb = (href: string | null): href is string => href !== null && /^https?:\/\//iu.test(href);

const WHAT: Readonly<Record<CreditUse, string>> = {
  summary: "Summary written by Lära from",
  based: "Problem written by Lära, based on",
  quoted: "From",
  pointer: "In",
  explainer: "Explainer made by Lära from what is said in",
};
const CHANGES: Readonly<Record<CreditUse, string | null>> = {
  summary: "Changes: reworded.", based: "Changes: reworded.", quoted: null, pointer: null, explainer: "Changes: reworded.",
};

/**
 * One book's full attribution, opened on request: title, place, authors and publisher; the licence, linked when its
 * address is recorded; what was changed; and the book's own address. A licence not recorded says so.
 */
export function creditPieces(c: CreditView, use: CreditUse, where: string | null = null): CreditPiece[] {
  const who = authorsWords(c.authors);
  const publisher = c.publisher !== null && c.publisher !== who ? " (" + c.publisher + ")" : "";
  const place = where !== null && where.trim() !== "" ? ", " + where.trim() : "";
  const out: CreditPiece[] = [{ text: WHAT[use] + " " + c.title + place + (who !== "" ? " by " + who : "") + publisher + ". " }];
  const label = licenceLabel(c);
  if (label === NOT_RECORDED) out.push({ text: NOT_RECORDED + ". " });
  else if (c.licence === "public-domain") out.push({ text: "Public domain. " });
  else {
    const name = c.licenceName ?? label;
    out.push({ text: "Licence: " });
    out.push(isWeb(c.licenceUrl) ? { text: name, href: c.licenceUrl, label: name + " (opens in a new tab)" } : { text: name });
    out.push({ text: ". " });
  }
  const changes = use === "quoted" ? "Changes: " + (c.changes ?? "converted to text with LaTeX.") : CHANGES[use];
  if (changes !== null) out.push({ text: changes.replace(/\.?$/u, ".") + " " });
  if (isWeb(c.url)) {
    const host = hostWords(c.url);
    out.push({ text: "The book: " }, { text: host, href: c.url, label: c.title + " at " + host + " (opens in a new tab)" }, { text: "." });
  }
  // Pieces end without a trailing space.
  const last = out.at(-1)!;
  if (!("href" in last)) out[out.length - 1] = { text: last.text.trimEnd() };
  return out;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
/** Credits the server sent, each checked; one that does not read is left out. */
export function asCredits(v: unknown): CreditView[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    if (typeof c !== "object" || c === null) return [];
    const o = c as Record<string, unknown>;
    if (typeof o.book !== "string" || typeof o.title !== "string" || typeof o.licence !== "string" || !Array.isArray(o.authors)) return [];
    return [{
      book: o.book, title: o.title, authors: o.authors.filter((a): a is string => typeof a === "string"), licence: o.licence, publisher: str(o.publisher),
      licenceName: str(o.licenceName), licenceUrl: str(o.licenceUrl), url: str(o.url), changes: str(o.changes),
    }];
  });
}

/** Of these credits, the ones whose books are not credited on the screen yet; those are then marked as credited. */
export function notYetCredited(cs: readonly CreditView[], credited: Set<string>): CreditView[] {
  const out = cs.filter((c) => !credited.has(c.book));
  for (const c of out) credited.add(c.book);
  return out;
}

/** The credits worth showing: one per book, in the order given. */
export function distinctCredits(cs: readonly (CreditView | undefined | null)[]): CreditView[] {
  const seen = new Set<string>();
  const out: CreditView[] = [];
  for (const c of cs) if (c && !seen.has(c.book)) (seen.add(c.book), out.push(c));
  return out;
}
