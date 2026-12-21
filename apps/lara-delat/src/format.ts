/**
 * The number of the form Lära's notes are in, so an older Lära never writes over newer notes.
 *
 * - 1: every log before notes could be deleted for good; it carries no mark.
 * - 2: page.purge, project.purge and their stubs (purge.ts).
 *
 * The log carries the number as one entry, kind "log.format", payload { v: 1, format }, written by the Mac alone in the
 * same write as the first entry only that form has. It reaches every device by /sync/pull, as any entry does: the bodies
 * of /sync/ are read by the host with no room for another field. A client says the number it knows in the Accept header
 * of its /api/ calls (ACCEPT_FORMAT), the one header a page inside Zephium can send with words of its own.
 *
 * Whoever meets a higher number than it knows writes nothing and says OLDER_WORDS; ink alone is still kept on the device,
 * and inside ro that is the log, so every form takes a plain stroke.add, stroke.hide and stroke.show from an older Lära.
 * A Lära from before this file cannot:
 * the Mac refuses such a client's writes for a note deleted for good itself (lara-server index.ts, sync.ts).
 *
 * Pure.
 */
import { type Entry, isRecord, type Json } from "./entry.ts";

/** The form this Lära knows and writes. */
export const LARA_FORMAT = 2;
export const KIND_LOG_FORMAT = "log.format";
/** Said by a Lära that meets notes in a newer form than it knows. */
export const OLDER_WORDS = "This Lära is older than your notes. Update it.";
/** Said to a client from before the numbers, for anything it sends for a note deleted for good. */
export const OLD_CLIENT_WORDS = "This note was deleted for good. What was just sent is not shown; your Mac keeps it for 30 days. This Lära is older than your notes. Update it.";
/** The Accept header of this Lära's /api/ calls. */
export const ACCEPT_FORMAT = "application/json;lara-format=" + LARA_FORMAT;
/** The header of the Mac's /api/ answers that names the log's number, for a browser page. */
export const HEADER_FORMAT = "Lara-Format";

/** The number a log.format entry carries; null for any other entry, or one that does not read. */
export function formatOf(kind: string, payload: unknown): number | null {
  if (kind !== KIND_LOG_FORMAT || !isRecord(payload)) return null;
  const n = payload.format;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** The number of a log: the highest any of its marks carries, 1 with none. */
export function formatOfEntries(entries: Iterable<Pick<Entry, "kind" | "payload">>): number {
  let top = 1;
  for (const e of entries) top = Math.max(top, formatOf(e.kind, e.payload) ?? 1);
  return top;
}

export const formatPayload = (format = LARA_FORMAT): Json => ({ v: 1, format });

/** The number a client says in its Accept header; null for one that says none. */
export function acceptedFormat(accept: string | null): number | null {
  const m = /;\s*lara-format=(\d{1,6})(?:\s*[;,]|\s*$)/.exec(accept ?? "");
  return m === null || Number(m[1]) < 1 ? null : Number(m[1]);
}

/** A write refused because the notes are in a newer form than this Lära knows; the server answers 409 "older". */
export class OlderLaraError extends Error {
  override name = "OlderLaraError";
  constructor() {
    super(OLDER_WORDS);
  }
}
