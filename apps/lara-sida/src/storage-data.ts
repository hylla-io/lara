/**
 * Settings › Storage as plain data: what GET /api/storage says (the Mac's answer, lara-server storage.ts), in plain
 * words. Sizes are in decimal units (1 MB is 1,000,000 bytes), the same as "Keep at most".
 */
import { DEFAULT_INK_CAP, INK_CAPS, type InkCap, type InkOriginal, INK_ORIGINALS } from "./canvas-api.ts";

export const API_STORAGE = "/api/storage";

export interface StorageFacts {
  readonly keptInk: {
    readonly bytes: number;
    readonly pinnedBytes: number;
    readonly sections: number;
    /** Erased ink (undone or rubbed out) kept by the same choices: part of bytes. */
    readonly erasedBytes: number;
    readonly erasedStrokes: number;
    readonly cap: InkCap;
    readonly original: InkOriginal;
    readonly next: { readonly at: number; readonly page: string; readonly title: string } | null;
  };
  readonly notes: { readonly bytes: number; readonly pages: number };
  readonly pictures: { readonly bytes: number };
  readonly previews: { readonly bytes: number };
  readonly explainers: { readonly bytes: number; readonly count: number };
  /** The change log as it was before removed ink was given back, kept a while (lara-server changelog.ts); null for none. */
  readonly backup: { readonly bytes: number; readonly until: number } | null;
  /** With ?original=&cap=: what those choices would remove now (erased: strokes of erased ink). */
  readonly preview: { readonly sections: number; readonly bytes: number; readonly erased: number } | null;
}

const rec = (v: unknown): Record<string, unknown> | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const size = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/** The Mac's answer, read; null when it is not one. */
export function parseStorage(v: unknown): StorageFacts | null {
  const o = rec(v);
  const k = rec(o?.keptInk);
  if (o === undefined || k === undefined) return null;
  const n = rec(k.next);
  const next = n !== undefined && typeof n.at === "number" && typeof n.page === "string" ? { at: n.at, page: n.page, title: typeof n.title === "string" && n.title !== "" ? n.title : n.page } : null;
  const cap = (INK_CAPS as readonly unknown[]).includes(k.cap) ? (k.cap as InkCap) : DEFAULT_INK_CAP;
  const original = (INK_ORIGINALS as readonly unknown[]).includes(k.original) ? (k.original as InkOriginal) : "30d";
  const e = rec(o.explainers);
  return {
    keptInk: { bytes: size(k.bytes), pinnedBytes: size(k.pinnedBytes), sections: size(k.sections), erasedBytes: size(k.erasedBytes), erasedStrokes: size(k.erasedStrokes), cap, original, next },
    notes: { bytes: size(rec(o.notes)?.bytes), pages: size(rec(o.notes)?.pages) },
    pictures: { bytes: size(rec(o.pictures)?.bytes) },
    previews: { bytes: size(rec(o.previews)?.bytes) },
    explainers: { bytes: size(e?.bytes), count: size(e?.count) },
    backup: rec(o.backup) === undefined ? null : { bytes: size(rec(o.backup)?.bytes), until: size(rec(o.backup)?.until) },
    preview: rec(o.preview) === undefined ? null : { sections: size(rec(o.preview)?.sections), bytes: size(rec(o.preview)?.bytes), erased: size(rec(o.preview)?.erased) },
  };
}

const ORIGINAL_DAYS: Record<InkOriginal, number> = { "0d": 0, "1d": 1, "7d": 7, "30d": 30, "90d": 90, "1y": 365, forever: Number.POSITIVE_INFINITY };
const capOf = (c: InkCap): number => (c === "none" ? Number.POSITIVE_INFINITY : c);

/** Whether a choice keeps less original ink than the one before it: a shorter time, or a smaller cap. Then it is asked first. */
export function keepsLess(before: { original?: InkOriginal; cap?: InkCap }, next: { original?: InkOriginal; cap?: InkCap }): boolean {
  if (next.original !== undefined && before.original !== undefined && ORIGINAL_DAYS[next.original] < ORIGINAL_DAYS[before.original]) return true;
  if (next.cap !== undefined && before.cap !== undefined && capOf(next.cap) < capOf(before.cap)) return true;
  return false;
}

/** The question asked before a choice that keeps less: what it removes, from the Mac's preview (null: the Mac did not say). */
export function keepsLessWords(preview: { readonly sections: number; readonly bytes: number; readonly erased?: number } | null): string {
  const after = " It goes from every device a day from now; until then, changing this back keeps it.";
  if (preview === null) return "This may remove kept original ink for good, and Lära on your Mac cannot say how much just now." + after;
  const erased = preview.erased ?? 0;
  if (preview.sections === 0 && erased === 0) return "This removes no kept original ink now; later ink goes sooner.";
  const strokes = erased + (erased === 1 ? " erased stroke" : " erased strokes");
  if (preview.sections === 0) return "This removes " + strokes + " (" + sizeWords(preview.bytes) + ") for good." + after;
  return "This removes the kept original ink of " + preview.sections + (preview.sections === 1 ? " section" : " sections") + (erased > 0 ? " and " + strokes : "") + " (" + sizeWords(preview.bytes) + ") for good." + after;
}

/** Whether a preview says a choice removes nothing now. */
export const removesNothing = (preview: { readonly sections: number; readonly erased?: number }): boolean => preview.sections === 0 && (preview.erased ?? 0) === 0;

/** A size in plain words: "340 KB", "1.4 MB", "12 MB", "1.2 GB". */
export function sizeWords(bytes: number): string {
  const one = (n: number, unit: string): string => (n < 10 ? (Math.round(n * 10) / 10).toString() : Math.round(n).toString()) + " " + unit;
  if (bytes < 1_000_000) return Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1000)) + " KB";
  if (bytes < 1_000_000_000) return one(bytes / 1_000_000, "MB");
  return one(bytes / 1_000_000_000, "GB");
}

/** A stop of "Keep at most" in words: "200 MB", "1 GB", "No limit". */
export function capWords(cap: InkCap): string {
  if (cap === "none") return "No limit";
  return cap >= 1000 ? cap / 1000 + " GB" : cap + " MB";
}

/**
 * What a stop keeps, in pages of writing: a full page of handwriting's original ink is about 1.4 MB (lara-delat
 * BYTES_PER_WRITTEN_PAGE, measured from linje's fixture).
 */
export function capPages(cap: InkCap): string {
  if (cap === "none") return "all of it, as long as your Mac has room";
  const pages = Math.round((cap * 1_000_000) / 1_400_000);
  const rounded = pages >= 1000 ? Math.round(pages / 100) * 100 : pages >= 100 ? Math.round(pages / 10) * 10 : pages;
  return "about " + rounded.toLocaleString("en-US") + " pages of writing";
}

/** Kept ink against the cap: "12 MB of 200 MB", or "12 MB, no limit". */
export function keptWords(k: StorageFacts["keptInk"]): string {
  return sizeWords(k.bytes) + (k.cap === "none" ? ", no limit" : " of " + capWords(k.cap));
}

/** How full the kept ink is, 0 to 100; 0 for no limit. */
export function keptShare(k: StorageFacts["keptInk"]): number {
  if (k.cap === "none") return 0;
  return Math.min(100, Math.round((k.bytes / (k.cap * 1_000_000)) * 100));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;

/** A day in words, near now: "today", "tomorrow", "on 3 January" (the device's own day, by offset minutes). */
export function dayWords(at: number, now: number, offsetMinutes = 0): string {
  const day = (t: number): number => Math.floor((t - offsetMinutes * 60_000) / DAY_MS);
  const d = day(at) - day(now);
  if (d <= 0) return "today";
  if (d === 1) return "tomorrow";
  const date = new Date(at - offsetMinutes * 60_000);
  return "on " + date.getUTCDate() + " " + MONTHS[date.getUTCMonth()];
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A date in words: "3 January". */
function dateWords(at: number): string {
  const d = new Date(at);
  return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
}

/** One line under the kept ink: what is kept and when the next goes. */
export function keptLine(k: StorageFacts["keptInk"], now: number, offsetMinutes = 0): string {
  const erased = k.erasedStrokes > 0 ? k.erasedStrokes + (k.erasedStrokes === 1 ? " erased stroke" : " erased strokes") : "";
  if (k.sections === 0 && erased === "") return "No original ink is kept now: converted sections keep it only until it is due to go.";
  const next0 = k.next !== null ? " The next goes " + dayWords(k.next.at, now, offsetMinutes) + ", from " + k.next.title + "." : "";
  if (k.sections === 0) return capital(erased) + ", kept out of sight." + next0;
  const of = k.sections + (k.sections === 1 ? " converted section" : " converted sections") + (erased !== "" ? " and " + erased : "");
  const pinned = k.pinnedBytes > 0 ? " " + sizeWords(k.pinnedBytes) + " of it you keep with Keep this ink; that never goes." : "";
  const next = k.next !== null ? " The next goes " + dayWords(k.next.at, now, offsetMinutes) + ", from " + k.next.title + "." : k.original === "forever" ? " Nothing goes by time; past Keep at most, the oldest goes first." : "";
  return "The original ink of " + of + ", kept out of sight." + pinned + next;
}

/** The other things kept, each with what it is. */
export function storageRows(f: StorageFacts): { readonly id: string; readonly title: string; readonly size: string; readonly note: string }[] {
  const plural = (n: number, one: string, many: string): string => n + " " + (n === 1 ? one : many);
  return [
    { id: "notes", title: "Notes", size: sizeWords(f.notes.bytes), note: "Everything written on " + plural(f.notes.pages, "page", "pages") + ", with what it was turned into; the kept ink is part of it." },
    { id: "pictures", title: "Pictures", size: sizeWords(f.pictures.bytes), note: "Sections kept as pictures." },
    { id: "previews", title: "Previews", size: sizeWords(f.previews.bytes), note: "The small pictures of your notes in the Library." },
    { id: "explainers", title: "Explainers", size: sizeWords(f.explainers.bytes), note: plural(f.explainers.count, "explainer", "explainers") + " the tutor made for you." },
    ...(f.backup !== null ? [{ id: "backup", title: "Earlier notes", size: sizeWords(f.backup.bytes), note: "Your notes as they were before removed ink was given back to the disk, kept until " + dateWords(f.backup.until) + " in case it was removed by mistake." }] : []),
  ];
}
