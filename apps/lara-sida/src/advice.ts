/**
 * An agent's proposed adjustments to the hand, as plain data: each in plain words, whether it can
 * apply, a before and after preview, and the person's choice. Only accepted ones change the
 * hand, one at a time, and the last accepted can be taken back once.
 */
import {
  type Adjustment,
  applyAdjustments,
  checkAdjustments,
  GLYPH_CHANGES,
  type GlyphChangeSpec,
  type Hand,
  readSetting,
  readVariation,
  type SettingId,
  SETTINGS,
  VARIATION_KINDS,
  type VariationKind,
  write,
  type Written,
} from "handstil";

const round = (v: number, d = 3): number => Math.round(v * 10 ** d) / 10 ** d + 0;
const pct = (factor: number): string => Math.round(Math.abs(factor - 1) * 100) + "%";

/** Words for the changes that read better with a direction; any other change is told by handstil's own label. */
const GLYPH_WORDS: Readonly<Record<string, (v: number) => string>> = {
  width: (v) => (v >= 1 ? "make it " + pct(v) + " wider" : "make it " + pct(v) + " narrower"),
  height: (v) => (v >= 1 ? "make the part above the baseline " + pct(v) + " taller" : "make the part above the baseline " + pct(v) + " shorter"),
  tail: (v) => (v >= 1 ? "make the tail below the baseline " + pct(v) + " longer" : "make the tail below the baseline " + pct(v) + " shorter"),
  slant: (v) => (v >= 0 ? "lean it forward " + round(v, 1) + " degrees" : "lean it back " + round(-v, 1) + " degrees"),
  raise: (v) => (v >= 0 ? "move it up " + round(v) + " em" : "move it down " + round(-v) + " em"),
  advance: (v) => (v >= 0 ? "leave " + round(v) + " em more space after it" : "leave " + round(-v) + " em less space after it"),
  spread: (v) => (v >= 1 ? "let it vary " + pct(v) + " more" : "let it vary " + pct(v) + " less"),
};

/** One adjustment in plain words: "For “y”: make the tail below the baseline 20% shorter." */
export function adjustmentWords(a: Adjustment): string {
  if (a.glyph !== undefined) {
    const known = Object.hasOwn(GLYPH_WORDS, a.setting) ? GLYPH_WORDS[a.setting] : undefined;
    const spec: GlyphChangeSpec | undefined = Object.hasOwn(GLYPH_CHANGES, a.setting) ? (GLYPH_CHANGES as Readonly<Record<string, GlyphChangeSpec>>)[a.setting] : undefined;
    const words = known && spec
      ? known(a.change)
      : spec
        ? spec.label.charAt(0).toLowerCase() + spec.label.slice(1) + ": " + (spec.kind === "scale" ? "× " + round(a.change) : (a.change >= 0 ? "+" : "−") + round(Math.abs(a.change)) + " " + spec.unit)
        : "change “" + a.setting + "” by " + round(a.change);
    return "For “" + a.glyph + "”: " + words + ".";
  }
  const spec = SETTINGS.find((s) => s.id === a.setting);
  if (!spec) return "Change “" + a.setting + "” by " + round(a.change) + ".";
  return spec.label + ": " + round(Math.abs(a.change)) + " " + spec.unit + (a.change >= 0 ? " more." : " less.");
}

export type AdviceStatus = "proposed" | "accepted" | "rejected" | "refused";

export interface AdviceItem {
  readonly adjustment: Adjustment;
  readonly words: string;
  /** The agent's reason, in its own words; "" when it gave none. */
  readonly why: string;
  readonly status: AdviceStatus;
  /** Why it cannot apply to the hand, in handstil's words. */
  readonly problem?: string;
}

export interface AdviceState {
  readonly explain: string;
  readonly items: readonly AdviceItem[];
  /** The item accepted last, which undo takes back; null when there is none to undo. */
  readonly lastAccepted: number | null;
}

/** The proposals checked one by one against the hand: one that cannot apply is refused, with its reason. */
export function adviceState(options: { readonly proposals: readonly { readonly adjustment: Adjustment; readonly why: string }[]; readonly explain: string; readonly hand: Hand }): AdviceState {
  const items = options.proposals.map(({ adjustment, why }): AdviceItem => {
    const problem = checkAdjustments(options.hand, [adjustment])[0]?.problem;
    return { adjustment, words: adjustmentWords(adjustment), why, ...(problem === undefined ? { status: "proposed" as const } : { status: "refused" as const, problem }) };
  });
  return { explain: options.explain, items, lastAccepted: null };
}

const setItem = (s: AdviceState, i: number, item: AdviceItem): AdviceItem[] => s.items.map((x, j) => (j === i ? item : x));

/** The state after the person accepted item `i`; the caller has applied it to the hand. */
export function accepted(s: AdviceState, i: number): AdviceState {
  const it = s.items[i];
  if (!it || it.status !== "proposed") return s;
  return { ...s, items: setItem(s, i, { ...it, status: "accepted" }), lastAccepted: i };
}

/** The state after an accept the hand refused when it was applied. */
export function refusedOnApply(s: AdviceState, i: number, problem: string): AdviceState {
  const it = s.items[i];
  return it ? { ...s, items: setItem(s, i, { ...it, status: "refused", problem }) } : s;
}

export function rejected(s: AdviceState, i: number): AdviceState {
  const it = s.items[i];
  if (!it || it.status !== "proposed") return s;
  return { ...s, items: setItem(s, i, { ...it, status: "rejected" }) };
}

/** The state after the one undo: the last accepted item is a proposal again. */
export function undone(s: AdviceState): AdviceState {
  if (s.lastAccepted === null) return s;
  const it = s.items[s.lastAccepted]!;
  return { ...s, items: setItem(s, s.lastAccepted, { ...it, status: "proposed" }), lastAccepted: null };
}

/** The words a preview writes: the letter in a few places, or a short line for a change to the whole hand. */
export function previewText(a: Adjustment): string {
  if (a.glyph === undefined) return "my hand, as it writes";
  const g = Array.from(a.glyph).length === 1 ? a.glyph : a.glyph.slice(0, 12);
  return [g, g + g, g].join(" ");
}

/** A value as a person reads it: one decimal, or two when one would hide it. */
const shown = (v: number): string => {
  const r = Math.round(v * 100) / 100 + 0;
  return Number.isInteger(r * 10) ? r.toFixed(1) : r.toFixed(2);
};

/** The variation kind a glyph change sets, such as "starts" for "variation.starts". */
function variationKind(setting: string): VariationKind | "all" | undefined {
  if (!setting.startsWith("variation.")) return undefined;
  const k = setting.slice("variation.".length);
  return k === "all" || (VARIATION_KINDS as readonly string[]).includes(k) ? (k as VariationKind | "all") : undefined;
}

/**
 * Names for the before and after previews that say what changed, as
 * "The letter y before: tail 1.0" and "The letter y after: tail 0.8". A letter's own shape change
 * is a factor of 1 or a step from 0 before; a variation or a setting of the hand is read from the
 * hand before and after.
 */
export function previewNames(before: Hand, after: Hand, a: Adjustment): { readonly before: string; readonly after: string } {
  const what = a.glyph === undefined ? "Your hand" : "The letter " + a.glyph;
  const name = a.setting;
  let from: number;
  let to: number;
  const kind = variationKind(a.setting);
  const g0 = a.glyph === undefined ? undefined : before.glyphs[a.glyph]?.[0];
  const g1 = a.glyph === undefined ? undefined : after.glyphs[a.glyph]?.[0];
  if (a.glyph === undefined) {
    from = readSetting(before, a.setting as SettingId);
    to = readSetting(after, a.setting as SettingId);
  } else if (kind !== undefined && g0 && g1) {
    from = readVariation(g0, kind);
    to = readVariation(g1, kind);
  } else {
    const scale = Object.hasOwn(GLYPH_CHANGES, a.setting) && (GLYPH_CHANGES as Readonly<Record<string, GlyphChangeSpec>>)[a.setting]!.kind === "scale";
    from = scale ? 1 : 0;
    to = a.change;
  }
  return { before: what + " before: " + name + " " + shown(from), after: what + " after: " + name + " " + shown(to) };
}

/** The preview written with the hand as it is and with this one adjustment, by the same seed. */
export function previewPair(
  hand: Hand,
  a: Adjustment,
  seed: number,
  size = 32,
): { readonly before: Written; readonly after: Written; readonly names: { readonly before: string; readonly after: string } } | { readonly problem: string } {
  const text = previewText(a);
  let after: Hand;
  try {
    after = applyAdjustments(hand, [a]).hand;
  } catch (e) {
    return { problem: e instanceof Error ? e.message.replace(/^handstil: /, "") : "it cannot apply" };
  }
  const opts = { seed, x: 4, y: size * 1.1, size, idPrefix: "p-" };
  return { before: write(text, hand, opts), after: write(text, after, opts), names: previewNames(hand, after, a) };
}
