/**
 * The Help page's pure parts: its index of made tutorials (read from a WebVTT metadata cue, written by
 * tutorials/manifest.ts indexVtt), where a time falls (chapter, caption, narration clip), the page's addresses, and
 * the words it shows. No DOM here.
 */

export interface HelpChapter {
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly still: string;
  readonly audio: string;
  readonly audioMs: number;
}

export interface HelpMedia {
  readonly id: string;
  readonly durationMs: number;
  readonly length: string;
  readonly voice: string;
  readonly poster: string;
  readonly captions: string;
  readonly video: { readonly src: string; readonly type: string; readonly withNarration: boolean } | null;
  readonly chapters: readonly HelpChapter[];
}

/** Where the made media are; the index is the one file the page reads first. */
export const HELP_MEDIA = "/help/media/";
export const HELP_INDEX = "/help/media/index.vtt";

/** What the page says when no tutorial has been made on this Mac yet. */
export const NOT_MADE = "The videos are not made yet. On your Mac, in Lära's folder, run: bun run tutorials";
export const REBUILDING = "Being rebuilt. Its video comes with the new screen.";

export const SPEEDS: readonly number[] = [0.75, 1, 1.25, 1.5];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const okNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** Only files under the media folder, with plain names: the index cannot point the page anywhere else. */
const okPath = (v: unknown): v is string => typeof v === "string" && v.startsWith(HELP_MEDIA) && /^\/help\/media\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9.-]*\.(webm|mp4|jpg|png|vtt|wav|mp3|m4a)$/.test(v);

function readChapter(v: unknown): HelpChapter | null {
  if (!isObj(v) || typeof v.title !== "string" || !okNum(v.startMs) || !okNum(v.endMs) || !okPath(v.still) || !okPath(v.audio) || !okNum(v.audioMs)) return null;
  return { title: v.title, startMs: v.startMs, endMs: v.endMs, still: v.still, audio: v.audio, audioMs: v.audioMs };
}

function readMedia(v: unknown): HelpMedia | null {
  if (!isObj(v) || typeof v.id !== "string" || !okNum(v.durationMs) || typeof v.length !== "string" || typeof v.voice !== "string" || !okPath(v.poster) || !okPath(v.captions)) return null;
  let video: HelpMedia["video"] = null;
  if (v.video !== null) {
    const x = v.video;
    if (!isObj(x) || !okPath(x.src) || (x.type !== "video/mp4" && x.type !== "video/webm")) return null;
    video = { src: x.src, type: x.type, withNarration: x.withNarration === true };
  }
  if (!Array.isArray(v.chapters) || v.chapters.length === 0) return null;
  const chapters = v.chapters.map(readChapter);
  if (chapters.some((c) => c === null)) return null;
  return { id: v.id, durationMs: v.durationMs, length: v.length, voice: v.voice, poster: v.poster, captions: v.captions, video, chapters: chapters as HelpChapter[] };
}

/** The index's cue text; null when it is not an index. A tutorial that does not read is left out. */
export function parseHelpIndex(text: string): ReadonlyMap<string, HelpMedia> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(value) || value.v !== 1 || !Array.isArray(value.tutorials)) return null;
  const out = new Map<string, HelpMedia>();
  for (const t of value.tutorials) {
    const m = readMedia(t);
    if (m !== null) out.set(m.id, m);
  }
  return out;
}

/** The chapter playing at a time: the last that has started; 0 before the first. */
export function chapterAt(chapters: readonly { readonly startMs: number }[], ms: number): number {
  let at = 0;
  chapters.forEach((c, i) => {
    if (c.startMs <= ms) at = i;
  });
  return at;
}

/** The narration that should sound at a time: its clip and how far in; null in the quiet after a clip ends. */
export function narrationAt(chapters: readonly HelpChapter[], ms: number): { readonly chapter: number; readonly src: string; readonly offsetMs: number } | null {
  const i = chapterAt(chapters, ms);
  const c = chapters[i];
  if (c === undefined || ms < c.startMs) return null;
  const offsetMs = ms - c.startMs;
  return offsetMs < c.audioMs ? { chapter: i, src: c.audio, offsetMs } : null;
}

export interface TimedText {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
}

/** The caption shown at a time, or "" between captions. */
export function captionAt(cues: readonly TimedText[], ms: number): string {
  return cues.find((c) => c.startMs <= ms && ms < c.endMs)?.text ?? "";
}

/** "1:05". */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/** "1 minute 5 seconds", for a screen reader. */
export function lengthWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  const part = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");
  if (m === 0) return part(r, "second");
  return r === 0 ? part(m, "minute") : part(m, "minute") + " " + part(r, "second");
}

export type HelpRoute = { readonly view: "list" } | { readonly view: "watch" | "read"; readonly id: string };

/** "#t=first-page" watches it, "#t=first-page&read" reads it; anything else is the list. */
export function helpRoute(hash: string): HelpRoute {
  const m = /^#t=([a-z0-9][a-z0-9-]*)(&read)?$/.exec(hash);
  if (m === null) return { view: "list" };
  return { view: m[2] === undefined ? "watch" : "read", id: m[1]! };
}

export function helpHash(route: HelpRoute): string {
  return route.view === "list" ? "" : "#t=" + route.id + (route.view === "read" ? "&read" : "");
}

/** A speed's name: "1×", "1.25×". */
export const speedLabel = (s: number): string => String(s) + "×";
