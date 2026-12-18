/**
 * Variation in a glyph's own shape space. When a person has written a letter several times, the
 * ways their samples differ are not random wobble at each point: a loop grows, a stem leans, a
 * tail swings, and whole regions move together. A principal component analysis of the resampled
 * points finds those few directions (T. F. Cootes, C. J. Taylor, D. H. Cooper and J. Graham,
 * "Active shape models: their training and application", Computer Vision and Image
 * Understanding 61(1), 38-59, 1995, doi:10.1006/cviu.1995.1004; checked against the publisher's
 * record). New instances are the ideal plus steps along them, so the
 * letter varies the way the person's letter varies and still looks like theirs.
 *
 * With n samples of 2m coordinates each, n is small, so the eigenvectors come from the n-by-n
 * Gram matrix (the "snapshot" method) by Jacobi rotations, written here without a dependency.
 */
import type { GlyphPath, ShapeMode } from "./form.ts";

type Xy = { readonly x: number; readonly y: number };

/** Samples needed before modes are worth measuring; fewer fall back to point jitter. */
export const MIN_MODE_SAMPLES = 3;

/**
 * Eigenvalues and eigenvectors of a symmetric matrix by cyclic Jacobi rotations, largest first.
 * Vectors are the columns' entries as rows: `vectors[k]` belongs to `values[k]`.
 */
export function symmetricEigen(matrix: readonly (readonly number[])[]): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 64; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p]![q]! ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k]![p]!;
          const akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p]![k]!;
          const aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k]![p]!;
          const vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[j]![j]! - a[i]![i]! || i - j);
  return { values: order.map((i) => a[i]![i]!), vectors: order.map((i) => v.map((row) => row[i]!)) };
}

const round = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;

/**
 * The main directions in which samples differ, at most `max`, largest first. Every sample has
 * the same paths with the same point counts. Each mode is one standard deviation long; its sign
 * is fixed so its largest component is positive, so the same samples give the same modes.
 */
export function shapeModes(samples: readonly (readonly (readonly Xy[])[])[], options: { max?: number; minSd?: number } = {}): ShapeMode[] {
  const n = samples.length;
  if (n < MIN_MODE_SAMPLES) return [];
  const shape = samples[0]!.map((p) => p.length);
  const flat = samples.map((s) => s.flatMap((p) => p.flatMap((q) => [q.x, q.y])));
  const dim = flat[0]!.length;
  if (dim === 0 || flat.some((f) => f.length !== dim)) return [];
  const mean = Array.from({ length: dim }, (_, j) => flat.reduce((sum, f) => sum + f[j]!, 0) / n);
  const centred = flat.map((f) => f.map((v, j) => v - mean[j]!));
  const gram = centred.map((a) => centred.map((b) => a.reduce((sum, v, j) => sum + v * b[j]!, 0) / (n - 1)));
  const { values, vectors } = symmetricEigen(gram);
  const minSd = options.minSd ?? 1e-3;
  const out: ShapeMode[] = [];
  for (let k = 0; k < values.length && out.length < (options.max ?? 3); k++) {
    const lambda = values[k]!;
    if (!(lambda > 0)) break;
    const sd = Math.sqrt(lambda);
    if (sd < minSd) break;
    const u = vectors[k]!;
    const dir = Array.from({ length: dim }, (_, j) => centred.reduce((sum, c, i) => sum + c[j]! * u[i]!, 0));
    const len = Math.hypot(...dir);
    if (len === 0) continue;
    let big = 0;
    for (const v of dir) if (Math.abs(v) > Math.abs(big)) big = v;
    const sign = big < 0 ? -1 : 1;
    const step = dir.map((v) => (sign * v * sd) / len);
    let at = 0;
    const paths = shape.map((count) =>
      Array.from({ length: count }, () => {
        const q = { x: round(step[at]!), y: round(step[at + 1]!) };
        at += 2;
        return q;
      }),
    );
    out.push({ sd: round(sd), paths });
  }
  return out;
}

/** The glyph's paths moved along its modes by `coefficients` (in standard deviations). */
export function applyModes(paths: readonly GlyphPath[], modes: readonly ShapeMode[], coefficients: readonly number[]): GlyphPath[] {
  return paths.map((path, i) =>
    path.map((q, j) => {
      let x = q.x;
      let y = q.y;
      modes.forEach((m, k) => {
        const d = m.paths[i]?.[j];
        const c = coefficients[k] ?? 0;
        if (d) {
          x += c * d.x;
          y += c * d.y;
        }
      });
      return x === q.x && y === q.y ? q : { ...q, x, y };
    }),
  );
}
