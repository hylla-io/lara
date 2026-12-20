/**
 * The pen's tips, each with an icon of its own, so a person sees which is which before writing:
 * a pen's nib, a pencil sharpened to its lead, a fineliner's felt tip under its cap. Each is also
 * shown writing: a short sample stroke drawn with that tip, at the chosen width, beside its name.
 * Icons are decorative; the control they sit in carries the tip's name.
 */
import type { Stroke } from "linje";
import { canvasIcon, type IconName, iconShapes } from "./canvas-icons.ts";
import { inkD, svgEl } from "./hand-ink.ts";
import { type PenProfile, type PenTip, toolOf } from "./pen-profile.ts";

/** A tip's icon: the notebook's own (canvas-icons.ts), so the pill, the walk and training show one set. */
export function tipIcon(tip: PenTip): SVGSVGElement {
  const s = canvasIcon(TIP_ICONS[tip]);
  s.classList.add("tip-icon");
  s.dataset.tip = tip;
  return s;
}

/** Each tip's icon in the notebook's set. */
export const TIP_ICONS: Readonly<Record<PenTip, IconName>> = { pen: "pen", pencil: "pencil", fineliner: "fineliner" };

/** For tests: an icon's shapes. */
export const tipShapes = (tip: PenTip) => iconShapes(TIP_ICONS[tip]);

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
