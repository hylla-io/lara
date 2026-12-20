/**
 * One rule for what floats over the notebook's paper, as plain data: at most one of a sheet, a section's card, a toast
 * and a hint claims a region of the screen. A toast never says again what a sheet or card already shows, and is placed
 * where no open sheet, card or bar covers it (and so it never covers their buttons); the tool pill rests on the side
 * of the screen where it covers no writing. Pure: the page measures, these decide.
 */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const meets = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Words compared as a person reads them: spaces folded, the end stop and case ignored. */
const plain = (s: string): string => s.replace(/\s+/gu, " ").trim().replace(/[.!]$/u, "").toLowerCase();

/** Whether a sentence is already on the screen in one of these texts (an open sheet's, a card's): then no toast says it again. */
export function saidAlready(sentence: string, shown: readonly string[]): boolean {
  const s = plain(sentence);
  if (s === "") return true;
  return shown.some((t) => plain(t).includes(s));
}

/** Where a toast goes: x and y of its top-left, and the most width it may take there. */
export interface ToastSpot {
  readonly x: number;
  readonly y: number;
  readonly maxW: number;
}

/**
 * A toast's place: low in the middle as usual, else high in the middle, else in the widest free stretch of either band,
 * clear of every obstacle (an open sheet, a card, the menu, a bar). A band with no stretch at least `least` wide is
 * passed over; with none anywhere it stays low in the middle.
 */
export function toastSpot(screen: { readonly w: number; readonly h: number }, size: { readonly w: number; readonly h: number }, obstacles: readonly Box[], o: { readonly bottom?: number; readonly top?: number; readonly edge?: number; readonly least?: number } = {}): ToastSpot {
  const edge = o.edge ?? 12;
  const least = Math.min(o.least ?? 220, screen.w - 2 * edge);
  const bands = [screen.h - (o.bottom ?? 78) - size.h, o.top ?? 14];
  const centred = (y: number): ToastSpot => {
    const w = Math.min(size.w, screen.w - 2 * edge);
    return { x: Math.round((screen.w - w) / 2), y, maxW: screen.w - 2 * edge };
  };
  for (const y of bands) {
    const band: Box = { x: edge, y, w: screen.w - 2 * edge, h: size.h };
    // The free stretches of the band, between the obstacles that cross it.
    const cuts = obstacles.filter((b) => meets(b, band)).map((b) => [Math.max(edge, b.x), Math.min(screen.w - edge, b.x + b.w)] as const).sort((a, b) => a[0] - b[0]);
    const free: [number, number][] = [];
    let from = edge;
    for (const [a, b] of cuts) {
      if (a > from) free.push([from, a]);
      from = Math.max(from, b);
    }
    if (from < screen.w - edge) free.push([from, screen.w - edge]);
    if (cuts.length === 0) return centred(y);
    const wide = free.filter(([a, b]) => b - a >= Math.min(size.w, least)).sort((p, q) => q[1] - q[0] - (p[1] - p[0]));
    const best = wide[0];
    if (best === undefined) continue;
    const room = best[1] - best[0] - 8;
    const w = Math.min(size.w, room);
    // In the middle of its stretch, as near the screen's middle as the stretch lets it be.
    const x = Math.min(Math.max(screen.w / 2 - w / 2, best[0] + 4), best[1] - 4 - w);
    return { x: Math.round(x), y, maxW: Math.floor(room) };
  }
  return centred(bands[0]!);
}

/** The tool pill's side: where it is, unless it covers writing there and the other side is clearer. */
export function pillSide(now: "left" | "right", there: { readonly left: number; readonly right: number }): "left" | "right" {
  const other = now === "left" ? "right" : "left";
  return there[now] > 0 && there[other] < there[now] ? other : now;
}

/** Whether the finger hint may show: never over an open sheet, card or menu, nor beside a toast. */
export const hintMayShow = (open: { readonly sheet: boolean; readonly card: boolean; readonly menu: boolean; readonly toast: boolean }): boolean => !(open.sheet || open.card || open.menu || open.toast);
