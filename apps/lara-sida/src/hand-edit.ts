/**
 * Tweaking a fitted hand by hand and by words, as plain data: a slider or a tweak becomes handstil
 * Adjustments on the hand, a rubbed-out and redrawn part becomes a patch, and every one of them is
 * also kept in the walk record (walk.patches for a letter, walk.handEdits for the whole hand), so
 * the next fit of the same letter honours it. Each change hands back what undoes it exactly: the
 * hand and the record as they were.
 */
import { type Adjustment, applyAdjustments, type GlyphPath, type Hand, patchGlyph, type RubOut, type Tweak, tweakAdjustments } from "handstil";
import type { TrainerState } from "handstil/trainer";
import type { Patch, WalkRecord } from "./hand-walk.ts";

export interface Snapshot {
  readonly hand: Hand;
  readonly walk: WalkRecord;
}

export interface Edited {
  readonly state: TrainerState;
  readonly walk: WalkRecord;
  /** Put back to undo this change. */
  readonly undo: Snapshot;
}

const withHand = (state: TrainerState, hand: Hand): TrainerState => ({ ...state, hand });
const addPatch = (walk: WalkRecord, key: string, p: Patch): WalkRecord => ({ ...walk, patches: { ...walk.patches, [key]: [...(walk.patches[key] ?? []), p] } });

/** Adjustments on the hand, each kept in the record: a letter's in its patches, the hand's as edits. Throws HandError when one does not apply. */
export function adjust(state: TrainerState, walk: WalkRecord, adjustments: readonly Adjustment[]): Edited {
  const undo = { hand: state.hand, walk };
  const done = applyAdjustments(state.hand, adjustments);
  let w = walk;
  for (const a of adjustments) {
    if (a.glyph !== undefined) {
      const { glyph, ...rest } = a;
      w = addPatch(w, glyph, { adjust: rest });
    } else w = { ...w, handEdits: [...w.handEdits, { setting: a.setting, change: a.change }] };
  }
  return { state: withHand(state, done.hand), walk: w, undo };
}

/** Tweaks (by words or a button) as Adjustments, kept and undone like the rest. */
export function applyTweaks(state: TrainerState, walk: WalkRecord, tweaks: readonly Tweak[]): Edited {
  return adjust(state, walk, tweakAdjustments(state.hand, tweaks));
}

/** Rubbed-out spots and a redrawn part, in em, on every variant of the letter. Throws HandError when nothing would be left. */
export function patch(state: TrainerState, walk: WalkRecord, key: string, rubbed: readonly RubOut[], drawn: readonly GlyphPath[]): Edited {
  const glyphs = state.hand.glyphs[key];
  if (!glyphs) return { state, walk, undo: { hand: state.hand, walk } };
  const next = glyphs.map((g) => patchGlyph(g, rubbed, drawn));
  return { state: withHand(state, { ...state.hand, glyphs: { ...state.hand.glyphs, [key]: next } }), walk: addPatch(walk, key, { rubbed, drawn }), undo: { hand: state.hand, walk } };
}

export function undo(state: TrainerState, snap: Snapshot): { state: TrainerState; walk: WalkRecord } {
  return { state: withHand(state, snap.hand), walk: snap.walk };
}

/** The three plain sliders of a letter: lean in degrees, roundness (a share of the bow), size (a factor). */
export interface Sliders {
  readonly slant: number;
  readonly round: number;
  readonly size: number;
}

export const SLIDERS = {
  slant: { min: -15, max: 15, step: 1 },
  round: { min: -0.6, max: 0.6, step: 0.05 },
  size: { min: 0.7, max: 1.4, step: 0.05 },
} as const;

/** Where a letter's sliders stand: the sum of its slider changes so far. */
export function sliders(walk: WalkRecord, key: string): Sliders {
  let slant = 0;
  let round = 0;
  let size = 1;
  for (const p of walk.patches[key] ?? []) {
    if (!("adjust" in p)) continue;
    if (p.adjust.setting === "slant") slant += p.adjust.change;
    else if (p.adjust.setting === "bend" && p.adjust.region?.name === "whole") round += p.adjust.change;
    else if (p.adjust.setting === "width") size *= p.adjust.change;
  }
  const r = (v: number): number => Math.round(v * 1000) / 1000 + 0;
  return { slant: r(slant), round: r(round), size: r(size) };
}

/** The adjustments that move one slider from where it stands to `value`. */
export function sliderMove(walk: WalkRecord, key: string, which: keyof Sliders, value: number): Adjustment[] {
  const now = sliders(walk, key);
  const lim = SLIDERS[which];
  const v = Math.min(lim.max, Math.max(lim.min, value));
  if (which === "slant") return v === now.slant ? [] : [{ glyph: key, setting: "slant", change: Math.round((v - now.slant) * 1000) / 1000 }];
  if (which === "round") {
    const d = Math.round((v - now.round) * 1000) / 1000;
    return d === 0 ? [] : [{ glyph: key, setting: "bend", change: d, region: { name: "whole" } }];
  }
  const k = Math.round((v / now.size) * 1e4) / 1e4;
  return k === 1 ? [] : [{ glyph: key, setting: "width", change: k }, { glyph: key, setting: "height", change: k }, { glyph: key, setting: "tail", change: k }];
}
