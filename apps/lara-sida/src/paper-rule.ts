/**
 * The ruling's colour on a paper: lines, grid and dots in one solid colour that stands out from the
 * paper calmly, never loudly. It is the paper mixed toward black (a light paper) or white (a dark
 * one) until its contrast with the paper (WCAG) is RULE_CONTRAST: seen on every paper, quieter
 * than any ink (ink keeps 3:1, paper.ts). Drawn solid, with no transparency on top, so what the
 * eye sees is the colour measured here.
 */
import { contrast, isDark, parseRgb } from "./paper.ts";

/** The contrast the ruling aims at, and the band it must stay in. */
export const RULE_CONTRAST = 1.5;
export const RULE_BAND = { min: 1.25, max: 2 } as const;

type Rgb = readonly [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hex = (c: Rgb): string => "#" + c.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");

/** The ruling's solid colour on this paper (#rgb, #rrggbb or rgb()); a paper that does not read gets a middle grey. */
export function ruleColour(paper: string, target: number = RULE_CONTRAST): string {
  const p = parseRgb(paper);
  if (p === null) return "#8a8a8a";
  const toward: Rgb = isDark(paper) ? [255, 255, 255] : [0, 0, 0];
  // Contrast grows with the mix: the least mix that reaches the target, by halving.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(mix(p, toward, mid), p) < target) lo = mid;
    else hi = mid;
  }
  // Rounded to whole channels, the colour is checked once more and nudged on if it fell short.
  let t = hi;
  let c = parseRgb(hex(mix(p, toward, t)))!;
  while (contrast(c, p) < target && t < 1) {
    t = Math.min(1, t + 0.01);
    c = parseRgb(hex(mix(p, toward, t)))!;
  }
  return hex(c);
}
