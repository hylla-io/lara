/**
 * The pure parts of a tutorial's timeline: how long a narration takes when it is only estimated, how long a step is held
 * so its narration is heard to the end, chapters, captions as WebVTT, and the hash that says whether made media are
 * still the media of the script. No clock, no file, no browser here.
 */

/** The owner's speaking pace for the silent fake narration: about 165 words a minute. */
export const WORDS_PER_MINUTE = 165;

/** A short quiet after each step's narration, so one sentence never runs into the next step's first. */
export const STEP_GAP_MS = 600;

/** The shortest a sentence is held, however few its words. */
export const MIN_SENTENCE_MS = 900;

/** Words as a reader counts them: runs of letters or digits, so "2x" is one and "—" is none. */
export function wordsIn(text: string): number {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) ?? []).length;
}

/** How long a sentence takes to say at a pace, in whole milliseconds; never under MIN_SENTENCE_MS. */
export function estimateMs(text: string, wpm = WORDS_PER_MINUTE): number {
  if (!(wpm > 0)) throw new Error("tutorials: the pace must be above 0 words a minute");
  return Math.max(MIN_SENTENCE_MS, Math.round((wordsIn(text) * 60_000) / wpm));
}

/** A narration cut into sentences at ".", "!" or "?" followed by a space; each keeps its mark. */
export function sentencesOf(say: string): string[] {
  return say
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

export interface Pace {
  /** How long to wait after the step's actions, so the narration ends and the quiet after it passes. */
  readonly waitMs: number;
  /** The whole step: its actions and the wait. */
  readonly slotMs: number;
}

/**
 * A step lasts at least its narration and the gap after it, and its actions at least as long as they take; a hold
 * the script asks for comes on top, to let a result be seen.
 */
export function paceStep(o: { readonly narrationMs: number; readonly actionMs: number; readonly holdMs?: number; readonly gapMs?: number }): Pace {
  const gap = o.gapMs ?? STEP_GAP_MS;
  const hold = Math.max(0, o.holdMs ?? 0);
  const action = Math.max(0, o.actionMs);
  const waitMs = Math.max(0, o.narrationMs + gap - action) + hold;
  return { waitMs, slotMs: action + waitMs };
}

export interface Span {
  readonly startMs: number;
  readonly endMs: number;
}

/** One step as it went in the recording: when it started and ended, and its sentences' lengths in its narration. */
export interface StepTiming extends Span {
  readonly say: string;
  /** Each sentence's length in the step's narration audio, in order; the narration starts with the step. */
  readonly sentenceMs: readonly number[];
}

export interface Cue extends Span {
  readonly text: string;
}

/** Captions: each sentence from where it starts in its step's narration, to its end. */
export function captionCues(steps: readonly StepTiming[]): Cue[] {
  const out: Cue[] = [];
  for (const s of steps) {
    const sentences = sentencesOf(s.say);
    if (sentences.length !== s.sentenceMs.length) throw new Error("tutorials: a step has " + sentences.length + " sentences and " + s.sentenceMs.length + " lengths");
    let at = s.startMs;
    sentences.forEach((text, i) => {
      const end = Math.min(at + s.sentenceMs[i]!, s.endMs);
      out.push({ startMs: at, endMs: Math.max(end, at + 1), text });
      at = end;
    });
  }
  return out;
}

/** A chapter's name: the step's first sentence, without its end mark, cut at a word near 60 characters. */
export function chapterTitle(say: string): string {
  const first = (sentencesOf(say)[0] ?? say).replace(/[.!?]$/, "");
  if (first.length <= 60) return first;
  const cut = first.slice(0, 60);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 30)) + "…";
}

/** A WebVTT time: hours, minutes, seconds and milliseconds. */
export function vttTime(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const f = t % 1000;
  const two = (n: number) => String(n).padStart(2, "0");
  return two(h) + ":" + two(m) + ":" + two(s) + "." + String(f).padStart(3, "0");
}

/** A cue's text may not hold a blank line or "-->"; both are made safe. */
function cueText(text: string): string {
  return text.replace(/-->/g, "→").replace(/\n\s*\n/g, "\n").trim();
}

/** A WebVTT file of the cues, in time order, each numbered. */
export function toVtt(cues: readonly Cue[]): string {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  const parts = sorted.map((c, i) => String(i + 1) + "\n" + vttTime(c.startMs) + " --> " + vttTime(c.endMs) + "\n" + cueText(c.text));
  return "WEBVTT\n\n" + parts.join("\n\n") + "\n";
}

/** Reads the cues back from WebVTT written by toVtt (and any plain WebVTT with numbered or unnumbered cues). */
export function parseVtt(text: string): Cue[] {
  if (!text.startsWith("WEBVTT")) throw new Error("tutorials: not WebVTT");
  const time = (t: string): number => {
    const m = /^(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})$/.exec(t.trim());
    if (m === null) throw new Error("tutorials: a bad WebVTT time " + JSON.stringify(t));
    return Number(m[1] ?? 0) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1000 + Number(m[4]);
  };
  const out: Cue[] = [];
  for (const block of text.replace(/\r\n/g, "\n").split(/\n\n+/).slice(1)) {
    const lines = block.split("\n").filter((l) => l !== "");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [a, b] = lines[at]!.split("-->");
    out.push({ startMs: time(a ?? ""), endMs: time((b ?? "").trim().split(/\s+/)[0] ?? ""), text: lines.slice(at + 1).join("\n") });
  }
  return out;
}

/** "1:05" for 65 seconds; for a person, never for a file. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/** SHA-256 in hex of the script's own text and its narration: no date, no commit, no version. */
export function contentHash(scriptText: string, narration: readonly string[]): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(JSON.stringify({ v: 1, script: scriptText.replace(/\r\n/g, "\n"), narration }));
  return hasher.digest("hex");
}
