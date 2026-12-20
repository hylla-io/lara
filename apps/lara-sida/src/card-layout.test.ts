import { describe, expect, test } from "bun:test";
import { type Box, cardWidth, dotBox, fitScale, inPlaceScale, NEAR_GAP, nearBox, overlaps, phoneCardSpot, placeCards, roomBelow, wantedBox, wideCardSpot } from "./card-layout.ts";

describe("phoneCardSpot", () => {
  const screen = { w: 390, h: 844 };
  const size = { w: 374, h: 220 };
  test("under its section when that is clear and on the screen", () => {
    expect(phoneCardSpot({ section: box(22, 112, 162, 164), size, screen, blocked: () => [] })).toEqual({ box: box(8, 288, 374, 220), docked: false });
  });
  test("above its section when the space under it holds another section or its dot", () => {
    const other = box(22, 462, 162, 164);
    const blocked = (b: Box): Box[] => [other, dotBox(other)].filter((o) => overlaps(b, o));
    expect(phoneCardSpot({ section: box(22, 300, 162, 100), size, screen, blocked })).toEqual({ box: box(8, 68, 374, 220), docked: false });
  });
  test("docked at the screen's foot, never pushed down beside another section, when neither side is free", () => {
    const sec = box(22, 200, 162, 300);
    const other = box(22, 520, 162, 120);
    const blocked = (b: Box): Box[] => [other, dotBox(other)].filter((o) => overlaps(b, o));
    const spot = phoneCardSpot({ section: sec, size, screen, blocked });
    expect(spot).toEqual({ box: box(8, 616, 374, 220), docked: true });
  });
  test("a docked card covers no section's dot: at the top when the foot holds one, else cut short", () => {
    // The Lean case on a phone: a tall card under section 1 would cover section 2's dot, above it runs off the top.
    const sec = box(30, 150, 200, 70);
    const other = box(30, 420, 200, 70);
    const dots = [dotBox(sec), dotBox(other)];
    const blocked = (b: Box): Box[] => [other, ...dots].filter((o) => overlaps(b, o));
    const tall = { w: 374, h: 430 };
    const spot = phoneCardSpot({ section: sec, size: tall, screen, blocked, dots });
    expect(spot.docked).toBe(true);
    for (const d of dots) expect(overlaps(spot.box, d)).toBe(false);
    expect(spot.box.y).toBeGreaterThanOrEqual(8);
    expect(spot.box.y + spot.box.h).toBeLessThanOrEqual(screen.h - 8);
    // A dot near the foot and one near the top: the card is cut to the span between them.
    const low = box(30, 760, 200, 40);
    const high = box(30, 60, 200, 40);
    const dots2 = [dotBox(high), dotBox(low), dotBox(sec)];
    const cut = phoneCardSpot({ section: sec, size: { w: 374, h: 900 }, screen, blocked: () => [], dots: dots2 });
    expect(cut.docked).toBe(true);
    for (const d of dots2) expect(overlaps(cut.box, d)).toBe(false);
    expect(cut.box.h).toBeGreaterThanOrEqual(120);
  });
  test("a card too tall for the screen is cut to the span under its section, kept on the screen, its section in sight", () => {
    expect(phoneCardSpot({ section: box(22, 400, 162, 100), size: { w: 374, h: 900 }, screen, blocked: () => [] })).toEqual({ box: box(8, 512, 374, 324), docked: true });
  });
  test("a card too tall for the screen, with no fair span beside its section, is docked and kept on it", () => {
    expect(phoneCardSpot({ section: box(22, 200, 162, 500), size: { w: 374, h: 900 }, screen, blocked: () => [] })).toEqual({ box: box(8, 8, 374, 828), docked: true });
  });
});

describe("dotBox", () => {
  test("a section's dot: 44 by 44 round its top right corner", () => {
    expect(dotBox(box(22, 112, 162, 164))).toEqual(box(174, 78, 44, 44));
  });
});

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

describe("wantedBox", () => {
  test("beside the section at its top on a wide screen", () => {
    expect(wantedBox(box(80, 180, 340, 95), { w: 340, h: 270 }, 1180)).toEqual(box(448, 180, 340, 270));
  });
  test("under the section on a phone, kept on the screen", () => {
    expect(wantedBox(box(30, 220, 330, 70), { w: 374, h: 200 }, 390)).toEqual(box(8, 302, 374, 200));
  });
  test("under the section when a wide screen has no room beside it", () => {
    const b = wantedBox(box(400, 100, 700, 90), { w: 400, h: 200 }, 1180);
    expect(b.y).toBe(202);
    expect(b.x + b.w).toBeLessThanOrEqual(1172);
  });
});

describe("cardWidth", () => {
  test("the screen's width less its edges on a phone; the section's within bounds elsewhere", () => {
    expect(cardWidth(box(0, 0, 100, 10), 390)).toBe(374);
    expect(cardWidth(box(0, 0, 100, 10), 1180)).toBe(360);
    expect(cardWidth(box(0, 0, 400, 10), 1180)).toBe(400);
    expect(cardWidth(box(0, 0, 900, 10), 1180)).toBe(480);
  });
});

describe("placeCards", () => {
  const none = (): Box[] => [];

  test("two sections one under the other: the second card goes under the first, never over it", () => {
    const first = box(448, 180, 340, 270);
    const second = box(448, 420, 340, 270);
    const out = placeCards({ cards: [{ id: "b", want: second }, { id: "a", want: first }], blocked: none });
    expect(out.get("a")).toEqual(first);
    expect(out.get("b")!.y).toBe(180 + 270 + 12);
    expect(overlaps(out.get("a")!, out.get("b")!)).toBe(false);
  });

  test("a card is moved down past ink it would cover", () => {
    const ink = box(500, 200, 50, 40);
    const out = placeCards({ cards: [{ id: "a", want: box(448, 180, 340, 100) }], blocked: (b) => (overlaps(b, ink) ? [ink] : []) });
    expect(out.get("a")!.y).toBe(252);
  });

  test("a card keeps clear of a fixed one, which does not move", () => {
    const fixed = box(40, 100, 300, 150);
    const out = placeCards({ cards: [{ id: "f", want: fixed, fixed: true }, { id: "a", want: box(40, 120, 300, 80) }], blocked: none });
    expect(out.get("f")).toEqual(fixed);
    expect(out.get("a")!.y).toBe(262);
  });

  test("many cards in one column never overlap", () => {
    const cards = Array.from({ length: 8 }, (_, i) => ({ id: "c" + i, want: box(400, 100 + i * 30, 300, 120) }));
    const out = [...placeCards({ cards, blocked: none }).values()];
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(overlaps(out[i]!, out[j]!)).toBe(false);
  });

  test("the moves are bounded: ink that never ends stops the search", () => {
    const out = placeCards({ cards: [{ id: "a", want: box(0, 0, 10, 10) }], blocked: (b) => [box(0, b.y, 10, 1)], maxSteps: 5 });
    expect(out.get("a")!.y).toBeGreaterThan(0);
  });
});

describe("fitScale", () => {
  // A paragraph of 2000 square units that wraps to any width; a picture of 200 by 40 that does not.
  const paragraph = (width: number) => ({ w: width, h: 2000 / width });
  const picture = () => ({ w: 200, h: 40 });

  test("a picture is scaled to its section's height or width, whichever binds first", () => {
    expect(fitScale({ w: 690, h: 95 }, picture, 3)).toBeCloseTo(95 / 40, 1);
    expect(fitScale({ w: 100, h: 95 }, picture, 3)).toBeCloseTo(0.5, 1);
  });
  test("no larger than the cap", () => {
    expect(fitScale({ w: 2000, h: 2000 }, picture, 1.5)).toBe(1.5);
  });
  test("wrapping text shrinks until it fits", () => {
    const k = fitScale({ w: 300, h: 60 }, paragraph, 3);
    const m = paragraph(300 / k);
    expect(m.h * k).toBeLessThanOrEqual(60.5);
    expect(k).toBeGreaterThan(0);
  });
  test("an empty box fits nothing", () => {
    expect(fitScale({ w: 0, h: 10 }, picture, 3)).toBe(0);
  });
});

describe("nearBox", () => {
  test("a result shown with its ink goes directly under its section, as wide as it", () => {
    expect(nearBox(box(80, 180, 340, 95), 40)).toEqual(box(80, 275 + NEAR_GAP, 340, 40));
  });
  test("moved down past the section under it, it covers neither section", () => {
    const upper = box(80, 180, 340, 95);
    const lower = box(80, 290, 340, 95);
    const at = placeCards({ cards: [{ id: "r", want: nearBox(upper, 40) }], blocked: (b) => [upper, lower].filter((s) => overlaps(b, s)), gap: NEAR_GAP }).get("r")!;
    expect(overlaps(at, upper) || overlaps(at, lower)).toBe(false);
    expect(at.y).toBe(lower.y + lower.h + NEAR_GAP);
  });
});

describe("a result in place of its ink never reaches into the section below", () => {
  // A long text: 100 units of words to a line of 100 wide, 20 units high a line; it wraps at narrower widths.
  const measure = (width: number): { w: number; h: number } => ({ w: Math.min(width, 400), h: Math.ceil(400 / Math.max(1, width)) * 20 });
  const box = { w: 100, h: 40 };
  test("with free paper under it, it keeps the box's width and grows down", () => {
    const k = inPlaceScale(box, measure, 3);
    expect(k).toBeCloseTo(1, 2);
    expect(measure(box.w / k).h * k).toBeGreaterThan(box.h);
  });
  test("with a section close below, it grows only into the room there, then shrinks to fit", () => {
    const k = inPlaceScale(box, measure, 3, 20);
    expect(measure(box.w / k).h * k).toBeLessThanOrEqual(box.h + 20 + 0.5);
  });
  test("the room is down to the nearest section that overlaps it across", () => {
    const me = { x: 0, y: 0, w: 100, h: 40 };
    expect(roomBelow(me, [{ x: 50, y: 100, w: 80, h: 20 }, { x: 0, y: 70, w: 20, h: 10 }, { x: 200, y: 45, w: 10, h: 10 }])).toBe(26);
    expect(roomBelow(me, [{ x: 0, y: -50, w: 100, h: 20 }])).toBe(Infinity);
  });
});

describe("wideCardSpot", () => {
  const screen = { w: 1180, h: 820 };
  const size = { w: 360, h: 150 };
  test("beside its section, pushed down past what it covers, when that stays on the screen", () => {
    const other = box(260, 250, 220, 90);
    const blocked = (b: Box): Box[] => [other].filter((o) => overlaps(b, o));
    expect(wideCardSpot({ section: box(0, 200, 220, 90), size, screen, blocked })).toEqual({ box: box(248, 352, 360, 150), docked: false });
  });
  test("a page thick with sections (a column of 300) never pushes the card off the screen: it stays in sight", () => {
    // Rows of sections every 140 points, in the column beside the section and far past the screen's foot.
    const rows = Array.from({ length: 20 }, (_, i) => [box(0, 100 + i * 140, 220, 90), box(260, 100 + i * 140, 220, 90), box(520, 100 + i * 140, 220, 90)]).flat();
    const blocked = (b: Box): Box[] => rows.filter((o) => overlaps(b, o));
    const section = rows[3 * 4]!;
    // As before: placeCards alone runs past the last row, far below the screen.
    const pushed = placeCards({ cards: [{ id: "c", want: wantedBox(section, size, screen.w) }], blocked }).get("c")!;
    expect(pushed.y).toBeGreaterThan(screen.h * 2);
    const spot = wideCardSpot({ section, size, screen, blocked, dots: rows.map(dotBox) });
    expect(spot.box.y).toBeGreaterThanOrEqual(8);
    expect(spot.box.y + spot.box.h).toBeLessThanOrEqual(screen.h - 8);
  });
  test("a tall card that would run off the screen stays beside its section, lifted to end at the foot, not docked over the section below", () => {
    const tall = { w: 360, h: 640 };
    const section = box(80, 110, 260, 170);
    const below = box(80, 420, 260, 90);
    const blocked = (b: Box): Box[] => [section, below].filter((o) => overlaps(b, o));
    const spot = wideCardSpot({ section, size: tall, screen, blocked });
    expect(spot.docked).toBe(false);
    expect(spot.box.x).toBeGreaterThanOrEqual(section.x + section.w);
    expect(spot.box.y + spot.box.h).toBeLessThanOrEqual(screen.h - 8);
    expect(overlaps(spot.box, below)).toBe(false);
  });
  test("lifted past its own section's dot, never over it", () => {
    const tall = { w: 364, h: 500 };
    const section = box(68, 408, 364, 104);
    const dot = dotBox(section);
    const blocked = (b: Box): Box[] => [section, dot].filter((o) => overlaps(b, o));
    const spot = wideCardSpot({ section, size: tall, screen, blocked, dots: [dot] });
    expect(spot.docked).toBe(false);
    expect(overlaps(spot.box, dot)).toBe(false);
    expect(overlaps(spot.box, section)).toBe(false);
    expect(spot.box.y + spot.box.h).toBeLessThanOrEqual(screen.h - 8);
  });
});

describe("phoneCardSpot, a card taller than either side", () => {
  test("cut to the span under its section (it scrolls inside), never docked over the section it is about", () => {
    const screen = { w: 390, h: 844 };
    const first = box(18, 208, 237, 74);
    const section = box(18, 408, 237, 74);
    const blocked = (b: Box): Box[] => [first, section, dotBox(first), dotBox(section)].filter((o) => overlaps(b, o));
    const spot = phoneCardSpot({ section, size: { w: 374, h: 460 }, screen, blocked });
    expect(spot.docked).toBe(true);
    expect(overlaps(spot.box, section)).toBe(false);
    expect(spot.box.y).toBe(section.y + section.h + 12);
    expect(spot.box.y + spot.box.h).toBe(screen.h - 8);
  });
});
