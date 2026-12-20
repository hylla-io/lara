/**
 * Where a converted section's card and its result go on the screen, as plain data. A card sits
 * beside its section (under it on a phone, or where the screen has no room beside it), at the
 * section's height, and is pushed down only as far as it must be so that it covers no ink, no
 * other section and no other card. A result shown in place of the ink is fitted inside its
 * section's own box, so it never reaches the ink around it.
 */

/** A box on the screen, in CSS pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Under this screen width a card goes under its section, as wide as the screen allows. */
export const NARROW = 600;
/** The space between a card and what it was moved clear of, and from the screen's edge. */
export const CARD_GAP = 12;
const EDGE = 8;
/** The space between a section's ink and its result shown under it ("Both"). */
export const NEAR_GAP = 6;
/** Room left right of a section for its handle before the card. */
const HANDLE_ROOM = 28;

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** The width of a section's card: on a phone the screen's width less its edges; else about the section's, within bounds. */
export function cardWidth(section: Box, screenWidth: number): number {
  if (screenWidth < NARROW) return Math.max(0, screenWidth - 2 * EDGE);
  // Wide enough that the head's switch and the closed More row's words each keep to one line.
  return Math.min(480, Math.max(360, section.w));
}

/** Where a card of this size would like to be: beside its section at its top, or under it when there is no room beside. */
export function wantedBox(section: Box, size: { readonly w: number; readonly h: number }, screenWidth: number): Box {
  const right = section.x + section.w + HANDLE_ROOM;
  if (screenWidth >= NARROW && right + size.w <= screenWidth - EDGE) return { x: right, y: section.y, ...size };
  const x = Math.min(Math.max(section.x, EDGE), Math.max(EDGE, screenWidth - size.w - EDGE));
  return { x, y: section.y + section.h + CARD_GAP, ...size };
}

/** A section's dot on the screen: 44 by 44 points, just outside the section's top right corner (DOT_IN). */
export function dotBox(section: Box): Box {
  return { x: section.x + section.w - DOT_IN, y: section.y - 44 + DOT_IN, w: 44, h: 44 };
}
/**
 * How far the dot's 44-point target reaches into its section, from the right and from the top: its centre sits 12 points
 * out from the top-right corner on each axis, so the visible dot (at most 18 points across) is wholly outside the frame
 * and the frame's edges stop short of it.
 */
export const DOT_IN = 10;

/** Where a phone shows a section's open card, and whether it is docked at the screen's foot. */
export interface CardSpot {
  readonly box: Box;
  readonly docked: boolean;
}

/**
 * A card on a phone: under its section when that space is clear and on the screen, else above it,
 * else docked at the screen's foot. It is never pushed down past other sections, so it never ends
 * beside another section, and `blocked` (ink, sections, results and every section's dot) keeps it
 * off another section's dot wherever there is room. A card taller than the screen is docked and
 * cut to it (it scrolls inside). A docked card covers no dot in `dots` either: it docks at the
 * foot, else at the top, else is cut short (it scrolls inside) to the taller of the two spans
 * clear of every dot, so a section's dot can always be pressed.
 */
export function phoneCardSpot(o: { readonly section: Box; readonly size: { readonly w: number; readonly h: number }; readonly screen: { readonly w: number; readonly h: number }; readonly blocked: (box: Box) => readonly Box[]; readonly dots?: readonly Box[] }): CardSpot {
  const { section, screen } = o;
  const h = Math.min(o.size.h, Math.max(0, screen.h - 2 * EDGE));
  const w = o.size.w;
  const x = Math.min(Math.max(section.x, EDGE), Math.max(EDGE, screen.w - w - EDGE));
  const free = (b: Box): boolean => b.y >= EDGE && b.y + b.h <= screen.h - EDGE && !o.blocked(b).some((x2) => overlaps(b, x2));
  if (h === o.size.h) {
    const under = { x, y: section.y + section.h + CARD_GAP, w, h };
    if (free(under)) return { box: under, docked: false };
    const above = { x, y: section.y - CARD_GAP - h, w, h };
    if (free(above)) return { box: above, docked: false };
  }
  // Too tall for either side: cut to the clear span under its section, else above it (it scrolls inside), so the card
  // never covers the section it is about, as long as that span holds a fair part of it.
  const underTop = section.y + section.h + CARD_GAP;
  const cutUnder = { x, y: underTop, w, h: Math.min(h, screen.h - EDGE - underTop) };
  const clearOfDots = (b: Box): boolean => !(o.dots ?? []).some((d) => overlaps(b, d));
  if (cutUnder.h >= CUT_MIN && free(cutUnder) && clearOfDots(cutUnder)) return { box: cutUnder, docked: true };
  const aboveH = Math.min(h, section.y - CARD_GAP - EDGE);
  const cutAbove = { x, y: section.y - CARD_GAP - aboveH, w, h: aboveH };
  if (aboveH >= CUT_MIN && free(cutAbove) && clearOfDots(cutAbove)) return { box: cutAbove, docked: true };
  return { box: dockClear({ x, y: screen.h - EDGE - h, w, h }, o.dots ?? [], screen.h), docked: true };
}

/**
 * A card on a wide screen: beside its section (wantedBox), moved down past what it would cover (placeCards), as long as
 * it stays on the screen. On a page thick with sections the push down can run far below the screen's foot (a column of
 * 300); a card there is out of sight, and pressing or focusing it scrolled the overlay and so panned the page away. Then
 * it goes as a phone's does instead (phoneCardSpot: under, above, else docked on the screen): never out of sight.
 */
export function wideCardSpot(o: { readonly section: Box; readonly size: { readonly w: number; readonly h: number }; readonly screen: { readonly w: number; readonly h: number }; readonly blocked: (box: Box) => readonly Box[]; readonly dots?: readonly Box[] }): CardSpot {
  const want = wantedBox(o.section, o.size, o.screen.w);
  const box = placeCards({ cards: [{ id: "card", want }], blocked: (b) => o.blocked(b) }).get("card") ?? want;
  if (box.y >= EDGE && box.y + box.h <= o.screen.h - EDGE) return { box, docked: false };
  // Pushed off the screen: still beside its section, lifted to end at the screen's foot, when nothing is in the way there.
  if (want.h <= o.screen.h - 2 * EDGE) {
    let lifted: Box = { ...want, y: Math.max(EDGE, o.screen.h - EDGE - want.h) };
    // What stands in its way there (its own section's dot, most often) moves it right, past it, while the screen allows.
    for (let i = 0; i < 4 && lifted.x + lifted.w <= o.screen.w - EDGE; i++) {
      const inWay = o.blocked(lifted).filter((b) => overlaps(lifted, b));
      if (inWay.length === 0) return { box: lifted, docked: false };
      lifted = { ...lifted, x: Math.max(...inWay.map((b) => b.x + b.w)) + CARD_GAP / 3 };
    }
  }
  return phoneCardSpot(o);
}

/** The least height a card cut to the span beside its section keeps: its view switch, its one action and a row or two. */
const CUT_MIN = 220;

/** The least height a docked card is cut to: its head and a line or two of its body. */
const DOCK_MIN = 120;

/**
 * A docked card moved off the dots: the lowest place on the screen where it fits whole between
 * the dots, else cut to the tallest gap between them, where that leaves DOCK_MIN; else at the foot.
 */
function dockClear(foot: Box, dots: readonly Box[], screenH: number): Box {
  const inCol = dots.filter((d) => d.x < foot.x + foot.w && foot.x < d.x + d.w).sort((a, b) => a.y - b.y);
  if (!inCol.some((d) => overlaps(foot, d))) return foot;
  // The gaps between dots, from the top of the screen to its foot.
  const gaps: { top: number; end: number }[] = [];
  let top = EDGE;
  for (const d of inCol) {
    gaps.push({ top, end: d.y - CARD_GAP });
    top = Math.max(top, d.y + d.h + CARD_GAP);
  }
  gaps.push({ top, end: screenH - EDGE });
  const whole = gaps.filter((g) => g.end - g.top >= foot.h).pop();
  if (whole) return { ...foot, y: whole.end - foot.h };
  const tallest = gaps.reduce((a, b) => (b.end - b.top > a.end - a.top ? b : a));
  return tallest.end - tallest.top >= DOCK_MIN ? { ...foot, y: tallest.top, h: tallest.end - tallest.top } : foot;
}

/**
 * Where a result shown with its ink ("Both") would like to be: directly under its section, as wide
 * as it, with no card round it. `placeCards` then moves it down past any ink or section it would cover.
 */
export function nearBox(section: Box, h: number): Box {
  return { x: section.x, y: section.y + section.h + NEAR_GAP, w: section.w, h };
}

export interface CardAsk {
  readonly id: string;
  /** Where it would like to be. */
  readonly want: Box;
  /** A card that may not move: a typed block is its section. Others keep clear of it. */
  readonly fixed?: boolean;
}

/**
 * Final boxes for the cards: fixed ones where they ask, the rest in reading order (top, then
 * left), each moved down past whatever it would cover (`blocked` gives ink and sections there,
 * and cards already placed count too) until it covers nothing. `maxSteps` bounds the moves.
 */
export function placeCards(options: { readonly cards: readonly CardAsk[]; readonly blocked: (box: Box, id: string) => readonly Box[]; readonly gap?: number; readonly maxSteps?: number }): Map<string, Box> {
  const gap = options.gap ?? CARD_GAP;
  const maxSteps = options.maxSteps ?? 200;
  const out = new Map<string, Box>();
  const placed: Box[] = [];
  for (const c of options.cards) {
    if (!c.fixed) continue;
    out.set(c.id, c.want);
    placed.push(c.want);
  }
  const free = options.cards.filter((c) => !c.fixed).sort((a, b) => a.want.y - b.want.y || a.want.x - b.want.x);
  for (const c of free) {
    let box = c.want;
    for (let step = 0; step < maxSteps; step++) {
      const hits = [...options.blocked(box, c.id), ...placed].filter((b) => overlaps(box, b));
      if (hits.length === 0) break;
      // The nearest bottom that frees some of it; the next look finds what is still in the way.
      const below = Math.min(...hits.map((b) => b.y + b.h)) + gap;
      box = { ...box, y: Math.max(below, box.y + 1) };
    }
    out.set(c.id, box);
    placed.push(box);
  }
  return out;
}

/**
 * The scale that fits a result into its section's box, in canvas units: the largest scale at most
 * `most` at which the content, laid out at `width / scale` wide, fits the box. `measure` lays
 * it out at a width and gives its size; the search halves the gap a dozen times.
 */
/**
 * The scale of a result shown in place of its ink: as large as fills the section's box, up to
 * most; but never smaller than its own size fitted to the box's width only, so a long result is
 * not shrunk to nothing to fit the box's height: then it keeps the width, from the box's top-left,
 * and grows down past the box (over the paper below it; nothing is pushed). Pure.
 */
export function inPlaceScale(box: { readonly w: number; readonly h: number }, measure: (width: number) => { readonly w: number; readonly h: number }, most: number, room = Infinity): number {
  // It grows down only into the free paper under its box (room): a result never reaches into the section below.
  return Math.max(fitScale(box, measure, most), fitScale({ w: box.w, h: Number.isFinite(room) ? box.h + Math.max(0, room) : 1e9 }, measure, 1));
}

/** The free paper under a section, in its units: down to the nearest other section that overlaps it across; Infinity when none. */
export function roomBelow(box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, others: Iterable<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }>, gap = 4): number {
  let room = Infinity;
  const bottom = box.y + box.h;
  for (const o of others) {
    if (o.x >= box.x + box.w || o.x + o.w <= box.x || o.y < bottom) continue;
    room = Math.min(room, o.y - bottom - gap);
  }
  return room;
}

export function fitScale(box: { readonly w: number; readonly h: number }, measure: (width: number) => { readonly w: number; readonly h: number }, most: number): number {
  const fits = (k: number): boolean => {
    const m = measure(box.w / k);
    return m.w * k <= box.w + 0.5 && m.h * k <= box.h + 0.5;
  };
  if (!(box.w > 0 && box.h > 0)) return 0;
  if (fits(most)) return most;
  let lo = 0;
  let hi = most;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
