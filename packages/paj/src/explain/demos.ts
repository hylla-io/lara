/** Three explainers written as specs, as an agent would write them: plain JSON data, checked and built. */
import type { FrameKind } from "./kit.ts";
import { buildSpec, type ExplainSpec } from "./spec.ts";

export const derivativeSpec: ExplainSpec = {
  paj: 1,
  id: "derivative-as-slope",
  title: "The derivative is a slope",
  scenes: [
    {
      id: "secant",
      make: "limit",
      data: { fn: "\\frac{x^2}{2}", domain: [-1, 3], a: 1, h: 1.5 },
    },
    {
      id: "slope",
      make: "derivative",
      data: { fn: "\\frac{x^2}{2}", domain: [-1, 3], from: -0.5, to: 2.5 },
      narration: { travel: "Slide the point along: the slope at $x$ is $x$ itself, so the derivative of $\\frac{x^2}{2}$ is the line $y = x$." },
    },
  ],
};

export const matrixSpec: ExplainSpec = {
  paj: 1,
  id: "matrix-as-transformation",
  title: "A matrix moves the plane",
  scenes: [{ id: "shear-stretch", make: "matrix", data: { matrix: [[2, 1], [1, 2]] } }],
};

export const sineSpec: ExplainSpec = {
  paj: 1,
  id: "sine-from-circle",
  title: "Sine from the unit circle",
  scenes: [{ id: "circle", make: "unitCircle", data: { turns: 1, show: ["sin", "cos"] } }],
};

export const explainDemoSpecs: readonly ExplainSpec[] = [derivativeSpec, matrixSpec, sineSpec];

/** The three demo specs, built for a frame: wide by default, compact for a phone held upright. */
export const explainDemoScenesFor = (frame: FrameKind = "wide") => explainDemoSpecs.map((s) => buildSpec(s, { frame }));

/** The three demo specs, built for the wide frame. */
export const explainDemoScenes = explainDemoScenesFor("wide");
