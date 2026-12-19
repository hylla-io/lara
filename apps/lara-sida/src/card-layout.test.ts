import { describe, expect, test } from "bun:test";
import { type Box, cardWidth, fitScale, NEAR_GAP, nearBox, overlaps, placeCards, wantedBox } from "./card-layout.ts";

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
