/**
 * The pen's tips, each with an icon of its own, so a person sees which is which before writing:
 * a pen's nib, a pencil sharpened to its lead, a fineliner's felt tip under its cap. Each is also
 * shown writing: a short sample stroke drawn with that tip, at the chosen width, beside its name.
 * Icons are decorative; the control they sit in carries the tip's name.
 */
import type { Stroke } from "linje";
import { inkD, svgEl } from "./hand-ink.ts";
import { type PenProfile, type PenTip, toolOf } from "./pen-profile.ts";

type Shape = readonly [tag: "path" | "circle", attrs: Readonly<Record<string, string>>];

const ICONS: Readonly<Record<PenTip, readonly Shape[]>> = {
  // A nib: its two shoulders, the slit and the breather hole.
  pen: [["path", { d: "M12 21.5 7 12.5 9.5 5h5l2.5 7.5z" }], ["path", { d: "M12 21.5V13" }], ["circle", { cx: "12", cy: "11", r: "1.3" }], ["path", { d: "M9.5 5V2.5h5V5" }]],
  // A pencil, lying as it is held: its body, the band by its rubber, the cut wood and the dark lead at its point.
  pencil: [["path", { d: "M15.5 3.5 20.5 8.5 9 20 4 15z" }], ["path", { d: "M13.5 5.5l5 5" }], ["path", { d: "M4 15 2.8 21.2 9 20" }], ["path", { d: "M2.8 21.2l.6-2.6 2 2z", fill: "currentColor" }]],
  // A fineliner: the barrel, the cap's clip, and the thin metal tube of its tip.
  fineliner: [["path", { d: "M8.5 2.5h7v12h-7z" }], ["path", { d: "M8.5 14.5 10 18h4l1.5-3.5" }], ["path", { d: "M12 18v3.5" }], ["path", { d: "M14 2.5v7.5" }]],
};

export function tipIcon(tip: PenTip): SVGSVGElement {
  const s = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", class: "i tip-icon" });
  s.dataset.tip = tip;
  for (const [tag, attrs] of ICONS[tip]) s.append(svgEl(tag, { ...attrs }));
  return s;
}

/** For tests: an icon's shapes. */
export const tipShapes = (tip: PenTip): readonly Shape[] => ICONS[tip];

/** The size of the sample's box. */
export const SAMPLE_BOX = { w: 96, h: 28 } as const;

/** A short written wave, pressing harder in its middle: the same for every tip, so only the tip differs. */
export function sampleStroke(tip: PenTip, width: number): Stroke {
  const n = 40;
  const samples = Array.from({ length: n }, (_, i) => {
    const u = i / (n - 1);
    return { x: 8 + u * 80, y: 14 - 7 * Math.sin(u * Math.PI * 3) * (0.6 + 0.4 * u), t: i * 8, pressure: 0.25 + 0.5 * Math.sin(u * Math.PI) };
  });
  return { meta: { id: "sample-" + tip, tool: toolOf(tip), color: "currentColor", baseWidth: width, seed: 7, device: "pencil" }, samples };
}

/** The sample drawn as the pen profile draws, with the given tip. */
export function tipSample(tip: PenTip, pen: PenProfile): SVGSVGElement {
  const s = svgEl("svg", { viewBox: "0 0 " + SAMPLE_BOX.w + " " + SAMPLE_BOX.h, "aria-hidden": "true", class: "tip-sample" });
  const { d, opacity } = inkD(sampleStroke(tip, pen.width), { ...pen, tip });
  const p = svgEl("path", { d, class: "hand-ink" });
  if (opacity < 1) p.setAttribute("fill-opacity", opacity.toFixed(2));
  s.append(p);
  return s;
}
