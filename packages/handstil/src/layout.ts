/**
 * Writing that fills a box: the size and the line breaks are chosen by measuring the real
 * writing for the seed, with each letter's own width, gap and context shift, so what was
 * measured is exactly what is drawn.
 */
import { HandError, type Hand, type ToolProfile } from "./form.ts";
import type { Stroke, WidthProfile } from "./linje.ts";
import { toSvg } from "./svg.ts";
import { findTool } from "./tool.ts";
import {
  type CharBox,
  charsOf,
  checkSeed,
  compose,
  type ComposeState,
  type Item,
  itemsFor,
  mergeSettings,
  messOf,
  type SettingsOverride,
  START,
} from "./write.ts";

export type Align = "left" | "center" | "right";
export const ALIGNS: readonly Align[] = ["left", "center", "right"];

/** The longest text fitText takes: it measures each line many times while it searches. */
export const MAX_FIT_TEXT = 4000;

export interface FitTextOptions {
  /** Width of the box, in output units. */
  readonly width: number;
  /** Height of the box; without it the block may be as tall as its lines need. */
  readonly height?: number;
  readonly maxLines?: number;
  /** Default "left". */
  readonly align?: Align;
  /** Smallest and largest size tried, in output units per em. */
  readonly minSize: number;
  readonly maxSize: number;
  readonly seed: number;
  readonly clean?: number;
  readonly tool?: string | ToolProfile;
  readonly settings?: SettingsOverride;
  readonly idPrefix?: string;
  /** Title of the SVG for a screen reader; default the text. */
  readonly title?: string;
}

export interface FittedText {
  readonly strokes: readonly Stroke[];
  readonly svg: string;
  readonly boxes: readonly CharBox[];
  /** The size chosen, in output units per em. */
  readonly size: number;
  /** The text as laid out: runs of spaces made one, a line break where each line ends. */
  readonly lines: readonly string[];
  /** The box: the width asked for, and the height asked for or the block's own. */
  readonly width: number;
  readonly height: number;
  /** False when even minSize overflows; the writing is then laid at minSize and runs over. */
  readonly fits: boolean;
  readonly widthProfile: WidthProfile;
}

interface Extent {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Ink and advance boxes of one composed part, in em at size 1, with the pen's half width. */
function extentOf(boxes: readonly CharBox[], pad: number, hand: Hand): Extent {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const b of boxes) {
    if (b.key === undefined) continue;
    left = Math.min(left, b.x, (b.ink?.minX ?? b.x) - pad);
    right = Math.max(right, b.x + b.width, (b.ink?.maxX ?? b.x) + pad);
    top = Math.min(top, b.baseline - hand.metrics.ascent, (b.ink?.minY ?? b.baseline) - pad);
    bottom = Math.max(bottom, b.baseline + hand.metrics.descent, (b.ink?.maxY ?? b.baseline) + pad);
  }
  return Number.isFinite(left) ? { left, right, top, bottom } : { left: 0, right: 0, top: -hand.metrics.ascent, bottom: hand.metrics.descent };
}

/** Words of one paragraph: [first, end) item indexes in the whole text. */
type Word = readonly [number, number];

interface Plan {
  /** For each line, its item range [first, end) in the normalised text, and its extent in em. */
  readonly lines: readonly { readonly first: number; readonly end: number; readonly extent: Extent }[];
  readonly breaks: ReadonlySet<number>;
  /** The widest line fits the width. */
  readonly within: boolean;
}

/** Runs of spaces and tabs made one space, and spaces at line ends dropped; line breaks kept. */
export function normaliseText(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n");
}

/**
 * Lays the words greedily into lines no wider than `avail` em, measuring each candidate line by
 * composing it in place; a word wider than a line gets a line of its own, and `within` says so.
 */
function plan(options: { items: readonly Item[]; compose: (items: readonly Item[], from: ComposeState) => ReturnType<typeof compose>; avail: number; pad: number; hand: Hand }): Plan {
  const { items, avail, pad, hand } = options;
  const lines: { first: number; end: number; extent: Extent }[] = [];
  const breaks = new Set<number>();
  let within = true;
  let from: ComposeState = START;
  let first = 0;
  // Paragraphs end at a line break item; a space item separates words.
  while (first <= items.length) {
    let end = first;
    while (end < items.length && items[end]!.kind !== "newline") end += 1;
    const words: Word[] = [];
    let w = first;
    while (w < end) {
      let e = w;
      while (e < end && items[e]!.kind !== "space") e += 1;
      words.push([w, e]);
      w = e + 1;
    }
    let lineFirst = first;
    let lineFrom = from;
    let best: { end: number; extent: Extent } | undefined;
    const close = (lineEnd: number, extent: Extent, breakAt: number | undefined): void => {
      lines.push({ first: lineFirst, end: lineEnd, extent });
      if (extent.right - extent.left > avail + 1e-9) within = false;
      // Compose through the break so the next line starts as it will in the whole text.
      const through = breakAt === undefined ? lineEnd : breakAt + 1;
      const item = breakAt === undefined ? [] : [{ kind: "newline", char: "\n" } as const];
      lineFrom = options.compose([...items.slice(lineFirst, lineEnd), ...item], lineFrom).end;
      lineFirst = through;
    };
    let k = 0;
    while (k < words.length) {
      const [, e] = words[k]!;
      const part = options.compose(items.slice(lineFirst, e), lineFrom);
      const extent = extentOf(part.boxes, pad, hand);
      if (best === undefined || extent.right - extent.left <= avail + 1e-9) {
        best = { end: e, extent };
        k += 1;
        continue;
      }
      // This word does not fit: the line ends at the space before it.
      const at = best.end;
      breaks.add(at);
      close(at, best.extent, at);
      best = undefined;
    }
    if (best) close(best.end, best.extent, undefined);
    else if (words.length === 0) close(first, extentOf([], pad, hand), undefined);
    if (end >= items.length) break;
    // The paragraph's own line break.
    from = options.compose([{ kind: "newline", char: "\n" }], lineFrom).end;
    first = end + 1;
  }
  return { lines, breaks, within };
}

/**
 * Picks the largest size from minSize to maxSize at which the text, broken into lines, fits the
 * width, the height and the line count, and writes it. Sizes are searched by halving; the
 * breaks at each size come from measuring the real writing.
 */
export function fitText(text: string, hand: Hand, options: FitTextOptions): FittedText {
  checkSeed(options.seed);
  messOf(options.clean);
  const align = options.align ?? "left";
  if (!ALIGNS.includes(align)) throw new HandError({ path: "align", problem: `must be one of ${ALIGNS.join(", ")}` });
  const positive = (v: number | undefined, path: string): void => {
    if (v !== undefined && !(typeof v === "number" && Number.isFinite(v) && v > 0)) throw new HandError({ path, problem: "must be a positive number" });
  };
  positive(options.width, "width");
  positive(options.height, "height");
  positive(options.minSize, "minSize");
  positive(options.maxSize, "maxSize");
  if (options.maxSize < options.minSize) throw new HandError({ path: "maxSize", problem: "must be at least minSize" });
  if (options.maxLines !== undefined && !(Number.isInteger(options.maxLines) && options.maxLines >= 1)) {
    throw new HandError({ path: "maxLines", problem: "must be a whole number of at least 1" });
  }
  const normal = normaliseText(text);
  const chars = charsOf(normal);
  if (chars.length > MAX_FIT_TEXT) throw new HandError({ path: "text", problem: `longer than ${MAX_FIT_TEXT} characters` });
  const settings = mergeSettings(hand.settings, options.settings);
  const items = itemsFor(chars, hand, options.seed);
  const pad = findTool({ hand, ...(options.tool ? { tool: options.tool } : {}) }).width / 2;
  const base = {
    hand,
    settings,
    seed: options.seed,
    ...(options.tool !== undefined ? { tool: options.tool } : {}),
    ...(options.clean !== undefined ? { clean: options.clean } : {}),
  };
  // Layout is in em and does not depend on size, so measuring at size 1 serves every size.
  const measure = (part: readonly Item[], from: ComposeState) => compose({ ...base, items: part, from, x: 0, y: 0, size: 1, idPrefix: "m" });
  const plans = new Map<number, Plan>();
  const planAt = (size: number): Plan => {
    const avail = options.width / size;
    let p = plans.get(avail);
    if (!p) {
      p = plan({ items, compose: measure, avail, pad, hand });
      plans.set(avail, p);
    }
    return p;
  };
  const blockOf = (p: Plan): { top: number; bottom: number } => {
    let top = Infinity;
    let bottom = -Infinity;
    p.lines.forEach((l) => {
      top = Math.min(top, l.extent.top);
      bottom = Math.max(bottom, l.extent.bottom);
    });
    return { top, bottom };
  };
  const fits = (size: number): boolean => {
    const p = planAt(size);
    if (!p.within) return false;
    if (options.maxLines !== undefined && p.lines.length > options.maxLines) return false;
    if (options.height !== undefined) {
      const b = blockOf(p);
      if ((b.bottom - b.top) * size > options.height + 1e-9) return false;
    }
    return true;
  };
  let size = options.maxSize;
  let ok = fits(size);
  if (!ok) {
    let lo = options.minSize;
    let hi = options.maxSize;
    ok = fits(lo);
    if (ok) {
      for (let i = 0; i < 24 && hi - lo > 1e-3 * lo; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
    }
    size = lo;
  }
  const p = planAt(size);
  const avail = options.width / size;
  const offsets = p.lines.map((l) => {
    const w = l.extent.right - l.extent.left;
    if (align === "left") return -l.extent.left;
    if (align === "right") return avail - l.extent.right;
    return (avail - w) / 2 - l.extent.left;
  });
  const laid = items.map((it, i): Item => (p.breaks.has(i) ? { kind: "newline", char: "\n" } : it));
  const block = blockOf(p);
  const out = compose({
    ...base,
    items: laid,
    x: 0,
    y: -block.top * size,
    size,
    lineOffsets: offsets,
    idPrefix: options.idPrefix ?? "h",
  });
  const height = options.height ?? (block.bottom - block.top) * size;
  const lines = laid.map((it) => it.char).join("").split("\n");
  return {
    strokes: out.strokes,
    svg: toSvg({ strokes: out.strokes, title: options.title ?? normal, profile: out.widthProfile, box: { x: 0, y: 0, width: options.width, height } }),
    boxes: out.boxes,
    size,
    lines,
    width: options.width,
    height,
    fits: ok,
    widthProfile: out.widthProfile,
  };
}
