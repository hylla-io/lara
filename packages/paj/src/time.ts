/** Time helpers. A scene maps its progress p in 0..1 to a picture; these shape p. */

/** An easing maps 0..1 to 0..1, with ease(0) = 0 and ease(1) = 1. */
export type Ease = (t: number) => number;

/** Clamps x into [lo, hi]. NaN becomes lo, so a bad input never leaks into a drawing. */
export function clamp(x: number, lo = 0, hi = 1): number {
  if (Number.isNaN(x)) return lo;
  return Math.min(hi, Math.max(lo, x));
}

export const linear: Ease = (t) => t;
export const easeInQuad: Ease = (t) => t * t;
export const easeOutQuad: Ease = (t) => 1 - (1 - t) * (1 - t);
export const easeInOutQuad: Ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
export const easeInCubic: Ease = (t) => t * t * t;
export const easeOutCubic: Ease = (t) => 1 - (1 - t) ** 3;
/** The seed's ease: slow start, slow finish. The default for seg. */
export const easeInOutCubic: Ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeInOutSine: Ease = (t) => 0.5 - Math.cos(Math.PI * t) / 2;
export const smoothstep: Ease = (t) => t * t * (3 - 2 * t);

/** Every easing by name, as data. */
export const eases = {
  linear,
  easeInQuad,
  easeOutQuad,
  easeInOutQuad,
  easeInCubic,
  easeOutCubic,
  easeInOutCubic,
  easeInOutSine,
  smoothstep,
} as const satisfies Record<string, Ease>;

export type EaseName = keyof typeof eases;

/**
 * 0 before a, eases up to 1 by b, then stays at 1.
 * A window with b <= a is a step at b, so it never divides by zero.
 */
export function seg(p: number, a: number, b: number, ease: Ease = easeInOutCubic): number {
  if (!(b > a)) return p >= b ? 1 : 0;
  return ease(clamp((p - a) / (b - a)));
}

/** Rises over [a, b], holds, then falls over [c, d]: seg(p, a, b) - seg(p, c, d). */
export function bump(p: number, rise: readonly [number, number], fall: readonly [number, number], ease: Ease = easeInOutCubic): number {
  return clamp(seg(p, rise[0], rise[1], ease) - seg(p, fall[0], fall[1], ease));
}
