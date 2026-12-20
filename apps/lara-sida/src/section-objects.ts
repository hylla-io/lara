/**
 * A converted section as one object on the paper, as plain data: what of it shows at rest and what only on
 * demand, which sections a lasso takes whole, how a mixed selection is named and moved, which results are near
 * enough to the view to be kept in the page, how long its original ink is kept, and how a kept picture loses a
 * ground baked in the old paper colour. The page (ink-page.ts) draws what these decide.
 *
 * At rest a converted section is only its content: no outline, no dot. Its frame and its one small handle come on
 * demand (a tap, the Select tool, or the keyboard's focus) and go when the person taps elsewhere. A section being
 * read, or one that failed, keeps its status in sight; an unconverted one shows its dashed outline only while
 * sections are being marked.
 */
import type { InkOriginal, Region } from "./canvas-api.ts";
import { pointInPolygon } from "./lasso.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

// ---- what shows ----------------------------------------------------------------------------------

export interface ChromeContext {
  /** The Section tool is on: sections are being marked. */
  readonly marking: boolean;
  /** The section is selected (tapped, or picked with the Select tool). */
  readonly chosen: boolean;
  /** Its card or its convert sheet is open. */
  readonly open: boolean;
  /** Its handle has the keyboard's focus or the pointer over it. */
  readonly hot: boolean;
}

/** The outline a section's frame is drawn with: none, faint (a pencil line), plain (selected), busy (being read). */
export type OutlineLook = "none" | "faint" | "plain" | "busy";
export interface Chrome {
  readonly outline: OutlineLook;
  /** Whether its handle shows; hidden, it is still reached by the keyboard and shows when focused. */
  readonly handle: boolean;
}

/**
 * What of a section shows. At rest a converted section (and a typed block) is only its content; selected, it gets a
 * plain frame and its handle. Being read, failed, or changed on two devices, its status stays in sight. A section
 * not converted yet shows a faint outline and its handle only while sections are being marked.
 */
export function sectionChrome(r: Pick<Region, "state"> & { readonly conflict?: unknown }, c: ChromeContext): Chrome {
  if (r.state === "converting") return { outline: "busy", handle: true };
  if (c.chosen || c.open || c.hot) return { outline: "plain", handle: true };
  if (r.state === "failed" || r.conflict !== undefined) return { outline: "faint", handle: true };
  if (r.state === "ink" && c.marking) return { outline: "faint", handle: true };
  return { outline: "none", handle: false };
}

/** The alpha and colour of each outline look. */
export function outlineStyle(look: OutlineLook): { readonly alpha: number; readonly accent: boolean } | null {
  switch (look) {
    case "none":
      return null;
    case "faint":
      return { alpha: 0.28, accent: false };
    case "plain":
      return { alpha: 0.75, accent: true };
    case "busy":
      return { alpha: 0.9, accent: true };
  }
}

/**
 * A marked section with nothing in it: not converted, no result, and no ink. `has` says whether a stroke is on the
 * page; left out, only the section's own list counts (on opening a page, before its ink may be in).
 */
export function isEmptySection(r: Pick<Region, "state" | "strokeIds" | "result">, has?: (id: string) => boolean): boolean {
  if (r.state !== "ink" || r.result !== undefined) return false;
  return has === undefined ? r.strokeIds.length === 0 : !r.strokeIds.some(has);
}

// ---- the lasso takes whole sections ---------------------------------------------------------------

const inBox = (b: Box, p: Point, pad = 0): boolean => p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Whether two segments meet (touching counts). */
export function segmentsMeet(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Point, q: Point, r: Point): boolean => Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  return (d1 === 0 && on(c, d, a)) || (d2 === 0 && on(c, d, b)) || (d3 === 0 && on(a, b, c)) || (d4 === 0 && on(a, b, d));
}

function area(path: readonly Point[]): number {
  let sum = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) sum += (path[j]!.x + path[i]!.x) * (path[j]!.y - path[i]!.y);
  return Math.abs(sum) / 2;
}

/**
 * The sections a lasso touches, taken whole: the closed path and the section's box share any part (a corner inside
 * the path, a point of the path inside the box, or an edge crossing). A path enclosing less than tapArea is a tap,
 * which takes the section under its first point (within tapRadius). In the sections' order.
 */
export function sectionsInLasso(path: readonly Point[], sections: readonly { readonly id: string; readonly rect: Box }[], tap: { readonly area: number; readonly radius: number }): string[] {
  const first = path[0];
  if (first === undefined) return [];
  if (path.length < 3 || area(path) < tap.area) return sections.filter((s) => inBox(s.rect, first, tap.radius)).map((s) => s.id);
  return sections
    .filter(({ rect: r }) => {
      const corners: Point[] = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
      if (corners.some((c) => pointInPolygon(c, path))) return true;
      if (path.some((p) => inBox(r, p))) return true;
      for (let i = 0; i < path.length; i++) {
        const a = path[i]!;
        const b = path[(i + 1) % path.length]!;
        for (let k = 0; k < 4; k++) if (segmentsMeet(a, b, corners[k]!, corners[(k + 1) % 4]!)) return true;
      }
      return false;
    })
    .map((s) => s.id);
}

// ---- a mixed selection ---------------------------------------------------------------------------

const plural = (n: number, one: string, many: string): string => n + " " + (n === 1 ? one : many);

/** The select bar's words: "1 section selected", "2 sections and 3 strokes selected", "4 strokes selected". */
export function selectionWords(sections: number, strokes: number): string {
  if (sections === 0 && strokes === 0) return "";
  if (sections === 0) return plural(strokes, "stroke", "strokes") + " selected";
  if (strokes === 0) return plural(sections, "section", "sections") + " selected";
  return plural(sections, "section", "sections") + " and " + plural(strokes, "stroke", "strokes") + " selected";
}

/**
 * How a selection moves. Loose strokes alone move on the page (copies under new ids, one undo). Anything that holds
 * or is held by a section moves as one turn of the page's agent engine (ordna): the sections, their hidden ink and
 * the loose strokes by the same delta, the sections' stroke lists following their ink, one log entry group, one undo.
 */
export function movePlan(sel: { readonly sections: readonly string[]; readonly strokes: readonly string[] }, held: ReadonlySet<string>): { readonly via: "page" | "turn"; readonly refs: readonly string[] } {
  const refs = [...sel.sections.map((id) => "section:" + id), ...sel.strokes.map((id) => "stroke:" + id)];
  const turn = sel.sections.length > 0 || sel.strokes.some((id) => held.has(id));
  return { via: turn ? "turn" : "page", refs };
}

// ---- only what is near the view is in the page -----------------------------------------------------

/** Whether a box on the screen is within margin of the view (both in screen pixels): kept in the page, else set aside. */
export function nearView(box: Box, view: { readonly width: number; readonly height: number }, margin: number): boolean {
  return box.x + box.w >= -margin && box.y + box.h >= -margin && box.x <= view.width + margin && box.y <= view.height + margin;
}

// ---- how long the original ink is kept -----------------------------------------------------------

/** Settings › Storage's one choice of how long original ink stays; "Do not keep it" removes it once converted. */
export const ORIGINAL_CHOICES: readonly (readonly [InkOriginal, string])[] = [
  ["0d", "Do not keep it"],
  ["1d", "1 day"],
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["90d", "90 days"],
  ["1y", "1 year"],
  ["forever", "Forever"],
];

const daysWords = (days: number): string => (days === 365 ? "1 year" : plural(days, "day", "days"));
/** The kept time of a choice in words: "30 days", "1 year". */
const originalWords = (o: Exclude<InkOriginal, "forever" | "0d">): string => ORIGINAL_CHOICES.find(([id]) => id === o)![1];

/** What a section's card says once its original ink was removed: after the kept time, or to keep within the size. */
export function inkRemovedLine(days: number, why?: "size"): string {
  if (why === "size") return "The original ink was removed to keep your notes within Keep at most (Settings › Storage).";
  if (days === 0) return "The original ink was removed once converted, as Settings › Storage says.";
  return "The original ink was removed after " + daysWords(days) + ".";
}

/** The one line beside "Keep this ink": how long the original ink stays, or that it is kept. */
export function inkKeptLine(original: InkOriginal, kept: boolean): string {
  if (kept) return "Your original ink is kept.";
  if (original === "forever") return "Your original ink is kept, within Keep at most.";
  if (original === "0d") return "Your original ink is removed once converted.";
  return "Your original ink is removed " + originalWords(original) + " after converting.";
}

// ---- a picture kept with the old paper's colour baked in -------------------------------------------

export type Rgb = readonly [number, number, number];

/**
 * The ground of a kept picture: the colour of its four corners when they are the same and opaque (a picture drawn on
 * paper), else null (drawn with no ground, nothing to take away).
 */
export function groundOf(data: ArrayLike<number>, width: number, height: number): Rgb | null {
  if (width < 1 || height < 1) return null;
  const at = (x: number, y: number): number => (y * width + x) * 4;
  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
  const c0 = corners[0]!;
  if (corners.some((i) => data[i + 3]! < 250)) return null;
  const same = corners.every((i) => Math.abs(data[i]! - data[c0]!) + Math.abs(data[i + 1]! - data[c0 + 1]!) + Math.abs(data[i + 2]! - data[c0 + 2]!) <= 6);
  return same ? [data[c0]!, data[c0 + 1]!, data[c0 + 2]!] : null;
}

/**
 * The picture's ground taken away and its ink shown as the paper's rule says, in place: a pixel the colour of the
 * ground becomes clear, a pixel between keeps a share of its opacity by how far it is from the ground, and every
 * colour left is shown through recolour (paper.ts shownInk on the current paper). Pure on the given pixels.
 */
export function freeFromGround(data: Uint8ClampedArray | number[], ground: Rgb | null, recolour: (c: Rgb) => Rgb, reach = 96): void {
  const memo = new Map<number, Rgb>();
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    if (a === 0) continue;
    const c: Rgb = [data[i]!, data[i + 1]!, data[i + 2]!];
    if (ground !== null) {
      const d = Math.max(Math.abs(c[0] - ground[0]), Math.abs(c[1] - ground[1]), Math.abs(c[2] - ground[2]));
      const share = Math.min(1, d / reach);
      data[i + 3] = Math.round(a * share);
      if (share === 0) continue;
    }
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    let out = memo.get(key);
    if (out === undefined) memo.set(key, (out = recolour(c)));
    data[i] = out[0];
    data[i + 1] = out[1];
    data[i + 2] = out[2];
  }
}
