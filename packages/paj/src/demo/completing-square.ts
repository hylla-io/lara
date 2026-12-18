/** A math demo: completing the square, as a picture and as algebra that rewrites itself. */
import { drawMath } from "../math/draw.ts";
import { highlight, morph, writeOn } from "../math/animate.ts";
import { math, type MathItem } from "../math/object.ts";
import type { Narration, Scene } from "../scene.ts";
import { linear, seg, steps } from "../time.ts";
import type { Vec2 } from "../vec.ts";

/** The words, and room for prepared audio; the windows below come from pen.timeline, so they follow a voice. */
const narration: Narration = {
  sentences: [
    "We want to solve x squared plus six x equals seven.",
    "Picture x squared as a square, and six x as two strips, each three by x.",
    "One corner is missing: a three by three square, which is nine.",
    "Add nine to both sides, and the left side becomes a perfect square: x plus three, squared.",
    "So x plus three is four, or minus four.",
    "And x is one, or minus seven.",
  ],
};

/** Progress through a window, unshaped: the math animations ease it themselves, once. */
const along = (p: number, w: readonly [number, number]): number => seg(p, w[0], w[1], linear);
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
    const t = pen.timeline;
    const ease = pen.ease;
    const { fills, lines } = pen.theme;
    const look = { ink: pen.hue("ink"), reducedMotion: pen.reducedMotion, ease };
    const w = (i: number): readonly [number, number] => t.window(i);
    const [s0, e0] = w(0);
    const [s1, e1] = w(1);
    const [s2, e2] = w(2);
    const [s3, e3] = w(3);
    const [s4, e4] = w(4);
    const [s5, e5] = w(5);
    const a = pen.hue("a");
    const b = pen.hue("b");
    const hl = pen.hue("highlight");

    // Steps that overlap a little, so one motion is still settling when the next begins.
    const [wSquare, wStrips] = steps(s1, e1, 2) as [readonly [number, number], readonly [number, number]];
    const sq = seg(p, wSquare[0], wSquare[1], ease);
    pen.polygon(rect(0, 0, X, X), { fill: a, fillOpacity: fills.area, stroke: a, width: lines.stroke, opacity: sq });
    pen.text([X / 2, X / 2], "x²", { color: pen.hue("ink"), size: 26, opacity: sq, anchor: "middle" });
    pen.text([X / 2, -0.7], "x", { color: pen.hue("ink"), size: 22, opacity: sq });
    const strips = seg(p, wStrips[0], wStrips[1], ease);
    pen.polygon(rect(X, 0, X + N, X), { fill: b, fillOpacity: fills.area, stroke: b, width: lines.stroke, opacity: strips });
    pen.polygon(rect(0, X, X, X + N), { fill: b, fillOpacity: fills.area, stroke: b, width: lines.stroke, opacity: strips });
    pen.text([X + N / 2, X / 2], "3x", { color: pen.hue("ink"), size: 22, opacity: strips });
    pen.text([X / 2, X + N / 2], "3x", { color: pen.hue("ink"), size: 22, opacity: strips });
    pen.text([X + N / 2, -0.7], "3", { color: pen.hue("ink"), size: 22, opacity: strips });
    const [wHole, wFill] = steps(s2, e2, 2) as [readonly [number, number], readonly [number, number]];
    const hole = seg(p, wHole[0], wHole[1], ease);
    const fill = seg(p, wFill[0], wFill[1], ease);
    pen.polygon(rect(X, X, X + N, X + N), { stroke: hl, width: lines.stroke, dashed: true, opacity: hole * (1 - fill) });
    pen.polygon(rect(X, X, X + N, X + N), { fill: hl, fillOpacity: fills.strong, stroke: hl, width: lines.stroke, opacity: fill });
    pen.text([X + N / 2, X + N / 2], "9", { color: pen.hue("ink"), size: 22, opacity: hole });
    // The formula steps of sentence 3 run end to end: one formula cannot be in two steps at once, and the
    // eases start at once, so the hand-over does not stop.
    const [wAdd, wNine, wSquareUp] = steps(s3, e3, 3, 0) as [
      readonly [number, number],
      readonly [number, number],
      readonly [number, number],
    ];
    const whole = seg(p, wSquareUp[0] + (wSquareUp[1] - wSquareUp[0]) * 0.3, e3, ease);
    pen.polygon(rect(0, 0, X + N, X + N), { stroke: pen.hue("ink"), width: lines.active, opacity: whole });
    pen.text([(X + N) / 2, X + N + 0.8], "x + 3", { color: pen.hue("ink"), size: 22, opacity: whole });

    if (p < s1) pen.add(writeOn(given, along(p, [s0, e0]), look));
    else if (p < s2) pen.add(highlight(given, isSixX, along(p, wStrips), { ...look, color: b }));
    else if (p < s3) pen.add(drawMath(given, look));
    else if (p < wNine[0]) pen.add(morph(given, added, along(p, wAdd), look));
    else if (p < wSquareUp[0]) pen.add(highlight(added, isNine, along(p, wNine), { ...look, color: hl }));
    else if (p < s4) pen.add(morph(added, square, along(p, wSquareUp), look));
    else if (p < s5) pen.add(morph(square, root, along(p, [s4, e4]), look));
    else pen.add(morph(root, answer, along(p, [s5, s5 + (e5 - s5) * 0.85]), look));
  },
};
