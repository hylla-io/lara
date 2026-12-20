/**
 * The course's rule for held joins (library-rules.ts): a held "same" verdict between two books is
 * accepted when the two concepts have the same name and kind and their definitions share a term
 * that carries mathematics, or both books' tracks are in one family of subjects. No call: the
 * rule reads the library and the course's tracks only.
 */
import type { Concept } from "karta";
import { type JoinDecision } from "../library.ts";
import type { MergeOptions } from "../library-merge.ts";
import { sameByRule } from "../library-rules.ts";
import type { TrackSpec } from "./curriculum.ts";

/**
 * Families of tracks whose books mean the same by the same name: the calculus line with real
 * analysis and differential equations; proof writing with the algebras. A track in none (applied
 * mathematics, the fun tracks) shares a family with no other.
 */
export const TRACK_FAMILIES: readonly (readonly string[])[] = [
  ["precalculus", "trigonometry", "calculus-1", "calculus-2", "calculus-3", "differential-equations", "real-analysis"],
  ["proof-writing", "linear-algebra", "abstract-algebra"],
];

/** The track of each book: the one course.json names, else the first teaching track whose words name the book's title. */
export function bookTrackOf(tracks: readonly TrackSpec[], titles: ReadonlyMap<string, string>, bookTracks: ReadonlyMap<string, string> = new Map()): (book: string) => string | undefined {
  const teaching = tracks.filter((t) => t.sets === undefined);
  return (book) => {
    const named = bookTracks.get(book);
    if (named !== undefined && teaching.some((t) => t.id === named)) return named;
    const title = titles.get(book) ?? book;
    return teaching.find((t) => t.books !== undefined && new RegExp(t.books, "iu").test(title))?.id;
  };
}

/** The merge option of the course: the rule, with the families read from the course's tracks. */
export function heldJoinRule(tracks: readonly TrackSpec[], titles: ReadonlyMap<string, string>, bookTracks?: ReadonlyMap<string, string>): Required<MergeOptions> {
  const trackOf = bookTrackOf(tracks, titles, bookTracks);
  const family = (book: string): number => {
    const t = trackOf(book);
    return t === undefined ? -1 : TRACK_FAMILIES.findIndex((f) => f.includes(t));
  };
  const sameFamily = (a: string, b: string): boolean => family(a) >= 0 && family(a) === family(b);
  return {
    acceptHeld: (_d: JoinDecision, a: { book: string; concept: Concept }, b: { book: string; concept: Concept }) => sameByRule(a.concept, a.book, b.concept, b.book, sameFamily),
  };
}
