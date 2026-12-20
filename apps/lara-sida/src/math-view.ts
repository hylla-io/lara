/**
 * The math renderer's browser side: kvot lays the LaTeX out with glyphs measured by a canvas 2D
 * context in the system math font, and the pure core turns the layout into SVG.
 */
import { type GlyphSource, layoutMath, parseTolerant } from "kvot";
import { latexSpeech } from "./latex-speech.ts";
import { createMeasuredGlyphs, fontCss, fontsById, markedIds, mathSource, mathSpeechSource, mathSvgItems } from "./math-svg.ts";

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

/** The picture's margin on each side, in pixels: room for a slanted letter's overhang; less inside a sentence. */
const PAD = 4;
const INLINE_PAD = 2;

/**
 * The formula as an SVG picture named by its spoken form; null when the page cannot measure text. Inline, it is set
 * in text style (a fraction small, limits beside) and sits on the baseline of the words around it.
 */
export function mathSvg(options: { readonly latex: string; readonly em: number; readonly inline?: boolean }): SVGSVGElement | null {
  const source = canvasGlyphs();
  if (!source) return null;
  const inline = options.inline === true;
  const { tree } = parseTolerant(mathSource(options.latex, inline));
  const layout = layoutMath(tree, { glyphs: source, display: !inline });
  const pad = inline ? INLINE_PAD : PAD;
  const pic = mathSvgItems({ layout, fonts: fontsById(tree), em: options.em, pad, marked: markedIds(tree) });
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 " + pic.width + " " + pic.height);
  svg.setAttribute("width", String(pic.width));
  svg.setAttribute("height", String(pic.height));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Formula: " + (inline ? latexSpeech(options.latex) : mathSpeechSource(options.latex).map(latexSpeech).join("; then ")));
  svg.classList.add("math");
  // The picture's bottom lies its margin and the formula's depth below the baseline.
  if (inline) svg.style.verticalAlign = (-(pad + layout.depth * options.em)).toFixed(2) + "px";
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

/**
 * The blank on the right of an inline formula's picture, in pixels: its margin and what its last glyph's advance holds
 * past the ink (an italic letter's). Punctuation glued after the formula is pulled in by it, so "named it A." reads
 * as one word, not "A .". 0 when the right edge is a line or a stroke, or nothing can be measured.
 */
export function trailingBlank(svg: SVGSVGElement): number {
  const width = Number(svg.getAttribute("width"));
  if (!Number.isFinite(width) || width <= 0) return 0;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return 0;
  let right = 0;
  for (const it of svg.children) {
    if (it instanceof SVGTextElement) {
      ctx.font = it.style.font;
      const m = ctx.measureText(it.textContent ?? "");
      right = Math.max(right, Number(it.getAttribute("x")) + m.actualBoundingBoxRight);
    } else if (it instanceof SVGRectElement) {
      right = Math.max(right, Number(it.getAttribute("x")) + Number(it.getAttribute("width")));
    } else return 0;
  }
  return Math.max(0, width - right);
}
