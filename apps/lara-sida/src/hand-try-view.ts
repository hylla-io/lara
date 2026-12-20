/**
 * "Try it": the hand writing a line, a paragraph and a line of maths, drawn fresh on request, with
 * the spacing beside it (letter gap, word gap, size, slant, drift, neatness), each a change to the
 * whole hand kept over what the walk fits, with Undo. And "Pen and tip": the pen the person trains
 * with (tip, width, how pressure answers, how steady the line is), with a pad to try it. Its tip and
 * width are the one Pen panel (tool-panels.ts), as the notebook's pill and the walk show them: each
 * tip its own icon, its name and a line written with it; the chosen one framed and ticked, not
 * marked by colour alone; the width dragged in points, its line shown for real while it moves.
 */
import { readSetting, SETTINGS, type SettingId } from "handstil";
import { attachPen } from "linje/pen";
import { type Stroke, strokePath, type WidthProfile } from "linje";
import { announce, el } from "./dom.ts";
import { adjust } from "./hand-edit.ts";
import { inkPath, svgEl } from "./hand-ink.ts";
import { mathInHand } from "./hand-math.ts";
import type { HandHost } from "./hand-review-view.ts";
import { writtenSvg } from "./hand-review-view.ts";
import { type PenProfile, PEN_PRESSURES, penWords, PRESSURE_WORDS, strokeStyle } from "./pen-profile.ts";
import { penPanel } from "./tool-panels.ts";
import { mountPadTurn, type PadTurn, sheetOffset, strokeOnSheet } from "./pad-turn.ts";

const LINE = "The quick brown fox jumps over the lazy dog.";
const PARAGRAPH = "Write a few words, and your hand is learnt:\nhow you join them, how far apart\nyou set them, and how your line drifts.";
const MATHS = "\\int_0^1 x^2\\,dx = \\frac{1}{3}";

interface Control {
  readonly id: SettingId;
  readonly label: string;
  readonly step: number;
  readonly words: (v: number) => string;
}

const CONTROLS: readonly Control[] = [
  { id: "letterGap", label: "Space between letters", step: 0.005, words: (v) => v.toFixed(3) + " em" },
  { id: "wordGap", label: "Space between words", step: 0.01, words: (v) => v.toFixed(2) + " em" },
  { id: "size", label: "Size", step: 1, words: (v) => Math.round(v) + "" },
  { id: "slant", label: "Slant", step: 0.5, words: (v) => v + "°" },
  { id: "baselineWander", label: "Drift off the line", step: 0.002, words: (v) => v.toFixed(3) + " em" },
  { id: "jitterScale", label: "Looseness", step: 0.05, words: (v) => (v === 0 ? "as neat as can be" : v.toFixed(2) + " times") },
];

export function mountTry(root: HTMLElement, host: HandHost): { show(): void } {
  let seed = 7;
  const line = el("figure", { class: "try-fig" });
  const para = el("figure", { class: "try-fig" });
  const maths = el("figure", { class: "try-fig" });
  const again = el("button", { class: "btn", text: "Write it again", attrs: { type: "button" } });
  const undo = el("button", { class: "btn quiet", text: "Undo", attrs: { type: "button" } });
  const rows = CONTROLS.map((c) => {
    const spec = SETTINGS.find((s) => s.id === c.id)!;
    const input = el("input", { attrs: { type: "range", id: "try-" + c.id, min: String(spec.min), max: String(spec.max), step: String(c.step) } });
    const out = el("span", { class: "num", attrs: { "aria-hidden": "true" } });
    input.addEventListener("input", () => {
      out.textContent = c.words(Number(input.value));
      input.setAttribute("aria-valuetext", c.words(Number(input.value)));
    });
    input.addEventListener("change", () => {
      const now = readSetting(host.state().hand, c.id);
      const change = Math.round((Number(input.value) - now) * 1e4) / 1e4;
      if (change !== 0 && host.edit((s, w) => adjust(s, w, [{ setting: c.id, change }]))) announce(c.label + ": " + c.words(Number(input.value)) + ".");
      draw();
    });
    return { c, input, out, row: el("div", { class: "hand-slider" }, [el("label", { text: c.label, attrs: { for: input.id } }), input, out]) };
  });
  const side = el("div", { class: "try-side" }, [...rows.map((r) => r.row), el("div", { class: "btns" }, [again, undo])]);
  const figs = el("div", { class: "try-figs" }, [line, para, maths]);
  root.replaceChildren(el("div", { class: "try-grid" }, [figs, side]));
  again.addEventListener("click", () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    draw();
    announce("Written again.");
  });
  undo.addEventListener("click", () => {
    host.undo();
    draw();
    announce("Undone.");
    if (undo.hidden) again.focus();
  });

  function draw(): void {
    const hand = host.hand();
    line.replaceChildren(writtenSvg(hand, LINE, { seed, size: 34, label: "A line in your hand: " + LINE }), el("figcaption", { class: "small muted", text: "A line" }));
    para.replaceChildren(writtenSvg(hand, PARAGRAPH, { seed: seed + 1, size: 28, label: "A paragraph in your hand: " + PARAGRAPH.replace(/\n/g, " ") }), el("figcaption", { class: "small muted", text: "A paragraph" }));
    const m = mathInHand({ latex: MATHS, hand, seed: seed + 2, em: 34 });
    const svg = svgEl("svg", { viewBox: "0 0 " + m.width + " " + m.height, role: "img", "aria-label": "Maths in your hand: the integral from 0 to 1 of x squared d x equals one third", class: "hand-written" });
    for (const s of m.strokes) {
      const p = svgEl("path", { class: "hand-ink" });
      p.setAttribute("d", inkLine(s, m.profile));
      svg.append(p);
    }
    maths.replaceChildren(svg, el("figcaption", { class: "small muted", text: Object.keys(hand.glyphs).some((k) => k.startsWith("math:")) ? "Maths, in your maths hand" : "Maths, in your hand" }));
    for (const r of rows) {
      const v = readSetting(host.state().hand, r.c.id);
      if (document.activeElement !== r.input) r.input.value = String(v);
      r.out.textContent = r.c.words(v);
      r.input.setAttribute("aria-valuetext", r.c.words(v));
    }
    undo.hidden = !host.canUndo();
  }
  return { show: draw };
}

/** The pen in one plain line, its width in points. */
const summaryWords = (p: PenProfile): string => penWords(p) + ". Training and the notebook write with this pen.";

const inkLine = (s: Stroke, profile: WidthProfile | undefined): string => strokePath(s, profile ? { profile } : {}).d;

export interface PenHost {
  pen(): PenProfile;
  setPen(p: PenProfile): void;
  /** Shown under the pen's summary: what a change did and its one offer (writing-offer.ts). */
  readonly below?: HTMLElement;
  /**
   * The pad turns as the walk's page does (pad-turn.ts), from this angle, and a turn is kept here.
   * Left out, the pad stays upright.
   */
  readonly turn?: { get(): number; set(angle: number): void };
}

export function mountPen(root: HTMLElement, host: PenHost): { show(): void; hide(): void } {
  const seg = <T extends string>(label: string, values: readonly T[], words: Readonly<Record<T, string>>, pick: (v: T) => void) => {
    const buttons = values.map((v) => {
      const b = el("button", { text: words[v], attrs: { type: "button", "aria-pressed": "false" } });
      b.dataset.v = v;
      b.addEventListener("click", () => pick(v));
      return b;
    });
    return { buttons, box: el("div", { class: "pen-row" }, [el("p", { class: "hand-label", text: label }), el("div", { class: "seg", attrs: { role: "group", "aria-label": label } }, buttons)]) };
  };
  // Tip and width: the one Pen panel. A width being dragged shows at once and is kept when let go.
  let livePen: PenProfile | null = null;
  const tipWidth = penPanel("pen-width", {
    pen: () => livePen ?? host.pen(),
    setPen(p, done) {
      livePen = done ? null : p;
      if (done) set(p);
      else summary.textContent = summaryWords(p);
    },
  });
  const press = seg("Pressure", PEN_PRESSURES, PRESSURE_WORDS, (pressure) => set({ ...host.pen(), pressure }));
  const steady = el("input", { attrs: { type: "range", id: "pen-steady", min: "0", max: "1", step: "0.05" } });
  const steadyOut = el("span", { class: "num", attrs: { "aria-hidden": "true" } });
  steady.addEventListener("input", () => set({ ...host.pen(), steady: Number(steady.value) }));
  // Drawing a moment ahead of the pen: the notebook can; off by default, as training draws.
  const ahead = el("button", { class: "switch", attrs: { type: "button", role: "switch", id: "pen-ahead", "aria-checked": "false", "aria-labelledby": "pen-ahead-t", "aria-describedby": "pen-ahead-n" } });
  ahead.addEventListener("click", () => set({ ...host.pen(), predict: !host.pen().predict }));
  const aheadRow = el("div", { class: "hand-switch pen-ahead" }, [
    el("span", { class: "t" }, [el("b", { text: "Draw a little ahead of the pen", attrs: { id: "pen-ahead-t" } }), el("span", { class: "small muted", text: "The ink reaches the tip sooner; a guess can wobble", attrs: { id: "pen-ahead-n" } })]),
    ahead,
  ]);
  const pad = el("div", { class: "pen-pad", attrs: { role: "group", "aria-label": "Try the pen here" } });
  const padSvg = svgEl("svg", { "aria-hidden": "true" });
  // A pad that turns holds a sheet that turns inside it; the strokes are kept upright on the sheet.
  const padSheet = host.turn ? el("div", { class: "pad-sheet" }, [padSvg]) : null;
  pad.append(padSheet ?? padSvg);
  const clear = el("button", { class: "btn quiet", text: "Clear", attrs: { type: "button" } });
  let turn: PadTurn | null = null;
  if (host.turn && padSheet) {
    const keep = host.turn;
    pad.classList.add("pad-stage");
    turn = mountPadTurn({ stage: pad, sheet: padSheet, keys: root, name: "Turn the pad", keep: (a) => keep.set(a), placed: () => redraw() });
  }
  const summary = el("p", { class: "small muted", attrs: { role: "status" } });
  root.replaceChildren(
    tipWidth.element,
    press.box,
    el("div", { class: "hand-slider" }, [el("label", { text: "Steady the line", attrs: { for: "pen-steady" } }), steady, steadyOut]),
    el("p", { class: "small muted", text: "More steady smooths a shaky line; less draws every wobble at once, as written." }),
    aheadRow,
    pad,
    el("div", { class: "btns" }, [...(turn ? [turn.element] : []), clear]),
    summary,
    ...(host.below ? [host.below] : []),
  );
  let strokes: Stroke[] = [];
  let live: SVGPathElement | null = null;
  /** A stroke as the pad keeps it: upright on its sheet when the pad turns. */
  const kept = (s: Stroke): Stroke => (turn ? strokeOnSheet(s, turn.sheet(), turn.size()) : s);
  function redraw(): void {
    const r = pad.getBoundingClientRect();
    const sheet = turn?.sheet();
    // On a turned pad the lines span its sheet, at the same height on the pad as upright.
    const w = Math.max(1, sheet?.width ?? r.width);
    const h = Math.max(1, sheet?.height ?? r.height);
    const off = sheet && turn ? sheetOffset(sheet, turn.size()).y : 0;
    padSvg.setAttribute("viewBox", "0 0 " + w + " " + h);
    const base = Math.round(off + Math.max(1, r.height) * 0.68);
    const ln = (y: number, cls: string) => svgEl("line", { x1: "0", x2: String(w), y1: String(y), y2: String(y), class: cls });
    padSvg.replaceChildren(ln(base - Math.round(Math.max(1, r.height) / 4), "walk-x"), ln(base, "walk-base"), ...strokes.map((s) => inkPath(s, host.pen())));
    live = null;
    clear.hidden = strokes.length === 0;
  }
  function set(p: PenProfile): void {
    host.setPen(p);
    sync();
    redraw();
  }
  function sync(): void {
    const p = host.pen();
    tipWidth.paint();
    for (const b of press.buttons) b.setAttribute("aria-pressed", String(b.dataset.v === p.pressure));
    if (document.activeElement !== steady) steady.value = String(p.steady);
    const s = p.steady === 0 ? "as written" : Math.round(p.steady * 100) + "%";
    steadyOut.textContent = s;
    steady.setAttribute("aria-valuetext", s);
    ahead.setAttribute("aria-checked", String(p.predict));
    summary.textContent = summaryWords(p);
  }
  clear.addEventListener("click", () => {
    strokes = [];
    redraw();
    announce("Cleared.");
  });
  let attachment: ReturnType<typeof attachPen> | null = null;
  return {
    show() {
      sync();
      if (turn && host.turn) {
        turn.measure();
        turn.set(host.turn.get());
      }
      redraw();
      attachment ??= attachPen(pad, {
        style: () => strokeStyle(host.pen(), "#1b1a18"),
        onPoint: (s) => {
          live ??= padSvg.appendChild(svgEl("path", { class: "hand-ink" }));
          live.replaceWith((live = inkPath(kept(s), host.pen())));
        },
        onEnd: (s) => {
          live?.remove();
          live = null;
          const k = kept(s);
          strokes.push(k);
          padSvg.append(inkPath(k, host.pen()));
          clear.hidden = false;
        },
        onCancel: () => {
          live?.remove();
          live = null;
        },
      });
    },
    hide() {
      attachment?.detach();
      attachment = null;
    },
  };
}

