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

/**
 * The CSS cubic-bezier(x1, y1, x2, y2) easing as a function. x1 and x2 are clamped into 0..1 as CSS
 * requires; the curve is solved for x by Newton steps with a bisection fallback, to well under a pixel.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const ax = clamp(x1);
  const bx = clamp(x2);
  const cx = 3 * ax;
  const bxx = 3 * (bx - ax) - cx;
  const axx = 1 - cx - bxx;
  const cy = 3 * y1;
  const byy = 3 * (y2 - y1) - cy;
  const ayy = 1 - cy - byy;
  const sx = (u: number): number => ((axx * u + bxx) * u + cx) * u;
  const sy = (u: number): number => ((ayy * u + byy) * u + cy) * u;
  const dx = (u: number): number => (3 * axx * u + 2 * bxx) * u + cx;
  return (t) => {
    if (!(t > 0)) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i += 1) {
      const e = sx(u) - t;
      if (Math.abs(e) < 1e-7) return sy(u);
      const d = dx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= e / d;
    }
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 40; i += 1) {
      const x = sx(u);
      if (Math.abs(x - t) < 1e-7) break;
      if (x < t) lo = u;
      else hi = u;
      u = (lo + hi) / 2;
    }
    return sy(u);
  };
}

/** The house easing, cubic-bezier(.2, .8, .2, 1): it starts at once and settles slowly, so it has no flat start. */
export const houseEase: Ease = cubicBezier(0.2, 0.8, 0.2, 1);

/**
 * n windows across [a, b], each starting the given share of its length before the last one ends, so
 * motion hands over from step to step and never fully stops. overlap 0 gives windows end to end.
 */
export function steps(a: number, b: number, n: number, overlap = 0.15): Array<readonly [number, number]> {
  const k = Math.max(1, Math.floor(n));
  const o = clamp(overlap, 0, 0.9);
  const len = (b - a) / (k - (k - 1) * o);
  return Array.from({ length: k }, (_, i) => {
    const s = a + i * len * (1 - o);
    return [s, i === k - 1 ? b : s + len] as const;
  });
}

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
  houseEase,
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
