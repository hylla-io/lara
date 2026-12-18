/**
 * Advice: an agent reads a compact description of the stored hand and what the person asks for,
 * and proposes small adjustments. The server builds the description itself from the hand JSON,
 * checks and converts the reply into handstil's Adjustment form ({ glyph?, setting, change }),
 * and never applies it: the page shows each one and applies only those the person accepts, with
 * handstil's own checker. The names below mirror handstil's SETTINGS and GLYPH_CHANGES.
 */
import type { Model } from "blicka";
import { isRecord } from "lara-delat";
import { askChecked, type Checked, isFiniteNumber } from "./agent-call.ts";

export const MAX_SAY = 2000;
export const MAX_DESCRIPTION = 16_000;
export const MAX_ADJUSTMENTS = 12;
export const MAX_WHY = 300;
export const MAX_EXPLAIN = 1500;

export const HAND_SETTING_IDS = [
  "slant",
  "size",
  "letterGap",
  "wordGap",
  "lineHeight",
  "baselineWander",
  "jitterScale",
  "jitter.starts",
  "jitter.ends",
  "jitter.curvature",
  "jitter.width",
  "jitter.gaps",
  "jitter.pressure",
  "tool.handAngle",
  "tool.pressure",
  "tool.inkLevel",
  "tool.leadSharpness",
  "tool.width",
] as const;

/** Each change to one glyph, and whether its value is a factor or an amount added. */
export const GLYPH_CHANGE_KINDS = { width: "scale", height: "scale", tail: "scale", spread: "scale", slant: "add", raise: "add", advance: "add" } as const;

type GlyphChangeName = keyof typeof GLYPH_CHANGE_KINDS;
const isGlyphChange = (v: string): v is GlyphChangeName => Object.hasOwn(GLYPH_CHANGE_KINDS, v);
const isHandSetting = (v: string): boolean => (HAND_SETTING_IDS as readonly string[]).includes(v);

/** handstil's Adjustment, with the agent's reason for the person to read. */
export interface ProposedAdjustment {
  readonly glyph?: string;
  readonly setting: string;
  readonly change: number;
  readonly why: string;
}

export interface Advice {
  readonly adjustments: readonly ProposedAdjustment[];
  readonly explain: string;
}

const r4 = (v: number): number => Math.round(v * 10_000) / 10_000 + 0;
const numOrNull = (v: unknown): number | null => (isFiniteNumber(v) ? v : null);

/** The current value of a hand setting in the hand JSON; null when the hand does not say. */
export function currentSetting(hand: Record<string, unknown>, id: string): number | null {
  const settings = isRecord(hand.settings) ? hand.settings : {};
  if (id.startsWith("jitter.")) return isRecord(settings.jitter) ? numOrNull(settings.jitter[id.slice(7)]) : null;
  if (id.startsWith("tool.")) {
    const tools = isRecord(hand.tools) ? hand.tools : {};
    const tool = typeof settings.tool === "string" && Object.hasOwn(tools, settings.tool) ? tools[settings.tool] : null;
    return isRecord(tool) ? numOrNull(tool[id.slice(5)]) : null;
  }
  return numOrNull(settings[id]);
}

interface GlyphLine {
  key: string;
  variants: number;
  strokes: number;
  points: number;
  advance: number | null;
  spread: number;
  jitter?: Record<string, number>;
  samples?: number;
}

function glyphLine(key: string, variants: readonly unknown[], samples: number | undefined): GlyphLine {
  const first = isRecord(variants[0]) ? variants[0] : {};
  const paths = Array.isArray(first.paths) ? first.paths : [];
  let points = 0;
  let spreadSum = 0;
  for (const path of paths) {
    if (!Array.isArray(path)) continue;
    for (const p of path) {
      points += 1;
      if (isRecord(p) && isFiniteNumber(p.s)) spreadSum += p.s;
    }
  }
  const line: GlyphLine = { key, variants: variants.length, strokes: paths.length, points, advance: isFiniteNumber(first.advance) ? r4(first.advance) : null, spread: points === 0 ? 0 : r4(spreadSum / points) };
  if (isRecord(first.jitter)) {
    const j: Record<string, number> = {};
    for (const k of ["starts", "ends", "curvature"]) if (isFiniteNumber(first.jitter[k])) j[k] = r4(first.jitter[k]);
    line.jitter = j;
  }
  if (samples !== undefined) line.samples = samples;
  return line;
}

/** Samples the trainer holds per character, from its progress JSON. */
function samplesOf(progress: Record<string, unknown> | null): Map<string, number> {
  const out = new Map<string, number>();
  const entries = progress !== null && isRecord(progress.entries) ? progress.entries : {};
  for (const [k, e] of Object.entries(entries)) if (isRecord(e) && Array.isArray(e.samples)) out.set(k, e.samples.length);
  return out;
}

/**
 * A compact JSON description of the hand: its settings by the ids an adjustment may name, its
 * metrics, and per glyph the number of variants, strokes, points and samples, the advance, the
 * mean spread the samples showed and the glyph's own jitter. Glyphs past the size cap are counted,
 * not listed.
 */
export function describeForAgent(hand: Record<string, unknown>, progress: Record<string, unknown> | null): string {
  const settings: Record<string, number> = {};
  for (const id of HAND_SETTING_IDS) {
    const v = currentSetting(hand, id);
    if (v !== null) settings[id] = r4(v);
  }
  const s = isRecord(hand.settings) ? hand.settings : {};
  const metrics: Record<string, number> = {};
  if (isRecord(hand.metrics)) for (const k of ["xHeight", "capHeight", "ascent", "descent"]) if (isFiniteNumber(hand.metrics[k])) metrics[k] = r4(hand.metrics[k]);
  const head = {
    name: typeof hand.name === "string" ? hand.name.slice(0, 80) : "",
    tool: typeof s.tool === "string" ? s.tool.slice(0, 40) : "",
    joined: s.joined === true,
    metrics,
    settings,
  };
  const samples = samplesOf(progress);
  const glyphs = isRecord(hand.glyphs) ? Object.entries(hand.glyphs) : [];
  const lines: GlyphLine[] = [];
  let size = JSON.stringify(head).length + 64;
  for (const [key, variants] of glyphs) {
    if (!Array.isArray(variants) || variants.length === 0) continue;
    const line = glyphLine(key.slice(0, 32), variants, samples.get(key));
    const len = JSON.stringify(line).length + 1;
    if (size + len > MAX_DESCRIPTION) break;
    lines.push(line);
    size += len;
  }
  return JSON.stringify({ ...head, glyphs: lines, glyphsNotListed: glyphs.length - lines.length });
}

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
          setting: { type: "string", enum: [...HAND_SETTING_IDS, ...Object.keys(GLYPH_CHANGE_KINDS)] },
          change: {
            type: "object",
            additionalProperties: false,
            required: ["kind", "value"],
            properties: { kind: { type: "string", enum: ["scale", "set", "add"] }, value: { type: "number" } },
          },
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
    "The hand, described (lengths in em, where 1 em is the font size; spread is how much the person's samples of that glyph varied):",
    description,
    "",
    "What the person wants, in their words:",
    JSON.stringify(say),
    "",
    "Propose at most " + MAX_ADJUSTMENTS + " adjustments, the fewest that do what they ask. Each has:",
    "- glyph: null for a change to the whole hand; else the glyph's key exactly as listed.",
    "- setting: for the whole hand one of " + HAND_SETTING_IDS.join(", ") + ".",
    "  For one glyph one of: width, height, tail, spread (each a factor: kind scale, 1.2 is 20% more), slant (degrees), raise (em) or advance (em) (each kind add).",
    "  spread is how much that one letter varies from copy to copy; jitterScale and jitter.* change the variation of every letter.",
    "- change: { kind, value }. scale multiplies the current value; add adds to it; set gives the new value (whole-hand settings only).",
    "- why: one short sentence for the person, saying what the change does.",
    "Keep each step small; the person can ask again. Do not invent glyphs the hand does not have.",
    "explain: two or three short sentences, in plain words, about what you propose and why.",
  ].join("\n");
}

/** Checks the agent's reply and converts each adjustment to handstil's form; nothing is applied. */
export function checkAdvice(reply: unknown, hand: Record<string, unknown>): Checked<Advice> {
  if (!isRecord(reply) || !Array.isArray(reply.adjustments) || typeof reply.explain !== "string") {
    return { ok: false, problems: ["the reply must be an object with an adjustments list and an explain text"] };
  }
  if (reply.adjustments.length > MAX_ADJUSTMENTS) return { ok: false, problems: ["at most " + MAX_ADJUSTMENTS + " adjustments"] };
  const glyphs = isRecord(hand.glyphs) ? hand.glyphs : {};
  const problems: string[] = [];
  const out: ProposedAdjustment[] = [];
  reply.adjustments.forEach((a: unknown, i: number) => {
    const at = "adjustments[" + i + "]";
    if (!isRecord(a) || typeof a.setting !== "string" || !isRecord(a.change) || !isFiniteNumber(a.change.value) || typeof a.why !== "string") {
      return problems.push(at + " must have setting, change { kind, value } and why");
    }
    const { kind, value } = a.change as { kind: unknown; value: number };
    const why = a.why.slice(0, MAX_WHY);
    if (a.glyph !== null && a.glyph !== undefined) {
      if (typeof a.glyph !== "string" || !Object.hasOwn(glyphs, a.glyph)) return problems.push(at + ".glyph must be a key the hand has, or null");
      if (!isGlyphChange(a.setting)) return problems.push(at + ".setting " + JSON.stringify(a.setting.slice(0, 32)) + " is not a change to one glyph");
      const want = GLYPH_CHANGE_KINDS[a.setting];
      if (kind !== want) return problems.push(at + ": " + a.setting + " of a glyph takes kind " + want);
      if (want === "scale" && !(value > 0)) return problems.push(at + ": a factor must be above 0");
      return out.push({ glyph: a.glyph, setting: a.setting, change: r4(value), why });
    }
    if (!isHandSetting(a.setting)) return problems.push(at + ".setting " + JSON.stringify(a.setting.slice(0, 32)) + " is not a whole-hand setting; name a glyph for a change to one glyph");
    if (kind === "add") return out.push({ setting: a.setting, change: r4(value), why });
    const current = currentSetting(hand, a.setting);
    if (current === null) return problems.push(at + ": the hand does not say its " + a.setting + ", so use kind add");
    if (kind === "set") return out.push({ setting: a.setting, change: r4(value - current), why });
    if (kind === "scale") {
      if (!(value > 0)) return problems.push(at + ": a factor must be above 0");
      return out.push({ setting: a.setting, change: r4(current * (value - 1)), why });
    }
    return problems.push(at + ".change.kind must be scale, set or add");
  });
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: { adjustments: out, explain: reply.explain.slice(0, MAX_EXPLAIN) } };
}

export async function adviseHand(model: Model, input: { hand: Record<string, unknown>; progress: Record<string, unknown> | null; say: string }): Promise<Advice> {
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
