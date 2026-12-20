/**
 * How the notebook's pen writes, from the one pen profile (pen-profile.ts) that training uses too.
 * Plain data and pure functions; ink-page.ts only feeds pointer samples through them.
 *
 * - The pressure curve ("light touch", "even", "firm press") is applied to each Pencil reading as
 *   it is kept: the stored pressure is the one linje's default curve reads as the chosen curve
 *   reads the raw one. So a stroke draws the same on every device, in every picture and after a
 *   reload, with nothing but its samples (storedPressure).
 * - "Steady the line" is applied as the pen moves: each reading but the newest is pulled toward
 *   the one before, the newest is drawn where the pen is (createPenFeel). The kept stroke is
 *   exactly pen-profile.ts's steadySamples of the readings, so the ink at the lift is the ink drawn
 *   while the pen was down.
 * - The tip and width give the stroke's linje tool and base width (penStyle).
 */
import { defaultDevicePressure, type Device, type Sample, type Tool } from "linje";
import { type PenPressure, type PenProfile, pressureCurve, toolOf } from "./pen-profile.ts";

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * The pressure to keep for a raw Pencil reading so that linje's default device curve reads it as
 * the chosen curve reads the raw one. Readings at or past the curve's ends are kept as they came.
 */
export function storedPressure(raw: number, choice: PenPressure): number {
  if (choice === "even" || !Number.isFinite(raw)) return raw;
  const want = pressureCurve(choice);
  const d = defaultDevicePressure;
  const span = want.full - want.floor;
  const u = span > 0 ? (raw - want.floor) / span : 0;
  if (u <= 0 || u >= 1) return raw;
  const v = u ** want.gamma;
  const u2 = v ** (1 / d.gamma);
  return clamp01(d.floor + u2 * (d.full - d.floor));
}

/** One reading as kept: its pressure through the chosen curve (a Pencil's only). */
export function keptSample(s: Sample, profile: Pick<PenProfile, "pressure">, device: Device): Sample {
  if (device !== "pencil" || profile.pressure === "even") return s;
  return { ...s, pressure: storedPressure(s.pressure, profile.pressure) };
}

export interface PenFeel {
  /** Takes the stroke's readings so far (all of them, as the capture gives them); keeps the new ones. */
  take(raw: readonly Sample[]): void;
  /** The readings that are final: the first, then each one steadied once a newer one came. */
  readonly fixed: readonly Sample[];
  /** The newest reading, drawn where the pen is; it moves until a newer one comes or the pen lifts. */
  readonly pending: Sample | undefined;
  /** The stroke as kept: fixed, then the last reading. Equal to steadySamples of the kept readings. */
  all(): Sample[];
}

/** The pen's readings, kept and steadied one at a time, as the stroke is written. */
export function createPenFeel(profile: Pick<PenProfile, "pressure" | "steady">, device: Device): PenFeel {
  const s = clamp01(Number.isFinite(profile.steady) ? profile.steady : 0);
  const keep = 1 - 0.8 * s;
  const fixed: Sample[] = [];
  let pending: Sample | undefined;
  let seen = 0;
  let x = 0;
  let y = 0;
  return {
    take(raw) {
      for (let i = seen; i < raw.length; i++) {
        const q = keptSample(raw[i]!, profile, device);
        if (i === 0) {
          fixed.push(q);
          x = q.x;
          y = q.y;
          continue;
        }
        // The reading before this one is no longer the newest: it is steadied now, and final.
        if (pending !== undefined && i >= 2) {
          if (s === 0) fixed.push(pending);
          else {
            x += keep * (pending.x - x);
            y += keep * (pending.y - y);
            fixed.push({ ...pending, x, y });
          }
        }
        pending = q;
      }
      seen = Math.max(seen, raw.length);
    },
    get fixed() {
      return fixed;
    },
    get pending() {
      return pending;
    },
    all() {
      return pending === undefined ? [...fixed] : [...fixed, pending];
    },
  };
}

/** The stroke style for the notebook's Pen and Pencil tools from the profile: the Pen takes the profile's tip, the Pencil stays a pencil. */
export function penStyle(tool: "pen" | "pencil", profile: Pick<PenProfile, "tip" | "width">, widthFactor: number, scale: number): { readonly tool: Tool; readonly baseWidth: number } {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const f = Number.isFinite(widthFactor) && widthFactor > 0 ? widthFactor : 1;
  return { tool: tool === "pen" ? toolOf(profile.tip) : "pencil", baseWidth: Math.min(1000, Math.max(0.01, (profile.width * f) / k)) };
}
