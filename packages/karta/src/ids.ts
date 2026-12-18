import type { Fault, Result } from "./types.ts";

/**
 * Stable ids. The slug keeps letters and digits of any script, lowercased, with accents
 * removed, and joins the words with "-". It never holds "--", so the "--" in a separated id
 * (see allocateIds) cannot clash with any slug.
 */
export function normaliseTitle(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slug === "" ? "untitled" : slug;
}

/** The id of a source from its short name, e.g. "axler-ladr-4". */
export function sourceId(shortName: string): string {
  return normaliseTitle(shortName);
}

export interface IdRequest {
  sourceId: string;
  title: string;
  /**
   * Any text that tells this item apart from another item of the same source whose title
   * normalises the same, for example its span written as "c3-s2-p41". Read only on such a
   * collision, and then required.
   */
  disambiguator?: string;
}

/** The id an item gets when nothing else in its source has its normalised title. */
export function baseId(request: IdRequest): string {
  return `${request.sourceId}/${normaliseTitle(request.title)}`;
}

/**
 * The ids of every item of one extraction run, in the order given. What is promised:
 * - An item's id depends only on its source id, its normalised title and, when another item
 *   of the same source has the same normalised title, its own disambiguator. It never depends
 *   on the order of the items or on a counter, so the same items in any order get the same ids.
 * - Alone in its source with its normalised title, an item gets "<source>/<slug>".
 * - On a collision, every colliding item gets "<source>/<slug>--<h>", where <h> is 8 hex
 *   digits of the FNV-1a hash of its disambiguator. No colliding item keeps the bare base id.
 * Refused, with a fault that names the id: a colliding item has no disambiguator; two
 * colliding items have the same disambiguator; two disambiguators hash the same.
 * Limit: adding a second item with the same title to a later run moves the first item's id
 * from the base id to a separated one.
 */
export function allocateIds(requests: readonly IdRequest[]): Result<string[]> {
  const groups = new Map<string, number[]>();
  requests.forEach((r, i) => {
    const base = baseId(r);
    groups.set(base, [...(groups.get(base) ?? []), i]);
  });
  const ids: string[] = new Array<string>(requests.length);
  const faults: Fault[] = [];
  for (const [base, members] of groups) {
    if (members.length === 1) {
      ids[members[0]!] = base;
      continue;
    }
    const missing = members.filter((i) => (requests[i]!.disambiguator ?? "") === "").length;
    if (missing > 0) {
      // One fault per title group, however many of its items lack a disambiguator.
      const which = missing === 1 ? "one has" : `${missing} have`;
      faults.push({ code: "collision-without-disambiguator", id: base, message: `${base}: ${members.length} items share this title, and ${which} no disambiguator` });
    }
    const byId = new Map<string, string>();
    for (const i of members) {
      const d = requests[i]!.disambiguator;
      if (d === undefined || d === "") continue;
      const id = `${base}--${shortHash(d)}`;
      const seen = byId.get(id);
      if (seen === d) faults.push({ code: "same-disambiguator", id: base, message: `${base}: two items share this title and the same disambiguator` });
      else if (seen !== undefined) faults.push({ code: "hash-collision", id, message: `${id}: two different disambiguators give this id` });
      else byId.set(id, d);
      ids[i] = id;
    }
  }
  if (faults.length === 0) return { ok: true, value: ids };
  // Several items can meet the same fault (three with one disambiguator); each fault is said once.
  const seen = new Set<string>();
  return { ok: false, faults: faults.filter((f) => !seen.has(f.message) && seen.add(f.message) !== undefined) };
}

/** 32-bit FNV-1a over the code points of the text, as 8 hex digits. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (const ch of text) {
    let cp = ch.codePointAt(0)!;
    do {
      h = Math.imul(h ^ (cp & 0xff), 0x01000193);
      cp >>>= 8;
    } while (cp > 0);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
