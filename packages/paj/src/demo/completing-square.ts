/** A math demo: completing the square, as a picture and as algebra that rewrites itself. */
import { drawMath } from "../math/draw.ts";
import { highlight, morph, writeOn } from "../math/animate.ts";
import { math, type MathItem } from "../math/object.ts";
import type { Scene } from "../scene.ts";
import { narrationTimeline } from "../scene.ts";
import { seg } from "../time.ts";
import type { Vec2 } from "../vec.ts";

const narration = [
  "We want to solve x squared plus six x equals seven.",
  "Picture x squared as a square, and six x as two strips, each three by x.",
  "One corner is missing: a three by three square, which is nine.",
  "Add nine to both sides, and the left side becomes a perfect square: x plus three, squared.",
  "So x plus three is four, or minus four.",
  "And x is one, or minus seven.",
] as const;

const t = narrationTimeline(narration);
/** Where the formulas sit on the stage: the middle of their baseline. */
const AT: Vec2 = [640, 270];
const SIZE = 40;
const row = (tex: string, from?: ReturnType<typeof math>) =>
  math(tex, { at: AT, size: SIZE, align: "middle", key: "square", ...(from ? { idsFrom: from } : {}) });

const given = row("x^2 + 6x = 7");
const added = row("x^2 + 6x + 9 = 7 + 9", given);
const square = row("(x+3)^2 = 16", added);
const root = row("x + 3 = \\pm 4", square);
const answer = row("x = 1 \\text{ or } x = -7", root);

/** Side lengths in math units: x is drawn five long, and three is three. */
const X = 5;
const N = 3;
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const isSixX = (it: MathItem): boolean => it.symbol === "6" || (it.symbol === "x" && it.index === 4);
const isNine = (it: MathItem): boolean => it.symbol === "9";

export const completingSquareScene: Scene = {
  title: "Completing the square",
  description:
    "A square of side x and two strips of three by x make x squared plus six x. Filling the missing three by three corner adds nine, so x squared plus six x equals seven becomes x plus three, squared, equals sixteen, and x is one or minus seven.",
  narration,
  view: { origin: [110, 420], scale: 27 },
  draw(pen, p) {
    const c = pen.palette;
    const look = { ink: c.ink, reducedMotion: pen.reducedMotion };
    const [s0, e0] = t.window(0);
    const [s1, e1] = t.window(1);
    const [s2, e2] = t.window(2);
    const [s3, e3] = t.window(3);
    const [s4, e4] = t.window(4);
    const [s5, e5] = t.window(5);

    const sq = seg(p, s1, s1 + (e1 - s1) * 0.3);
    pen.polygon(rect(0, 0, X, X), { fill: c.blue, fillOpacity: 0.25, stroke: c.blue, width: 2, opacity: sq });
    pen.text([X / 2, X / 2], "x²", { color: c.ink, size: 26, opacity: sq, anchor: "middle" });
    pen.text([X / 2, -0.7], "x", { color: c.ink, size: 22, opacity: sq });
    const strips = seg(p, s1 + (e1 - s1) * 0.4, e1);
    pen.polygon(rect(X, 0, X + N, X), { fill: c.teal, fillOpacity: 0.25, stroke: c.teal, width: 2, opacity: strips });
    pen.polygon(rect(0, X, X, X + N), { fill: c.teal, fillOpacity: 0.25, stroke: c.teal, width: 2, opacity: strips });
    pen.text([X + N / 2, X / 2], "3x", { color: c.ink, size: 22, opacity: strips });
    pen.text([X / 2, X + N / 2], "3x", { color: c.ink, size: 22, opacity: strips });
    pen.text([X + N / 2, -0.7], "3", { color: c.ink, size: 22, opacity: strips });
    const hole = seg(p, s2, s2 + (e2 - s2) * 0.4);
    const fill = seg(p, s2 + (e2 - s2) * 0.5, e2);
    pen.polygon(rect(X, X, X + N, X + N), { stroke: c.gold, width: 2, dashed: true, opacity: hole * (1 - fill) });
    pen.polygon(rect(X, X, X + N, X + N), { fill: c.gold, fillOpacity: 0.35, stroke: c.gold, width: 2, opacity: fill });
    pen.text([X + N / 2, X + N / 2], "9", { color: c.ink, size: 22, opacity: hole });
    const whole = seg(p, s3 + (e3 - s3) * 0.6, e3);
    pen.polygon(rect(0, 0, X + N, X + N), { stroke: c.ink, width: 3, opacity: whole });
    pen.text([(X + N) / 2, X + N + 0.8], "x + 3", { color: c.ink, size: 22, opacity: whole });

    const at3 = (k: number): number => s3 + (e3 - s3) * k;
    if (p < s1) pen.add(writeOn(given, seg(p, s0, s0 + (e0 - s0) * 0.8), look));
    else if (p < s2) pen.add(highlight(given, isSixX, seg(p, s1 + (e1 - s1) * 0.4, e1), { ...look, color: c.teal }));
    else if (p < s3) pen.add(drawMath(given, look));
    else if (p < at3(0.35)) pen.add(morph(given, added, seg(p, s3, at3(0.35)), look));
    else if (p < at3(0.55)) pen.add(highlight(added, isNine, seg(p, at3(0.35), at3(0.55)), { ...look, color: c.gold }));
    else if (p < s4) pen.add(morph(added, square, seg(p, at3(0.55), at3(0.95)), look));
    else if (p < s5) pen.add(morph(square, root, seg(p, s4, s4 + (e4 - s4) * 0.7), look));
    else pen.add(morph(root, answer, seg(p, s5, s5 + (e5 - s5) * 0.7), look));
  },
};
