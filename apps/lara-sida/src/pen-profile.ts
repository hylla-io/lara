/**
 * The pen a person trains with, as a profile the notebook can read later: the tip (pen, pencil or
 * fineliner, each one of linje's width models), its width, how pressure answers (light, even or
 * firm: linje's device pressure curve), and how steady the line is drawn (a little smoothing of
 * the pen's path, "responsiveness" the other way round). Kept on this device under
 * "lara-pen-profile". Plain data and pure functions.
 */
import { type DevicePressure, defaultDevicePressure, defaultProfiles, type Sample, type StrokePathOptions, type Tool, type WidthProfile } from "linje";

export const PEN_PROFILE_KEY = "lara-pen-profile";

export const PEN_TIPS = ["pen", "pencil", "fineliner"] as const;
export type PenTip = (typeof PEN_TIPS)[number];
export const PEN_PRESSURES = ["light", "even", "firm"] as const;
export type PenPressure = (typeof PEN_PRESSURES)[number];

export interface PenProfile {
  readonly tip: PenTip;
  /** Line width at a middle press, in CSS pixels. */
  readonly width: number;
  readonly pressure: PenPressure;
  /** 0 draws every wobble as it came; 1 smooths the most (and answers a little later). */
  readonly steady: number;
}

export const PEN_WIDTH = { min: 1.5, max: 6, step: 0.5 } as const;
export const DEFAULT_PEN: PenProfile = { tip: "pen", width: 3, pressure: "even", steady: 0.25 };

export const TIP_WORDS: Readonly<Record<PenTip, string>> = { pen: "Pen", pencil: "Pencil", fineliner: "Fineliner" };
export const PRESSURE_WORDS: Readonly<Record<PenPressure, string>> = { light: "Light touch", even: "Even", firm: "Firm press" };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A profile from stored data; anything it cannot read is the default. */
export function parsePenProfile(value: unknown): PenProfile {
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return DEFAULT_PEN;
    }
  }
  if (typeof v !== "object" || v === null) return DEFAULT_PEN;
  const o = v as Record<string, unknown>;
  const tip = (PEN_TIPS as readonly unknown[]).includes(o.tip) ? (o.tip as PenTip) : DEFAULT_PEN.tip;
  const pressure = (PEN_PRESSURES as readonly unknown[]).includes(o.pressure) ? (o.pressure as PenPressure) : DEFAULT_PEN.pressure;
  const width = typeof o.width === "number" && Number.isFinite(o.width) ? clamp(Math.round(o.width / PEN_WIDTH.step) * PEN_WIDTH.step, PEN_WIDTH.min, PEN_WIDTH.max) : DEFAULT_PEN.width;
  const steady = typeof o.steady === "number" && Number.isFinite(o.steady) ? clamp(o.steady, 0, 1) : DEFAULT_PEN.steady;
  return { tip, width, pressure, steady };
}

/** linje's tool for the tip: a fineliner is a pen whose width barely follows pressure. */
export const toolOf = (tip: PenTip): Tool => (tip === "pencil" ? "pencil" : "pen");

const FINELINER: WidthProfile = { ...defaultProfiles.pen, minScale: 0.85, maxScale: 1.1, speedThinning: 0, minRadius: 0.4 };

export function widthProfile(tip: PenTip): WidthProfile {
  return tip === "fineliner" ? FINELINER : defaultProfiles[toolOf(tip)];
}

/** The pressure curve: a light touch counts for more, a firm press is needed to widen, or as linje sets it. */
export function pressureCurve(p: PenPressure): DevicePressure {
  if (p === "light") return { ...defaultDevicePressure, gamma: 0.6 };
  if (p === "firm") return { ...defaultDevicePressure, gamma: 1.3 };
  return defaultDevicePressure;
}

/** What linje's strokePath needs to draw a stroke the way this profile writes. */
export function pathOptions(p: PenProfile): StrokePathOptions {
  return { profile: widthProfile(p.tip), pressure: pressureCurve(p.pressure) };
}

/** The style linje's pen capture records on each stroke. */
export function strokeStyle(p: PenProfile, color: string): { readonly tool: Tool; readonly color: string; readonly baseWidth: number; readonly snap: false } {
  return { tool: toolOf(p.tip), color, baseWidth: p.width, snap: false };
}

/**
 * The pen's path, steadied: each point is pulled toward the one before by `steady`, so a shaky
 * line is drawn smooth; the last point is where the pen really lifted, so the stroke ends where
 * the pen did. Pressure and time are kept as read.
 */
export function steadySamples(samples: readonly Sample[], steady: number): Sample[] {
  const s = clamp(steady, 0, 1);
  if (s === 0 || samples.length < 3) return [...samples];
  const keep = 1 - 0.8 * s;
  const out: Sample[] = [samples[0]!];
  let x = samples[0]!.x;
  let y = samples[0]!.y;
  for (let i = 1; i < samples.length - 1; i++) {
    const q = samples[i]!;
    x += keep * (q.x - x);
    y += keep * (q.y - y);
    out.push({ ...q, x, y });
  }
  out.push(samples[samples.length - 1]!);
  return out;
}

/** The profile in one plain line. */
export function penWords(p: PenProfile): string {
  return TIP_WORDS[p.tip] + ", " + p.width + " px, " + PRESSURE_WORDS[p.pressure].toLowerCase() + ", " + (p.steady === 0 ? "drawn as written" : p.steady < 0.5 ? "a little steadied" : "steadied");
}
