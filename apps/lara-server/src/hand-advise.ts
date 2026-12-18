/**
 * Advice: an agent reads handstil's own description of a hand (describeHand) and what the person
 * asks for, and proposes small adjustments in handstil's Adjustment form, each with a reason.
 * The settings it may name are handstil's ADJUSTABLE_SETTINGS, read here, so the list is the one
 * applyAdjustments accepts. The reply is checked by a dry run of applyAdjustments on the hand
 * described, and never applied: the page shows each one and applies only those the person accepts.
 */
import type { Model } from "blicka";
import { ADJUSTABLE_SETTINGS, type Adjustment, applyAdjustments, checkAdjustments, describeHand, type Hand, HandError } from "handstil";
import { isRecord } from "lara-delat";
import { askChecked, type Checked, isFiniteNumber } from "./agent-call.ts";

export const MAX_SAY = 2000;
export const MAX_DESCRIPTION = 16_000;
export const MAX_ADJUSTMENTS = 12;
export const MAX_WHY = 300;
export const MAX_EXPLAIN = 1500;

/** handstil's Adjustment, with the agent's reason for the person to read. */
export interface ProposedAdjustment extends Adjustment {
  readonly why: string;
}

export interface Advice {
  readonly adjustments: readonly ProposedAdjustment[];
  readonly explain: string;
}

/** Samples the trainer holds per character, from its progress JSON. */
function samplesOf(progress: Record<string, unknown> | null): Record<string, number> {
  const out: Record<string, number> = {};
  const entries = progress !== null && isRecord(progress.entries) ? progress.entries : {};
  for (const [k, e] of Object.entries(entries)) if (isRecord(e) && Array.isArray(e.samples)) out[k.slice(0, 32)] = e.samples.length;
  return out;
}

/**
 * handstil's describeHand of the hand as JSON, each glyph with the samples the trainer holds of
 * it. The settings are listed apart (settingsForAgent), with their ranges. Glyphs past the size
 * cap are counted, not listed.
 */
export function describeForAgent(hand: Hand, progress: Record<string, unknown> | null): string {
  const { adjustable: _adjustable, glyphs, ...head } = describeHand(hand);
  const samples = samplesOf(progress);
  const listed: unknown[] = [];
  let size = JSON.stringify(head).length + 64;
  for (const g of glyphs) {
    const line = Object.hasOwn(samples, g.key) ? { ...g, samples: samples[g.key] } : g;
    const len = JSON.stringify(line).length + 1;
    if (size + len > MAX_DESCRIPTION) break;
    listed.push(line);
    size += len;
  }
  return JSON.stringify({ ...head, glyphs: listed, glyphsNotListed: glyphs.length - listed.length });
}

/** Every setting an adjustment may name, as handstil gives it, for the agent to read. */
export function settingsForAgent(): string {
  return JSON.stringify(ADJUSTABLE_SETTINGS);
}

const SETTING_NAMES = ADJUSTABLE_SETTINGS.map((s) => s.name);

export const ADVISE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["adjustments", "explain"],
  properties: {
    explain: { type: "string" },
    adjustments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["glyph", "setting", "change", "why"],
        properties: {
          glyph: { type: ["string", "null"] },
          setting: { type: "string", enum: SETTING_NAMES },
          change: { type: "number" },
          why: { type: "string" },
        },
      },
    },
  },
} as const;

export const ADVISE_SYSTEM = [
  "You help a person tune a handwriting font drawn from their own hand. The hand is plain data: settings for the whole hand,",
  "and glyphs (letter shapes) fitted from the person's samples, with seeded smooth jitter so no two copies of a letter are the same.",
  "You propose a few small adjustments; the person sees each one and keeps only those they accept. Answer with JSON in the given schema.",
].join(" ");

export function adviseTask(description: string, say: string): string {
  return [
    "The hand, described (lengths in em, where 1 em is the font size). Per glyph, spread is how much the person's samples of it varied,",
    "variation lists how much this letter varies per kind, as multipliers over the hand's jitter, and modes the main directions its samples varied in:",
    description,
    "",
    "The settings an adjustment may name. scope hand: give glyph null, and change is added to the hand's value, which must stay in value.",
    "scope glyph: give the glyph's key exactly as listed; kind scale means change is a factor (1 keeps it), kind add means change is added.",
    "Every change must lie in its change range:",
    settingsForAgent(),
    "",
    "What the person wants, in their words:",
    JSON.stringify(say),
    "",
    "Propose at most " + MAX_ADJUSTMENTS + " adjustments, the fewest that do what they ask. Each has glyph, setting, change and why:",
    "- why: one short sentence for the person, saying what the change does.",
    "To make one letter vary more or less, use spread or a variation.* setting on that glyph; jitterScale and jitter.* change every letter.",
    "Keep each step small; the person can ask again. Do not invent glyphs the hand does not have.",
    "explain: two or three short sentences, in plain words, about what you propose and why.",
  ].join("\n");
}

/**
 * Checks the agent's reply against the hand: each adjustment alone, then the whole list, by
 * handstil's own applyAdjustments on a copy. Nothing is applied.
 */
export function checkAdvice(reply: unknown, hand: Hand): Checked<Advice> {
  if (!isRecord(reply) || !Array.isArray(reply.adjustments) || typeof reply.explain !== "string") {
    return { ok: false, problems: ["the reply must be an object with an adjustments list and an explain text"] };
  }
  if (reply.adjustments.length > MAX_ADJUSTMENTS) return { ok: false, problems: ["at most " + MAX_ADJUSTMENTS + " adjustments"] };
  const problems: string[] = [];
  const out: ProposedAdjustment[] = [];
  reply.adjustments.forEach((a: unknown, i: number) => {
    const at = "adjustments[" + i + "]";
    if (!isRecord(a) || typeof a.setting !== "string" || !isFiniteNumber(a.change) || typeof a.why !== "string") {
      return problems.push(at + " must have setting, a number change and why");
    }
    if (a.glyph !== null && a.glyph !== undefined && typeof a.glyph !== "string") return problems.push(at + ".glyph must be a glyph's key or null");
    const adjustment: Adjustment = typeof a.glyph === "string" ? { glyph: a.glyph, setting: a.setting, change: a.change } : { setting: a.setting, change: a.change };
    for (const p of checkAdjustments(hand, [adjustment])) problems.push(at + ": " + p.problem);
    out.push({ ...adjustment, why: a.why.slice(0, MAX_WHY) });
  });
  if (problems.length === 0) {
    try {
      applyAdjustments(hand, out.map(({ why: _why, ...adjustment }) => adjustment));
    } catch (e) {
      if (!(e instanceof HandError)) throw e;
      problems.push("together the adjustments do not apply: " + e.message.replace(/^handstil: /, ""));
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: { adjustments: out, explain: reply.explain.slice(0, MAX_EXPLAIN) } };
}

export async function adviseHand(model: Model, input: { hand: Hand; progress: Record<string, unknown> | null; say: string }): Promise<Advice> {
  return askChecked({
    model,
    system: ADVISE_SYSTEM,
    first: { role: "user", parts: [{ type: "text", text: adviseTask(describeForAgent(input.hand, input.progress), input.say) }] },
    schema: ADVISE_SCHEMA,
    name: "handstil_advice",
    tag: "lara-hand-advise",
    maxOutputTokens: 4000,
    check: (reply) => checkAdvice(reply, input.hand),
  });
}
