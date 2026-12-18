/**
 * Pen speed along one stroke, from the sigma-lognormal model of the Kinematic Theory of rapid
 * human movements: R. Plamondon, "A kinematic theory of rapid human movements. Part I: Movement
 * representation and generation", Biological Cybernetics 72(4), 295-307, 1995,
 * doi:10.1007/BF00202785; and R. Plamondon and M. Djioua, "A multi-level representation paradigm
 * for handwriting stroke generation", Human Movement Science 25(4-5), 586-607, 2006,
 * doi:10.1016/j.humov.2006.07.004. Both checked against the publishers' records.
 *
 * The theory models a stroke's speed as the impulse response of many coupled neuromuscular
 * parts, which tends to a lognormal curve: the pen speeds up quickly, peaks before the middle
 * and slows down over a longer tail. Distance covered is then the lognormal's cumulative curve,
 * s(t) = Phi((ln t - mu) / sigma), so the time at which the pen reaches a share s of the stroke is
 * t = exp(mu + sigma * PhiInverse(s)). A hand presses harder and draws wider where it moves
 * slowly, so pressure follows the inverse of speed.
 */

/** Share of the stroke cut off at each end, where the lognormal's tails run to zero and infinity. */
const TAIL = 0.01;

/**
 * The inverse of the standard normal cumulative distribution, by P. J. Acklam's rational
 * approximation (relative error below 1.15e-9), which needs no iteration and so is exactly
 * repeatable. Unverified: Acklam published it only on a web page that is no longer reachable;
 * the coefficients and the error bound here match what later sources quote from it.
 */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError("normalQuantile needs 0 < p < 1");
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - low) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/**
 * The time, as a share 0..1 of the stroke's duration, at which the pen reaches each share of
 * its length. `fractions` rise from 0 to 1. `sigma` is the lognormal's spread: about 0.2 to 0.4
 * for handwriting strokes; larger is more lopsided.
 */
export function lognormalTimes(fractions: readonly number[], sigma: number): number[] {
  const z = (s: number): number => normalQuantile(TAIL + (1 - 2 * TAIL) * Math.min(1, Math.max(0, s)));
  const t0 = Math.exp(sigma * z(0));
  const t1 = Math.exp(sigma * z(1));
  return fractions.map((s) => (Math.exp(sigma * z(s)) - t0) / (t1 - t0));
}

/**
 * Times for a stroke as shares 0..1 of its duration: even speed blended toward the lognormal
 * profile by `amount` (0..1). Both are rising, so the blend rises too.
 */
export function strokeTimes(options: { lengths: readonly number[]; sigma: number; amount: number }): number[] {
  const { lengths, sigma, amount } = options;
  const total = lengths[lengths.length - 1] ?? 0;
  if (total <= 0) return lengths.map((_, i) => (lengths.length < 2 ? 0 : i / (lengths.length - 1)));
  const fractions = lengths.map((d) => d / total);
  const lognormal = lognormalTimes(fractions, sigma);
  return fractions.map((s, i) => s + (lognormal[i]! - s) * amount);
}

/** Speed at each point as a share of the stroke's fastest, from distances and times. */
export function relativeSpeeds(lengths: readonly number[], times: readonly number[]): number[] {
  const n = lengths.length;
  if (n < 2) return lengths.map(() => 1);
  const raw = lengths.map((_, i) => {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const dt = times[b]! - times[a]!;
    return dt > 0 ? (lengths[b]! - lengths[a]!) / dt : 0;
  });
  const top = Math.max(...raw);
  return top > 0 ? raw.map((v) => v / top) : raw.map(() => 1);
}

/** How much pressure, and with it width, changes with speed: slower presses harder. */
export function speedPressure(relativeSpeed: number, amount: number): number {
  return 1 + amount * 0.4 * (0.5 - relativeSpeed);
}
