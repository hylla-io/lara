/**
 * The math renderer's browser side: kvot lays the LaTeX out with glyphs measured by a canvas 2D
 * context in the system math font, and the pure core turns the layout into SVG.
 */
import { type GlyphSource, layoutMath, parseTolerant } from "kvot";
import { latexSpeech } from "./latex-speech.ts";
import { createMeasuredGlyphs, fontCss, fontsById, markedIds, mathSvgItems } from "./math-svg.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
let glyphs: GlyphSource | null = null;

function canvasGlyphs(): GlyphSource | null {
  if (glyphs) return glyphs;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  glyphs = createMeasuredGlyphs((text, font, px) => {
    ctx.font = fontCss(font, px);
    return ctx.measureText(text);
  });
  return glyphs;
}

/** The formula as an SVG picture named by its spoken form; null when the page cannot measure text. */
export function mathSvg(options: { readonly latex: string; readonly em: number }): SVGSVGElement | null {
  const source = canvasGlyphs();
  if (!source) return null;
  const { tree } = parseTolerant(options.latex);
  const layout = layoutMath(tree, { glyphs: source, display: true });
  const pic = mathSvgItems({ layout, fonts: fontsById(tree), em: options.em, marked: markedIds(tree) });
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 " + pic.width + " " + pic.height);
  svg.setAttribute("width", String(pic.width));
  svg.setAttribute("height", String(pic.height));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Formula: " + latexSpeech(options.latex));
  svg.classList.add("math");
  for (const it of pic.items) {
    if (it.kind === "text") {
      const t = document.createElementNS(SVG_NS, "text");
      t.setAttribute("x", it.x.toFixed(2));
      t.setAttribute("y", it.y.toFixed(2));
      t.setAttribute("style", "font: " + fontCss(it.font, Number(it.size.toFixed(2))));
      if (it.color !== undefined) t.setAttribute("fill", it.color);
      if (it.stretch > 1) {
        t.setAttribute("transform", "translate(0 " + it.cy.toFixed(2) + ") scale(1 " + it.stretch.toFixed(3) + ") translate(0 " + (-it.cy).toFixed(2) + ")");
      }
      t.textContent = it.text;
      svg.append(t);
    } else if (it.kind === "rect") {
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("x", it.x.toFixed(2));
      r.setAttribute("y", it.y.toFixed(2));
      r.setAttribute("width", Math.max(0.5, it.w).toFixed(2));
      r.setAttribute("height", Math.max(0.5, it.h).toFixed(2));
      if (it.mark) r.setAttribute("class", "mark");
      else if (it.color !== undefined) r.setAttribute("fill", it.color);
      svg.append(r);
    } else {
      const p = document.createElementNS(SVG_NS, "path");
      // A stroke, never a fill: a filled root sign reads as a heavy wedge.
      p.setAttribute("d", it.d);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", it.color ?? "currentColor");
      p.setAttribute("stroke-width", it.w.toFixed(2));
      p.setAttribute("stroke-linejoin", "round");
      p.setAttribute("stroke-linecap", "round");
      svg.append(p);
    }
  }
  return svg;
}
