/**
 * The live outline: what the page draws while the pen is down, piece by piece, so each frame
 * draws only the ink that is new. It runs the same steps as strokePath (dedupe, smooth,
 * resample, width), one sample at a time, and a step is kept only once nothing later can change
 * it; finish() then gives the same outline strokePath gives for the whole stroke, so the ink does
 * not jump when the pen lifts.
 */
import { distance, lerpSample, type Point } from "./geometry.ts";
import { centerlinePath, outlinePolygon, polygonToPath } from "./outline.ts";
import type { StrokePath } from "./render.ts";
import type { Device, Sample, StrokeMeta, Tool } from "./stroke.ts";
import { type DevicePressure, easedSpeed, sampleWidthFor, type WidthProfile } from "./width.ts";

export interface LiveOutlineStyle {
  /** Full width at nominal pressure, as in StrokeMeta. */
  readonly baseWidth: number;
  /** The stroke's seed, for pencil grain; give the stroke's own so live and final grain agree. Default 0. */
  readonly seed?: number;
  /** Default "pencil": pressure is read. Touch and mouse use the profile's fixed pressure. */
  readonly device?: Device;
  /** As in StrokePathOptions; give finish's twin strokePath call the same values. */
  readonly profile?: WidthProfile;
  readonly pressure?: DevicePressure;
  readonly smoothSegments?: number;
  readonly spacing?: number;
  readonly precision?: number;
}

/** A filled circle. */
export interface LiveDisc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/**
 * Ink to fill, with the nonzero rule: a disc at each point and a four-cornered band between each
 * pair. Together they are the stroke swept by a round nib, so pieces join without seams.
 */
export interface LivePiece {
  readonly discs: readonly LiveDisc[];
  readonly quads: readonly (readonly [Point, Point, Point, Point])[];
  /**
   * The mean opacity of the kept ink so far, as strokePath gives it for the whole stroke. Draw
   * the live layer at this opacity, not each piece, so the overlaps do not darken.
   */
  readonly opacity: number;
}

export interface LiveBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface LiveShape {
  readonly polygon: readonly Point[];
  readonly opacity: number;
  readonly bounds: LiveBounds | undefined;
}

export interface LiveOutline {
  /** Takes the stroke's new samples; gives the ink that is now final, and only that. */
  push(samples: readonly Sample[]): LivePiece;
  /**
   * The end that is not final yet, then the predicted samples: draw it on a layer cleared every
   * frame. Call it each frame after push, with no predicted samples too, so the pen tip is never
   * left behind the ink.
   */
  tail(predicted?: readonly Sample[]): LivePiece;
  /** The stroke's outline, equal to strokePath of the same samples with the same options. */
  finish(): StrokePath;
  /**
   * The whole outline as finish() would give it if the pen lifted now, after the `pending`
   * samples (the newest reading not yet final, or a prediction): one path to fill each frame, so a
   * stroke is drawn in one piece while the pen is down and the lift changes no pixel. Nothing is
   * kept: push and finish go on as if it was never called.
   */
  current(pending?: readonly Sample[]): StrokePath;
  /**
   * current() as shapes, not text, for a page that draws every frame: the outline polygon (give it
   * to outlineCommands for the very path finish() gives; polygonChange finds what moved since the
   * last frame), the opacity and the bounds.
   */
  currentShape(pending?: readonly Sample[]): LiveShape;
  /** Elementary steps done so far: each sample taken, point made, width found and shape given out. */
  readonly work: number;
}

/** Centripetal Catmull-Rom points strictly between p1 and p2, as smooth() makes them. */
function catmullRom(p0: Point, p1: Sample, p2: Sample, p3: Point, segments: number, out: (s: Sample) => void): void {
  const knot = (a: Point, b: Point): number => Math.max(Math.sqrt(distance(a, b)), 1e-9);
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  for (let k = 1; k < segments; k++) {
    const u = k / segments;
    const t = t1 + (t2 - t1) * u;
    const mix = (pa: Point, pb: Point, ta: number, tb: number): Point => {
      const w = (t - ta) / (tb - ta);
      return { x: pa.x + (pb.x - pa.x) * w, y: pa.y + (pb.y - pa.y) * w };
    };
    const a1 = mix(p0, p1, t0, t1);
    const a2 = mix(p1, p2, t1, t2);
    const a3 = mix(p2, p3, t2, t3);
    const b1 = mix(a1, a2, t0, t2);
    const b2 = mix(a2, a3, t1, t3);
    const c = mix(b1, b2, t1, t2);
    out({ ...lerpSample(p1, p2, u), x: c.x, y: c.y });
  }
}

function quad(a: Point, wa: number, b: Point, wb: number): [Point, Point, Point, Point] | undefined {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return undefined;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  return [
    { x: a.x + nx * wa, y: a.y + ny * wa },
    { x: b.x + nx * wb, y: b.y + ny * wb },
    { x: b.x - nx * wb, y: b.y - ny * wb },
    { x: a.x - nx * wa, y: a.y - ny * wa },
  ];
}

export function createLiveOutline(tool: Tool, style: LiveOutlineStyle): LiveOutline {
  const meta: StrokeMeta = { id: "live", tool, color: "", baseWidth: style.baseWidth, seed: style.seed ?? 0, device: style.device ?? "pencil" };
  const width = sampleWidthFor(meta, {
    ...(style.profile ? { profile: style.profile } : {}),
    ...(style.pressure ? { pressure: style.pressure } : {}),
  });
  const segments = Math.max(1, Math.floor(style.smoothSegments ?? 4));
  const spacing = style.spacing ?? Math.max(0.5, style.baseWidth / 4);
  if (!(spacing > 0)) throw new RangeError("createLiveOutline: spacing must be above 0");
  const precision = style.precision ?? 2;

  let work = 0;
  /** The captured samples, deduplicated as strokePath does. */
  const pts: Sample[] = [];
  /** The next Catmull-Rom segment to make; segment i runs from pts[i] to pts[i + 1]. */
  let seg = 0;
  /** The resampled points, their eased speeds, half-widths and opacities so far. */
  const out: Sample[] = [];
  const eased: number[] = [];
  const halfs: number[] = [];
  const alphas: number[] = [];
  let alphaSum = 0;
  /** The last smoothed point fed to the resampler, and the distance carried past the last resampled point. */
  let fedLast: Sample | undefined;
  let fedCount = 0;
  let carried = 0;
  /** Points already given out as discs, with the band to the one before. */
  let drawn = 0;
  let finished: StrokePath | undefined;

  const feed = (p: Sample): void => {
    work++;
    fedCount++;
    if (fedLast === undefined) {
      out.push(p);
      fedLast = p;
      return;
    }
    const a = fedLast;
    const d = distance(a, p);
    let along = spacing - carried;
    while (along <= d) {
      work++;
      out.push(lerpSample(a, p, along / d));
      along += spacing;
    }
    carried = d - (along - spacing);
    fedLast = p;
  };

  /** pts[i] reflected past the ends, as smooth() reads it; past the end only once the stroke is over. */
  const get = (i: number): Point => {
    const n = pts.length;
    if (i < 0) return { x: 2 * pts[0]!.x - pts[1]!.x, y: 2 * pts[0]!.y - pts[1]!.y };
    if (i >= n) return { x: 2 * pts[n - 1]!.x - pts[n - 2]!.x, y: 2 * pts[n - 1]!.y - pts[n - 2]!.y };
    return pts[i]!;
  };

  const smoothSegment = (i: number): void => {
    if (i === 0) feed(pts[0]!);
    catmullRom(get(i - 1), pts[i]!, pts[i + 1]!, get(i + 2), segments, feed);
    feed(pts[i + 1]!);
  };

  /** The width of out[i], once out[i + 1] is known or the stroke is over. */
  const widthAt = (i: number): void => {
    work++;
    const last = out.length - 1;
    const e = easedSpeed(i === 0 ? 0 : eased[i - 1]!, i, out[Math.max(0, i - 1)]!, out[Math.min(last, i + 1)]!);
    const w = width(out[i]!, e);
    eased[i] = e;
    if (i < alphas.length) alphaSum -= alphas[i]!;
    halfs[i] = w.half;
    alphas[i] = w.alpha;
    alphaSum += w.alpha;
  };

  const opacity = (): number => (alphas.length === 0 ? 1 : alphaSum / alphas.length);

  const piece = (points: readonly Point[], widths: readonly number[], linkFirst: boolean, alpha: number): LivePiece => {
    const discs: LiveDisc[] = [];
    const quads: [Point, Point, Point, Point][] = [];
    points.forEach((p, k) => {
      work++;
      if (k > 0 || !linkFirst) discs.push({ x: p.x, y: p.y, r: widths[k]! });
      if (k > 0) {
        const q = quad(points[k - 1]!, widths[k - 1]!, p, widths[k]!);
        if (q) quads.push(q);
      }
    });
    return { discs, quads, opacity: alpha };
  };

  /** push's steps without the piece: the samples taken, smoothed and resampled, the widths that are final found. */
  const take = (samples: readonly Sample[]): void => {
    for (const s of samples) {
      work++;
      const prev = pts[pts.length - 1];
      // Only the newest sample is ever replaced, and nothing has used it but by its position.
      if (prev !== undefined && prev.x === s.x && prev.y === s.y) pts[pts.length - 1] = s;
      else pts.push(s);
      // Segment i is final once pts[i + 2] is there: the curve reads that point's position only.
      while (pts.length >= 3 && seg <= pts.length - 3) smoothSegment(seg++);
    }
    const from = halfs.length;
    for (let i = from; i < out.length - 1; i++) widthAt(i);
  };

  /** finish's steps: the rest smoothed, the last point kept, the outline made. It changes the state; current() puts it back. */
  const complete = (): LiveShape => {
    const n = pts.length;
    if (n < 3) for (const p of pts) feed(p);
    else while (seg <= n - 2) smoothSegment(seg++);
    // The resampler always keeps the last point, as resample() does.
    let redo = halfs.length;
    const last = fedLast;
    const tailPoint = out[out.length - 1];
    if (fedCount > 1 && last !== undefined && tailPoint !== undefined && (tailPoint.x !== last.x || tailPoint.y !== last.y || tailPoint.t !== last.t)) {
      if (distance(tailPoint, last) < spacing * 1e-6) {
        out[out.length - 1] = last;
        redo = Math.min(redo, Math.max(0, out.length - 2));
      } else out.push(last);
    }
    for (let i = redo; i < out.length; i++) widthAt(i);
    let pad = -Infinity;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < out.length; i++) {
      const p = out[i]!;
      if (halfs[i]! > pad) pad = halfs[i]!;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return {
      polygon: outlinePolygon({ points: out, halfWidths: halfs }),
      // Summed in order, as strokePath does, so the two agree to the last bit.
      opacity: alphas.length === 0 ? 1 : alphas.reduce((a, b) => a + b, 0) / alphas.length,
      bounds: out.length === 0 ? undefined : { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad },
    };
  };

  const asPath = (s: LiveShape): StrokePath => ({ d: polygonToPath(s.polygon, { precision }), centerline: centerlinePath(pts, { precision }), opacity: s.opacity, bounds: s.bounds });

  return {
    push(samples) {
      if (finished) throw new Error("createLiveOutline: push after finish");
      take(samples);
      const start = Math.max(0, drawn - 1);
      const p = piece(out.slice(start, halfs.length), halfs.slice(start, halfs.length), drawn > 0, opacity());
      drawn = halfs.length;
      return p;
    },
    tail(predicted = []) {
      const chain: Sample[] = [];
      const add = (s: Sample): void => {
        const prev = chain[chain.length - 1];
        if (prev === undefined || prev.x !== s.x || prev.y !== s.y) chain.push(s);
      };
      if (drawn > 0) add(out[drawn - 1]!);
      for (let i = drawn; i < out.length; i++) add(out[i]!);
      if (fedLast !== undefined) add(fedLast);
      for (let i = fedLast === undefined ? 0 : seg + 1; i < pts.length; i++) add(pts[i]!);
      for (const s of predicted) add(s);
      const speed = eased.length > 0 ? eased[eased.length - 1]! : 0;
      const widths = chain.map((s, k) => (k === 0 && drawn > 0 ? halfs[drawn - 1]! : width(s, speed).half));
      return piece(chain, widths, false, alphas.length > 0 ? opacity() : chain.length > 0 ? width(chain[0]!, speed).alpha : 1);
    },
    finish() {
      if (finished) return finished;
      finished = asPath(complete());
      return finished;
    },
    current(pending = []) {
      if (finished) return finished;
      return withPending(pending, () => {
        const shape = complete();
        return asPath(shape);
      });
    },
    currentShape(pending = []) {
      if (finished) throw new Error("createLiveOutline: currentShape after finish");
      return withPending(pending, complete);
    },
    get work() {
      return work;
    },
  };

  /** Runs `make` as if the pending samples were taken and the stroke ended, then puts every part of the state back. */
  function withPending<T>(pending: readonly Sample[], make: () => T): T {
    {
      // Everything complete() and take() may change lies at or past `cut` (the last two points whose
      // widths are known, and later); it is put back as it was, with the counters.
      const cut = Math.max(0, Math.min(out.length, halfs.length) - 2);
      const kept = {
        out: out.slice(cut), eased: eased.slice(cut), halfs: halfs.slice(cut), alphas: alphas.slice(cut),
        alphaSum, fedLast, fedCount, carried, seg, work, n: pts.length, lastPt: pts[pts.length - 1],
      };
      take(pending);
      const path = make();
      out.length = cut;
      out.push(...kept.out);
      eased.length = cut;
      eased.push(...kept.eased);
      halfs.length = cut;
      halfs.push(...kept.halfs);
      alphas.length = cut;
      alphas.push(...kept.alphas);
      alphaSum = kept.alphaSum;
      fedLast = kept.fedLast;
      fedCount = kept.fedCount;
      carried = kept.carried;
      seg = kept.seg;
      work = kept.work;
      pts.length = kept.n;
      if (kept.lastPt !== undefined) pts[kept.n - 1] = kept.lastPt;
      return path;
    }
  }
}

/** A live piece as SVG path text, for Path2D or a path element: discs as two arcs, bands as polygons. */
export function livePiecePath(piece: LivePiece, precision = 2): string {
  const f = 10 ** precision;
  const n = (v: number): string => String(Math.round(v * f) / f + 0);
  const parts: string[] = [];
  for (const d of piece.discs) {
    parts.push(`M${n(d.x + d.r)} ${n(d.y)}A${n(d.r)} ${n(d.r)} 0 1 0 ${n(d.x - d.r)} ${n(d.y)}A${n(d.r)} ${n(d.r)} 0 1 0 ${n(d.x + d.r)} ${n(d.y)}Z`);
  }
  for (const q of piece.quads) parts.push(`M${q.map((p) => `${n(p.x)} ${n(p.y)}`).join("L")}Z`);
  return parts.join("");
}
