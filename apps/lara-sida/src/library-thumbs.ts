/**
 * The Library's preview of a page: a small picture of its ink and its converted results on its paper,
 * made by the notebook when edits settle and when the page is left, and by the Library for a page
 * that has none yet. Only what changed is drawn: a cheap signature of the page is kept per device,
 * and a page whose signature is the one last drawn is not drawn again.
 *
 * The picture fits the written part, not the whole page: the ink's left and top edge, wide enough for its width and,
 * up to TALL_FIT times that, its height (at least MIN_WORLD units, so a single line is not blown up), 480 x 360 pixels, a PNG of at most 40 KB (smaller sizes are tried when it is
 * larger). A page that follows light and dark is drawn on white, the ink as it shows on white; the
 * Library turns it over in dark.
 *
 * The scheduler (createThumbs) is plain logic over a clock and a store given to it; the drawing goes
 * to a Painter, a few 2D calls, so both are tested without a browser.
 */
import { type Stroke, strokePath } from "linje";
import type { Region, RegionResult } from "./canvas-api.ts";
import { type Paper, paperMarks } from "./canvas-prefs.ts";
import { resultPlace, shownAs, type ShowMode } from "./canvas-regions.ts";
import { ruleOn, shownInk } from "./paper.ts";

export const THUMB_WIDTH = 480;
export const THUMB_HEIGHT = 360;
export const THUMB_MAX_BYTES = 40 * 1024;
/** The sizes tried, largest first, until the PNG fits. */
export const THUMB_SIZES: readonly (readonly [number, number])[] = [[480, 360], [360, 270], [240, 180]];
/** How long after the last edit the preview is drawn. */
export const SETTLE_MS = 2500;
/** Room around the ink, in canvas units. */
export const THUMB_PAD = 24;
/**
 * The narrowest stretch of canvas a preview shows, in canvas units: about half an iPad page, so a few lines of
 * handwriting fill the tile and read at card size, while one short line is not blown up.
 */
export const MIN_WORLD = 600;
/** How much wider than the ink the view may grow to show all of the ink's height; a long page shows its top. */
export const TALL_FIT = 1.25;
/** The least size of a converted result's words in a preview, in image pixels (about 7 CSS px on a tile). */
export const THUMB_TEXT_PX = 18;
/** Where this device keeps the signature last drawn for each page. */
export const sigKey = (page: string): string => "lara-thumb-sig:" + page;

/** What a preview shows, as the notebook holds it. */
export interface ThumbSnapshot {
  /** The visible strokes, oldest first. */
  readonly strokes: readonly Stroke[];
  readonly regions: readonly Region[];
  /** The paper's colour, or null when the page follows light and dark. */
  readonly paper: string | null;
  /** A stored stroke colour to the colour the page paints it in. */
  readonly ink: (stored: string) => string;
  /** The paper's ruling, as the page draws it under the ink; plain when left out. */
  readonly pattern?: Paper;
  /** How each section shows on this device (canvas-regions.ts shownAs); its own kept choice when left out. */
  readonly show?: (r: Region) => ShowMode;
  /**
   * The decoded picture kept under a blob key (a section kept as a picture whose own ink is gone), or null when it is not
   * loaded yet. Left out: no stored picture is drawn. A picture that is not there is skipped, and the signature does not
   * count it as drawn, so the preview is drawn again once it is.
   */
  readonly pictures?: (blob: string) => CanvasImageSource | null;
}

/** The ruling's colour on white paper: the page's --rule (canvas-look.ts). */
export const THUMB_RULE = "rgba(27,26,24,.10)";
/** The ruling is drawn faint, as the page draws it. */
const RULE_ALPHA = 0.22;

const modeOf = (s: ThumbSnapshot, r: Region): ShowMode => s.show?.(r) ?? shownAs(r, undefined);

/**
 * The sections whose stored picture the preview shows: kept as a picture, the picture named, none of their own ink left on
 * the page (as the notebook draws it: pictureResult), and their result not hidden.
 */
export function pictureRegions(s: ThumbSnapshot): Region[] {
  const own = new Set(s.strokes.map((st) => st.meta.id));
  return s.regions.filter((r) => r.result?.kind === "image" && r.image !== undefined && !r.strokeIds.some((id) => own.has(id)) && resultPlace(r, modeOf(s, r)) !== null);
}

/** The blob keys the preview needs decoded before it is drawn: for the page to load, then pass in `pictures`. */
export const pictureBlobs = (s: ThumbSnapshot): string[] => [...new Set(pictureRegions(s).map((r) => r.image!.blob))];

/** A short signature of what the preview shows: the strokes (count, and each one's first point and size), the sections' states and the paper. */
export function thumbSignature(s: ThumbSnapshot): string {
  let h = 0;
  for (const st of s.strokes) {
    const p = st.samples[0];
    h = (h * 31 + st.samples.length + Math.round((p?.x ?? 0) * 10) * 7 + Math.round((p?.y ?? 0) * 10) * 13) % 2_147_483_647;
  }
  let r = 0;
  for (const g of s.regions) r = (r * 31 + g.changed + (g.state === "converted" ? 1 : 0) + ["ink", "result", "both", "hand"].indexOf(modeOf(s, g)) * 2) % 2_147_483_647;
  const kept = pictureRegions(s);
  // Only when a stored picture is in view, so every other page's signature is as it was; a picture is counted once it is loaded.
  const pics = kept.length === 0 ? "" : "." + kept.map((g) => (s.pictures?.(g.image!.blob) != null ? "1" : "0")).join("");
  return s.strokes.length + "." + h + "." + s.regions.length + "." + r + "." + (s.paper ?? "auto") + "." + (s.pattern ?? "plain") + pics;
}

export const isEmpty = (s: ThumbSnapshot): boolean => s.strokes.length === 0 && s.regions.length === 0;

// ---- drawing -------------------------------------------------------------------------------------

/** The few calls a preview needs; the page gives a 2D canvas, a test a recorder. */
export interface Painter {
  /** Canvas units to pixels from here on: x' = (x - dx) * scale. */
  view(scale: number, dx: number, dy: number): void;
  rect(x: number, y: number, w: number, h: number, colour: string): void;
  path(d: string, colour: string, alpha: number): void;
  text(line: string, x: number, y: number, size: number, colour: string, maxWidth: number): void;
  /** The paper's ruling: lines [x1, y1, x2, y2] and dots [x, y], faint, about one image pixel wide. */
  /** A decoded picture in a box of canvas units. */
  picture(image: CanvasImageSource, x: number, y: number, w: number, h: number): void;
  marks(lines: readonly (readonly [number, number, number, number])[], dots: readonly (readonly [number, number])[], colour: string, alpha: number): void;
}

export interface ThumbPlan {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly x: number;
  readonly y: number;
  readonly background: string;
  /** What the server keeps: "auto" or the paper as #rrggbb. */
  readonly paper: string;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Where the preview looks: the ink's left and top edge; wide enough for the ink's width (never under MIN_WORLD) and,
 * when the ink is tall, for its height too, up to TALL_FIT times that width; the paper behind.
 */
export function thumbPlan(s: ThumbSnapshot, width = THUMB_WIDTH, height = THUMB_HEIGHT): ThumbPlan {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const st of s.strokes) {
    for (const p of st.samples) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  for (const r of s.regions) {
    minX = Math.min(minX, r.rect.x);
    minY = Math.min(minY, r.rect.y);
    maxX = Math.max(maxX, r.rect.x + r.rect.w);
    maxY = Math.max(maxY, r.rect.y + r.rect.h);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = MIN_WORLD;
    maxY = 0;
  }
  const across = Math.max(MIN_WORLD, maxX - minX + 2 * THUMB_PAD);
  const down = ((maxY - minY + 2 * THUMB_PAD) * width) / height;
  const span = Math.max(across, Math.min(down, across * TALL_FIT));
  const paper = s.paper !== null && HEX.test(s.paper) ? s.paper.toLowerCase() : "auto";
  return { width, height, scale: width / span, x: minX - THUMB_PAD, y: minY - THUMB_PAD, background: paper === "auto" ? "#ffffff" : paper, paper };
}

/** A converted result as lines of plain text for a preview: LaTeX made readable, never sent anywhere. */
export function resultLines(r: RegionResult): string[] {
  const text = r.kind === "text" ? (r.text ?? "") : r.kind === "latex" ? readableLatex(r.latex ?? "") : r.kind === "lean" ? (r.lean?.statement ?? "") : r.kind === "graph" ? (r.graph?.nodes ?? []).map((n) => n.label).join(" · ") : "";
  return text
    .split(/\n|\\\\/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .slice(0, 12);
}

const SYMBOLS: Readonly<Record<string, string>> = {
  cdot: "·", times: "×", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", infty: "∞", pi: "π", alpha: "α", beta: "β", gamma: "γ", delta: "δ", theta: "θ", lambda: "λ",
  mu: "μ", sigma: "σ", phi: "φ", omega: "ω", Delta: "Δ", Sigma: "Σ", sum: "Σ", int: "∫", to: "→", rightarrow: "→", Rightarrow: "⇒", in: "∈", forall: "∀", exists: "∃", partial: "∂",
};
const SUP: Readonly<Record<string, string>> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", n: "ⁿ", "+": "⁺", "-": "⁻" };

/** LaTeX as a reader would say it in plain symbols: \frac{a}{b} is a/b, x^{2} is x², \sqrt{x} is √x. */
export function readableLatex(latex: string): string {
  let t = latex.replace(/\\left|\\right|\\displaystyle|&/g, " ");
  for (let i = 0; i < 4; i++) t = t.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a: string, b: string) => (a.length > 1 ? "(" + a + ")" : a) + "/" + (b.length > 1 ? "(" + b + ")" : b));
  t = t.replace(/\\sqrt\{([^{}]*)\}/g, "√($1)");
  t = t.replace(/\^\{([^{}]*)\}|\^(.)/g, (m, a: string | undefined, b: string | undefined) => {
    const s = a ?? b ?? "";
    return [...s].every((c) => SUP[c] !== undefined) ? [...s].map((c) => SUP[c]).join("") : "^" + s;
  });
  t = t.replace(/_\{([^{}]*)\}/g, "_$1");
  t = t.replace(/\\([A-Za-z]+)/g, (_, name: string) => SYMBOLS[name] ?? name);
  return t.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Where a section's result shows on the page, by the page's own rule (canvas-regions.ts resultPlace): over its ink
 * (the ink hidden), beside it (just under it, the ink kept), or not at all. A kept picture is its ink drawn again, so
 * the preview draws that ink as it is.
 */
function placeOf(s: ThumbSnapshot, r: Region): "over" | "beside" | null {
  if (r.result === undefined || r.result.kind === "image") return null;
  return resultPlace(r, modeOf(s, r));
}

/** Draws the preview: the paper and its ruling, the ink not under a shown result, and each shown result's words in its place. */
export function paintThumb(s: ThumbSnapshot, plan: ThumbPlan, painter: Painter): void {
  painter.view(1, 0, 0);
  painter.rect(0, 0, plan.width, plan.height, plan.background);
  painter.view(plan.scale, plan.x, plan.y);
  if (s.pattern !== undefined && s.pattern !== "plain") {
    const seen = { minX: plan.x, minY: plan.y, maxX: plan.x + plan.width / plan.scale, maxY: plan.y + plan.height / plan.scale };
    const m = paperMarks(s.pattern, seen, plan.scale);
    painter.marks(m.lines, m.dots, ruleOn(plan.background, THUMB_RULE), RULE_ALPHA);
  }
  const covered = new Set<string>();
  const results = s.regions.filter((r) => placeOf(s, r) === "over");
  const beside = s.regions.filter((r) => placeOf(s, r) === "beside");
  for (const r of results) for (const id of r.strokeIds) covered.add(id);
  const bottom = plan.y + plan.height / plan.scale;
  const colours = new Map<string, string>();
  for (const st of s.strokes) {
    if (covered.has(st.meta.id)) continue;
    // Out of the picture below: not drawn.
    if ((st.samples[0]?.y ?? 0) > bottom + 200) continue;
    let c = colours.get(st.meta.color);
    if (c === undefined) colours.set(st.meta.color, (c = shownInk(s.ink(st.meta.color), plan.background)));
    const p = strokePath(st);
    if (p.d !== "") painter.path(p.d, c, p.opacity);
  }
  // A section kept as a picture whose ink is gone: its stored picture, in its box (just under it with "both"), when loaded.
  for (const r of pictureRegions(s)) {
    const img = s.pictures?.(r.image!.blob) ?? null;
    if (img === null) continue;
    const under = resultPlace(r, modeOf(s, r)) === "beside";
    painter.picture(img, r.rect.x, r.rect.y + (under ? r.rect.h + 8 : 0), Math.max(1, r.rect.w), Math.max(1, r.rect.h));
  }
  const words = shownInk(s.ink("currentColor"), plan.background);
  for (const r of results) {
    painter.rect(r.rect.x, r.rect.y, r.rect.w, r.rect.h, plan.background);
    const lines = resultLines(r.result!);
    const size = resultSize(r, lines.length, plan.scale);
    lines.forEach((l, i) => painter.text(l, r.rect.x + 6, r.rect.y + size * (1.1 + i * 1.3), size, words, textRoom(r, plan)));
  }
  // "Both": the ink stays and the result shows just under it, as the page sets it.
  for (const r of beside) {
    const lines = resultLines(r.result!);
    const size = resultSize(r, lines.length, plan.scale);
    const top = r.rect.y + r.rect.h + 8;
    lines.forEach((l, i) => painter.text(l, r.rect.x + 6, top + size * (1.1 + i * 1.3), size, words, textRoom(r, plan)));
  }
}

/** A result's words' size in canvas units: as the page sets them in their box, but never under THUMB_TEXT_PX in the picture. */
export function resultSize(r: Region, lines: number, scale: number): number {
  return Math.max(12, Math.min(34, r.rect.h / Math.max(1, lines) / 1.3), THUMB_TEXT_PX / scale);
}

/** How far a result's words may run, in canvas units: to the picture's right edge, so they are never squeezed into their box. */
const textRoom = (r: Region, plan: ThumbPlan): number => Math.max(10, r.rect.w - 12, plan.x + plan.width / plan.scale - r.rect.x - 12);

/** The least width a line of ink has in a preview, in image pixels: a tile shows the 480 px image at about 190 CSS px, so 5 stays near 2 px on screen. */
export const THUMB_LINE_PX = 5;

/** A Painter over a 2D canvas context. */
export function canvasPainter(g: CanvasRenderingContext2D): Painter {
  let scale = 1;
  return {
    view: (k, dx, dy) => {
      scale = k;
      g.setTransform(k, 0, 0, k, -dx * k, -dy * k);
    },
    rect: (x, y, w, h, colour) => {
      g.globalAlpha = 1;
      g.fillStyle = colour;
      g.fillRect(x, y, w, h);
    },
    path: (d, colour, alpha) => {
      g.globalAlpha = alpha;
      g.fillStyle = colour;
      const p = new Path2D(d);
      g.fill(p);
      // Round the outline out to the least width, so the shrunk ink does not fade to a hairline.
      g.strokeStyle = colour;
      g.lineWidth = THUMB_LINE_PX / scale;
      g.lineJoin = "round";
      g.lineCap = "round";
      g.stroke(p);
    },
    picture: (image, x, y, w, h) => {
      g.globalAlpha = 1;
      g.drawImage(image, x, y, w, h);
    },
    marks: (lines, dots, colour, alpha) => {
      g.globalAlpha = alpha;
      g.strokeStyle = g.fillStyle = colour;
      g.lineWidth = 1.5 / scale;
      g.beginPath();
      for (const [x1, y1, x2, y2] of lines) {
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
      }
      g.stroke();
      g.beginPath();
      const r = 1.6 / scale;
      for (const [x, y] of dots) {
        g.moveTo(x + r, y);
        g.arc(x, y, r, 0, 2 * Math.PI);
      }
      g.fill();
    },
    text: (line, x, y, size, colour, maxWidth) => {
      g.globalAlpha = 1;
      g.fillStyle = colour;
      g.font = Math.round(size) + "px ui-serif, Georgia, serif";
      g.fillText(line, x, y, maxWidth);
    },
  };
}

export interface MadeThumb {
  /** The PNG as base64. */
  readonly png: string;
  readonly width: number;
  readonly height: number;
  readonly paper: string;
  readonly strokes: number;
}

/** The base64 text's size in bytes once decoded. */
export const base64Bytes = (b64: string): number => Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);

/** Draws and encodes the preview at once (toDataURL is synchronous, so this works while the page is being left); null when no size fits. */
export function makeThumb(s: ThumbSnapshot, canvas: () => HTMLCanvasElement = () => document.createElement("canvas")): MadeThumb | null {
  for (const [w, h] of THUMB_SIZES) {
    const c = canvas();
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    if (g === null) return null;
    const plan = thumbPlan(s, w, h);
    paintThumb(s, plan, canvasPainter(g));
    const url = c.toDataURL("image/png");
    const png = url.slice(url.indexOf(",") + 1);
    if (base64Bytes(png) <= THUMB_MAX_BYTES) return { png, width: w, height: h, paper: plan.paper, strokes: s.strokes.length };
  }
  return null;
}

// ---- when to draw --------------------------------------------------------------------------------

export interface ThumbsDeps {
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (id: unknown) => void;
  /** The signature last drawn for a page on this device. */
  readonly kept: { get(key: string): string | null; set(key: string, value: string): void };
  /** Draws and sends the preview, and resolves whether it was kept; leaving: the page is going, so it is sent so as to outlive it. */
  readonly make: (page: string, s: ThumbSnapshot, leaving: boolean) => Promise<boolean>;
}

export interface Thumbs {
  /** The page's edits have settled: a preview is drawn SETTLE_MS later, when it shows something new. */
  settled(page: string, snapshot: () => ThumbSnapshot): void;
  /** The page is being left: a preview not drawn yet is drawn now. */
  pageLeft(page: string, snapshot: () => ThumbSnapshot): void;
}

export function createThumbs(deps: ThumbsDeps): Thumbs {
  let timer: unknown = null;
  /** Pages this visit has seen hold something: an empty page is drawn only after it was emptied, never while it loads. */
  const seen = new Set<string>();
  /** The signature of the newest preview on its way for each page: not sent twice, and not yet said to be kept. */
  const sending = new Map<string, string>();
  const stop = (): void => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };
  /** The signature to draw, or null when nothing new is to be drawn. */
  const due = (page: string, s: ThumbSnapshot): string | null => {
    if (isEmpty(s) && !seen.has(page)) return null;
    if (!isEmpty(s)) seen.add(page);
    const sig = thumbSignature(s);
    return sig === (sending.get(page) ?? deps.kept.get(sigKey(page))) ? null : sig;
  };
  const draw = (page: string, s: ThumbSnapshot, sig: string, leaving: boolean): void => {
    // The signature is kept only once the preview is: one lost on its way (the Mac away as the page was left) is drawn
    // again on the next visit, never taken for done. The same picture again writes nothing on the server.
    sending.set(page, sig);
    deps.kept.set(sigKey(page), "");
    const done = (kept: boolean): void => {
      if (sending.get(page) !== sig) return;
      sending.delete(page);
      // Nothing where the "" above was: the note was deleted for good meanwhile, and this device keeps nothing of it (purged-notes.ts).
      if (kept && deps.kept.get(sigKey(page)) === "") deps.kept.set(sigKey(page), sig);
    };
    void deps.make(page, s, leaving).then(done, () => done(false));
  };
  return {
    settled(page, snapshot) {
      if (due(page, snapshot()) === null) return stop();
      stop();
      timer = deps.setTimer(() => {
        timer = null;
        const s = snapshot();
        const sig = due(page, s);
        if (sig !== null) draw(page, s, sig, false);
      }, SETTLE_MS);
    },
    pageLeft(page, snapshot) {
      stop();
      const s = snapshot();
      const sig = due(page, s);
      if (sig !== null) draw(page, s, sig, true);
    },
  };
}
