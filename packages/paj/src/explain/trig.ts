/** The unit circle: an angle turns, and its sine and cosine are carried out as waves. */
import { linear, seg } from "../time.ts";
import { polar, type Vec2 } from "../vec.ts";
import { checked, fail, S, type Schema } from "./check.ts";
import { texReads, texWords } from "./expr.ts";
import { explainScene, fmt, layoutOf, type ExplainOptions, type ExplainRole, type ExplainScene, type Slot } from "./kit.ts";

export interface UnitCircleData {
  /** Full turns the angle makes; 1 by default. */
  readonly turns?: number;
  /** Which waves to trace; both by default. */
  readonly show?: readonly ("sin" | "cos")[];
  /** The angle's name in LaTeX; "\\theta" by default. */
  readonly angle?: string;
}

export const UNIT_CIRCLE_SCHEMA: Schema = S.obj({ turns: S.num(0.25, 3), show: S.list(S.oneOf("sin", "cos"), 2, 1), angle: S.str(20) }, ["turns", "show", "angle"]);
export const UNIT_CIRCLE_PARTS = { circle: "ink", radius: "a", angle: "highlight", sin: "d", cos: "b", point: "a" } as const satisfies Record<string, ExplainRole>;

const O: Vec2 = [0, 0];
/** Where the wave's axis starts, right of the circle, and its length in math units. */
const WAVE_X = 1.7;
const WAVE_LEN = 4.6;

const arc = (r: number, from: number, to: number, n: number): Vec2[] => Array.from({ length: n + 1 }, (_, i) => polar(O, r, from + ((to - from) * i) / n));

/** The angle the sweep stops at when whole turns would end it at 0, where its name has no room: 50 degrees on. */
export const END_ANGLE = (50 * Math.PI) / 180;

/**
 * How far the angle sweeps, in radians: its turns, and when they end within 10 degrees of the positive x axis (a whole
 * turn), on to END_ANGLE, so the last picture shows the angle, its arc and its name.
 */
export function unitCircleSweep(turns: number): number {
  const total = 2 * Math.PI * turns;
  const rest = ((total % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const near = (10 * Math.PI) / 180;
  return rest < near || rest > 2 * Math.PI - near ? total - rest + 2 * Math.PI * (rest > Math.PI ? 1 : 0) + END_ANGLE : total;
}

/** A point goes round the unit circle; its height and its run are traced to the right as the sine and cosine waves. */
export function makeUnitCircle(data: UnitCircleData = {}, options: ExplainOptions = {}): ExplainScene {
  const d = checked<UnitCircleData>(UNIT_CIRCLE_SCHEMA, data);
  const turns = d.turns ?? 1;
  const show = d.show ?? ["sin", "cos"];
  const hasSin = show.includes("sin");
  const hasCos = show.includes("cos");
  const th = d.angle ?? "\\theta";
  const bad = texReads(th);
  if (bad !== null) fail("data.angle", bad);
  // The angle drawn as mathematics in the caption, and said in words.
  const name = "$" + th + "$";
  const total = unitCircleSweep(turns);
  const k = WAVE_LEN / total;
  const slots: Slot[] = [
    { name: "circle", say: "Here is the unit circle: every point on it is one unit from the centre." },
    { name: "angle", say: "A point on it makes an angle " + name + " with the positive x axis." },
  ];
  if (hasSin) slots.push({ name: "sine", say: "Its height is the sine of " + name + ". Carry the height to the right as " + name + " grows, and it draws a wave." });
  if (hasCos) slots.push({ name: "cosine", say: "Its run across is the cosine of " + name + ", and it draws a wave too, a quarter turn ahead." });
  slots.push({ name: "together", say: hasSin && hasCos ? "Height and run are the legs of a right triangle with hypotenuse one, so sine squared plus cosine squared is one." : "One full turn of the circle is one full period of the wave." });
  const sinSlot = slots.findIndex((s) => s.name === "sine");
  const cosSlot = slots.findIndex((s) => s.name === "cosine");
  const moveFrom = hasSin ? sinSlot : cosSlot;
  const moveTo = slots.length - 2;
  // The circle and its waves lie side by side, so a compact frame keeps them in a short strip, as wide as the phone.
  const L = layoutOf(options);
  const strip = L.height > L.width;
  const stage = strip ? { width: L.width, height: 340 } : { width: L.width, height: L.height };
  const factAt: readonly [number, number] = strip ? [stage.width - 12, stage.height - 22] : [880, 470];
  return explainScene({
    maker: "unitCircle",
    title: "Sine and cosine from the unit circle",
    description: "A point turns " + fmt(turns) + " times round a circle of radius one. " + (hasSin ? "Its height is traced to the right as the sine wave. " : "") + (hasCos ? "Its horizontal position is traced as the cosine wave." : ""),
    slots,
    parts: UNIT_CIRCLE_PARTS,
    // Wide: the circle sits far enough left, at a scale small enough, that the waves and their names end inside the stage.
    view: strip ? { origin: [92, 150], scale: 57 } : { origin: [160, 260], scale: 110 },
    stage,
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      const axes = c.beat(0, 0, 0.4);
      pen.line([-1.35, 0], [1.35, 0], { color: c.role("axis"), width: lw.axis, opacity: axes, key: c.key("ax") });
      pen.line([0, -1.35], [0, 1.35], { color: c.role("axis"), width: lw.axis, opacity: axes, key: c.key("ay") });
      const ring = c.beat(0, 0.1, 1);
      pen.path(arc(1, 0, 2 * Math.PI * ring, 96), { color: c.hue("circle"), width: lw.active, opacity: Math.min(1, ring * 12), key: c.key("circle") });
      c.label("1", [0.5, 0], "one", { size: 18, offset: [0, 16], color: c.role("muted"), opacity: axes });
      // The angle sweeps at an even speed across the wave beats, so a wave is drawn at an even pace.
      const [s0] = pen.timeline.window(moveFrom);
      const [, s1] = pen.timeline.window(moveTo);
      const sweep = c.reduced ? (c.p >= s0 ? 1 : 0) : seg(c.p, s0, s0 + (s1 - s0) * 0.95, linear);
      const theta = Math.PI / 4 * (1 - c.beat(moveFrom, 0, 0.05)) + total * sweep;
      const P = polar(O, 1, theta);
      const ang = c.beat(1, 0, 0.6);
      pen.line(O, P, { color: c.hue("radius"), width: lw.active, opacity: ang, key: c.key("radius") });
      const a = ((theta % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      pen.path(arc(0.25, 0, a, 32), { color: c.hue("angle"), width: 2.5, opacity: ang * Math.min(1, a * 20), key: c.key("arc") });
      c.label(th, polar(O, 0.42, a / 2), "theta", { size: 20, color: c.hue("angle"), opacity: ang * Math.min(1, a * 4) });
      const wave = (fn: (t: number) => number, part: "sin" | "cos", slot: number, key: string): void => {
        const show = c.beat(slot, 0, 0.15);
        pen.line([WAVE_X, 0], [WAVE_X + WAVE_LEN + 0.2, 0], { color: c.role("axis"), width: lw.axis, opacity: show, key: c.key(key + ".axis") });
        const pts: Vec2[] = [];
        for (let i = 0; i <= 160; i += 1) {
          const t = (theta * i) / 160;
          pts.push([WAVE_X + t * k, fn(t)]);
        }
        pen.path(pts, { color: c.hue(part), width: lw.active, opacity: show, key: c.key(key + ".wave") });
        const G: Vec2 = [WAVE_X + theta * k, fn(theta)];
        pen.dot(G, { color: c.hue(part), radius: 6, opacity: show, key: c.key(key + ".dot") });
        c.label("\\" + part + " " + th, [WAVE_X + WAVE_LEN + 0.25, fn === Math.sin ? 1 : -1], key + ".name", { align: "end", size: 22, color: c.hue(part), opacity: c.beat(slot, 0.3, 0.8) });
      };
      if (hasSin) {
        const s = c.beat(sinSlot, 0, 0.2);
        pen.line([P[0], 0], P, { color: c.hue("sin"), width: lw.highlight, opacity: s, key: c.key("sinleg") });
        wave(Math.sin, "sin", sinSlot, "sw");
        pen.line(P, [WAVE_X + theta * k, Math.sin(theta)], { color: c.hue("sin"), width: 1.5, dashed: true, opacity: s * 0.7, key: c.key("sinlink") });
      }
      if (hasCos) {
        const s = c.beat(cosSlot, 0, 0.2);
        pen.line(O, [P[0], 0], { color: c.hue("cos"), width: lw.highlight, opacity: s, key: c.key("cosleg") });
        wave(Math.cos, "cos", cosSlot, "cw");
      }
      pen.dot(P, { color: c.hue("point"), radius: 7, opacity: ang, key: c.key("point") });
      const last = slots.length - 1;
      c.screenLabel(hasSin && hasCos ? "\\sin^2" + th + " + \\cos^2" + th + " = 1" : "\\text{period} = 2\\pi", [factAt[0], factAt[1]], "fact", { align: "end", size: 26, color: c.role("ink"), opacity: c.beat(last, 0.2, 0.7) });
    },
  }, options);
}
