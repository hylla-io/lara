/**
 * Tweaks: a small, closed vocabulary of changes a person can ask for in plain words ("the a is too
 * round", "more space between words"), for one letter or for the whole hand. Each tweak is a named
 * direction and a number of small steps (-3 to 3), so an agent reading the person's words can only
 * move the hand a bounded way, and the same words always mean the same change. A tweak becomes
 * handstil Adjustments (adjust.ts), so it is checked, applied and undone like any other.
 *
 * Also here: patching a fitted shape by hand, rubbing out part of it and drawing that part again.
 */
import { type Adjustment, readSetting, SETTINGS, type SettingId } from "./adjust.ts";
import { type Glyph, type GlyphPath, type Hand, HandError } from "./form.ts";
import { validateGlyph } from "./validate.ts";
import { glyphsFor } from "./write.ts";

export const GLYPH_TWEAKS = ["rounder", "wider", "taller", "tail", "slant", "raise", "space-after", "vary"] as const;
export const HAND_TWEAKS = ["letter-gap", "word-gap", "size", "hand-slant", "drift", "jitter", "line-height"] as const;
export type GlyphTweak = (typeof GLYPH_TWEAKS)[number];
export type HandTweak = (typeof HAND_TWEAKS)[number];
export type TweakName = GlyphTweak | HandTweak;

/** One tweak: a letter's key (null for the whole hand), its name, and signed steps. */
export interface Tweak {
  readonly glyph: string | null;
  readonly tweak: TweakName;
  readonly steps: number;
}

export const MAX_TWEAKS = 8;
export const MAX_STEPS = 3;

/** What one step up and one step down mean, in words, for the person and for the agent. */
export const TWEAK_WORDS: Readonly<Record<TweakName, { readonly up: string; readonly down: string; readonly about: string }>> = {
  rounder: { up: "rounder", down: "flatter", about: "how round the letter's curves are" },
  wider: { up: "wider", down: "narrower", about: "the letter's width" },
  taller: { up: "taller", down: "shorter", about: "the letter's height above the baseline" },
  tail: { up: "longer tail", down: "shorter tail", about: "the part below the baseline, as in g, j, p, q, y" },
  slant: { up: "leans forward more", down: "leans back more", about: "this letter's lean" },
  raise: { up: "sits higher", down: "sits lower", about: "where the letter sits on the line" },
  "space-after": { up: "more space after it", down: "less space after it", about: "the space after this letter" },
  vary: { up: "varies more", down: "varies less", about: "how much each copy of the letter differs" },
  "letter-gap": { up: "more space between letters", down: "less space between letters", about: "space between the letters of a word" },
  "word-gap": { up: "more space between words", down: "less space between words", about: "space between words" },
  size: { up: "larger", down: "smaller", about: "the size of the writing" },
  "hand-slant": { up: "leans forward more", down: "leans back more", about: "the lean of all the writing" },
  drift: { up: "drifts more off the line", down: "keeps to the line more", about: "how much the writing wanders up and down" },
  jitter: { up: "looser", down: "neater", about: "how much every letter varies" },
  "line-height": { up: "lines further apart", down: "lines closer together", about: "space between lines" },
};

const isGlyphTweak = (t: string): t is GlyphTweak => (GLYPH_TWEAKS as readonly string[]).includes(t);
const isHandTweak = (t: string): t is HandTweak => (HAND_TWEAKS as readonly string[]).includes(t);

/** The schema an agent answers in: at most eight tweaks and two or three plain sentences. */
export const TWEAK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tweaks", "explain"],
  properties: {
    explain: { type: "string" },
    tweaks: {
      type: "array",
      maxItems: MAX_TWEAKS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["glyph", "tweak", "steps"],
        properties: {
          glyph: { type: ["string", "null"] },
          tweak: { type: "string", enum: [...GLYPH_TWEAKS, ...HAND_TWEAKS] },
          steps: { type: "integer", minimum: -MAX_STEPS, maximum: MAX_STEPS },
        },
      },
    },
  },
} as const;

/** A tweak in words: "a: rounder, 2 steps" or "more space between words". */
export function tweakWords(t: Tweak): string {
  const w = TWEAK_WORDS[t.tweak];
  const dir = t.steps > 0 ? w.up : w.down;
  const n = Math.abs(t.steps);
  const how = n === 1 ? "" : n === 2 ? ", more" : ", much more";
  return (t.glyph === null ? "" : t.glyph + ": ") + dir + how;
}

/** Problems with a list of tweaks for this hand; empty when it can be applied. */
export function checkTweaks(hand: Hand, tweaks: unknown): string[] {
  if (!Array.isArray(tweaks)) return ["tweaks must be a list"];
  if (tweaks.length > MAX_TWEAKS) return ["at most " + MAX_TWEAKS + " tweaks"];
  const problems: string[] = [];
  tweaks.forEach((t: unknown, i) => {
    const at = "tweaks[" + i + "]";
    if (typeof t !== "object" || t === null) return problems.push(at + " must be an object");
    const o = t as Record<string, unknown>;
    if (typeof o.tweak !== "string" || !(isGlyphTweak(o.tweak) || isHandTweak(o.tweak))) return problems.push(at + ".tweak must be one of " + [...GLYPH_TWEAKS, ...HAND_TWEAKS].join(", "));
    if (typeof o.steps !== "number" || !Number.isInteger(o.steps) || o.steps === 0 || Math.abs(o.steps) > MAX_STEPS) return problems.push(at + ".steps must be a whole number from -3 to 3, not 0");
    if (isHandTweak(o.tweak)) {
      if (o.glyph !== null && o.glyph !== undefined) problems.push(at + ": " + o.tweak + " is for the whole hand; give glyph null");
      return;
    }
    if (typeof o.glyph !== "string" || o.glyph === "") return problems.push(at + ": " + o.tweak + " needs the letter's key in glyph");
    if (!glyphsFor(hand, o.glyph)) problems.push(at + ': the hand has no letter "' + o.glyph.slice(0, 16) + '"');
    return;
  });
  return problems;
}

const SETTING_OF: Readonly<Record<HandTweak, { readonly id: SettingId; readonly step: number }>> = {
  "letter-gap": { id: "letterGap", step: 0.015 },
  "word-gap": { id: "wordGap", step: 0.04 },
  size: { id: "size", step: 4 },
  "hand-slant": { id: "slant", step: 1.5 },
  drift: { id: "baselineWander", step: 0.004 },
  jitter: { id: "jitterScale", step: 0.15 },
  "line-height": { id: "lineHeight", step: 0.1 },
};

const round = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;

/**
 * The tweaks as handstil Adjustments. A hand setting is moved only as far as its range allows; a
 * tweak already at its limit gives nothing. Throws HandError when `checkTweaks` finds a problem.
 */
export function tweakAdjustments(hand: Hand, tweaks: readonly Tweak[]): Adjustment[] {
  const problems = checkTweaks(hand, tweaks);
  if (problems.length > 0) throw new HandError({ path: "tweaks", problem: problems.join("; ") });
  const out: Adjustment[] = [];
  const moved = new Map<SettingId, number>();
  for (const t of tweaks) {
    const s = t.steps;
    if (isHandTweak(t.tweak)) {
      const { id, step } = SETTING_OF[t.tweak];
      const spec = SETTINGS.find((x) => x.id === id)!;
      const now = moved.get(id) ?? readSetting(hand, id);
      const next = Math.min(spec.max, Math.max(spec.min, now + s * step));
      const change = round(next - now);
      if (change !== 0) {
        out.push({ setting: id, change });
        moved.set(id, now + change);
      }
      continue;
    }
    const glyph = glyphsFor(hand, t.glyph!)!.key;
    switch (t.tweak) {
      case "rounder":
        out.push({ glyph, setting: "bend", change: round(0.15 * s), region: { name: "whole" } });
        break;
      case "wider":
        out.push({ glyph, setting: "width", change: round(1 + 0.08 * s) });
        break;
      case "taller":
        out.push({ glyph, setting: "height", change: round(1 + 0.08 * s) });
        break;
      case "tail":
        out.push({ glyph, setting: "tail", change: round(1 + 0.1 * s) });
        break;
      case "slant":
        out.push({ glyph, setting: "slant", change: 2 * s });
        break;
      case "raise":
        out.push({ glyph, setting: "raise", change: round(0.02 * s) });
        break;
      case "space-after":
        out.push({ glyph, setting: "advance", change: round(0.02 * s) });
        break;
      case "vary":
        out.push({ glyph, setting: "spread", change: round(1 + 0.15 * s) });
        break;
    }
  }
  return out;
}

/** A spot rubbed out of a shape, in em. */
export interface RubOut {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/**
 * The glyph with the rubbed-out spots taken out of its paths (a path cut in two where a spot
 * crosses it) and the redrawn paths added, in pen order after the rest. Spread and shape modes no
 * longer match the points, so modes go; the joins follow the new first and last points.
 */
export function patchGlyph(glyph: Glyph, rubbed: readonly RubOut[], drawn: readonly GlyphPath[]): Glyph {
  const gone = (q: { x: number; y: number }): boolean => rubbed.some((r) => Math.hypot(q.x - r.x, q.y - r.y) <= r.r);
  const kept: GlyphPath[] = [];
  for (const path of glyph.paths) {
    let run: GlyphPath[number][] = [];
    for (const q of path) {
      if (gone(q)) {
        if (run.length >= 2) kept.push(run);
        run = [];
      } else run.push(q);
    }
    if (run.length >= 2 || (path.length === 1 && run.length === 1)) kept.push(run);
  }
  const paths = [...kept, ...drawn.filter((p) => p.length > 0)];
  if (paths.length === 0) throw new HandError({ path: "patch", problem: "nothing is left of the letter; draw it again first" });
  const { modes: _modes, entry: _entry, exit: _exit, ...rest } = glyph;
  const first = paths[0]![0]!;
  const lastPath = paths[paths.length - 1]!;
  const last = lastPath[lastPath.length - 1]!;
  const joins = glyph.entry !== undefined && glyph.exit !== undefined ? { entry: { x: first.x, y: first.y }, exit: { x: last.x, y: last.y } } : {};
  return validateGlyph({ ...rest, paths, ...joins }, "patch");
}
