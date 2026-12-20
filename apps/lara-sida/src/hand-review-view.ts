/**
 * "Letters": every shape Lära fitted from the person's writing, and one letter opened to change
 * it. The letter's page shows the person's writings under the fitted shape, and the tools: erase
 * part of it and draw that part again, write it again, three plain sliders (lean, roundness, size),
 * Undo, and "Describe a change" (words become bounded tweaks, shown before and after in one card
 * with its Undo; the model it goes to is said once beside the box, what it cost after). Every
 * change is kept so the next fit honours it.
 */
import { applyAdjustments, type GlyphPath, type Hand, normaliseSample, type RubOut, tweakWords, write } from "handstil";
import { type Stroke, strokePath, type WidthProfile } from "linje";
import { glyphPaths, type TrainerState } from "handstil/trainer";
import { announce, el } from "./dom.ts";
import { adjust, applyTweaks, type Edited, patch, SLIDERS, sliderMove, sliders, type Sliders } from "./hand-edit.ts";
import { svgEl } from "./hand-ink.ts";
import { FITTED_BY, figureKeyWords, glyphHash, keyLabel } from "./hand-steps.ts";
import { API_HAND_TWEAK, parseTweakReply, tweakBody, tweakCostWords, tweakFailure } from "./hand-tweak-api.ts";
import { mountSends } from "./hand-sends.ts";
import { charOfKey, ownKeys, type WalkRecord } from "./hand-walk.ts";
import { send } from "./transport.ts";
import { mountSpeechButton } from "./speech-button.ts";
import { mountPadTurn, sameSizeSheet, viewBoxPoint } from "./pad-turn.ts";

export interface HandHost {
  state(): TrainerState;
  walk(): WalkRecord;
  /** The hand as used: trained shapes, small letters set for the script. */
  hand(): Hand;
  /** Makes a change; false (and said aloud) when the hand refuses it. */
  edit(change: (state: TrainerState, walk: WalkRecord) => Edited): boolean;
  undo(): void;
  canUndo(): boolean;
  /** Clears these letters and opens the walk to write each alone. */
  retrain(keys: readonly string[]): void;
  /** A turn of the letter's pad while it is redrawn: the walk's turn, kept with the hand. */
  keepTurn?(angle: number): void;
}

const LETTER_ORDER = (k: string): number => {
  const c = charOfKey(k);
  const r = c.role === "math" ? 1000 : 0;
  const ch = c.char;
  if (/[a-z]/.test(ch)) return r + ch.charCodeAt(0);
  if (/[A-Z]/.test(ch)) return r + 200 + ch.charCodeAt(0);
  if (/[0-9]/.test(ch)) return r + 400 + ch.charCodeAt(0);
  return r + 600 + (ch.codePointAt(0) ?? 0) / 1000;
};

/** One line of the hand as an SVG picture with a name. */
export function writtenSvg(hand: Hand, text: string, options: { seed?: number; size?: number; label?: string; cls?: string } = {}): SVGSVGElement {
  const size = options.size ?? 40;
  const w = write(text, hand, { seed: options.seed ?? 5, x: 8, y: size * 1.1, size });
  const svg = svgEl("svg", { role: "img", "aria-label": options.label ?? text, class: options.cls ?? "hand-written" });
  let maxX = 10;
  let maxY = size * 1.6;
  for (const s of w.strokes) {
    for (const q of s.samples) {
      maxX = Math.max(maxX, q.x);
      maxY = Math.max(maxY, q.y);
    }
  }
  svg.setAttribute("viewBox", "0 0 " + Math.ceil(maxX + 12) + " " + Math.ceil(maxY + size * 0.3));
  for (const s of w.strokes) {
    const p = svgEl("path", { class: "hand-ink" });
    p.setAttribute("d", strokeD(s, w.widthProfile));
    svg.append(p);
  }
  return svg;
}

const strokeD = (s: Stroke, profile: WidthProfile): string => strokePath(s, { profile }).d;

/** "Describe a change": words to bounded tweaks, applied with a before and after and Undo. */
function agentBox(host: HandHost, glyph: () => string | null): HTMLElement {
  const say = el("textarea", { attrs: { id: "agent-say", rows: "2", maxlength: "1000", placeholder: "the a is too round, more space between words" } });
  const ask = el("button", { class: "btn", text: "Ask", attrs: { type: "submit" } });
  const form = el("form", { class: "field agent-form" }, [el("label", { class: "sr", text: "What should change in your hand?", attrs: { for: "agent-say" } }), say, ask]);
  // Say it instead of typing: the same microphone as every other box (speech-button.ts).
  mountSpeechButton(say, { before: ask, after: form });
  const goes = mountSends("agent", "Your words and your hand's shapes go to");
  const status = el("p", { class: "agent-status", attrs: { role: "status" } });
  const explain = el("p", { class: "agent-explain" });
  const list = el("ul", { class: "agent-tweaks small", attrs: { "aria-label": "What changed" } });
  const before = el("figure", { class: "agent-fig" });
  const after = el("figure", { class: "agent-fig" });
  const cost = el("p", { class: "small muted agent-cost" });
  const undoIt = el("button", { class: "btn", text: "Undo this", attrs: { type: "button" } });
  // The reply in a card of its own, apart from the box and its line; its Undo inside it.
  const result = el("div", { class: "agent-result", attrs: { role: "group", "aria-label": "What changed" } }, [explain, list, el("div", { class: "agent-pair" }, [before, after]), el("div", { class: "agent-foot" }, [cost, undoIt])]);
  result.hidden = true;
  let busy = false;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (busy) return;
    const words = say.value.trim();
    if (words === "") {
      status.textContent = "Say what to change in a few words.";
      say.focus();
      return;
    }
    busy = true;
    ask.disabled = true;
    status.textContent = "Asking…";
    result.hidden = true;
    const hand = host.state().hand;
    void (async () => {
      let st: number | null = null;
      let body: unknown = null;
      try {
        const res = await send(API_HAND_TWEAK, { method: "POST", headers: { "Content-Type": "application/json" }, body: tweakBody(words, hand, glyph()) });
        st = res.status;
        body = await res.json().catch(() => null);
      } catch {
        st = null;
      }
      busy = false;
      ask.disabled = false;
      const reply = st === 200 ? parseTweakReply(body, host.state().hand) : undefined;
      if (!reply) {
        status.textContent = st === 200 ? "The agent's answer did not fit your hand. Nothing was changed." : tweakFailure(st, body);
        return;
      }
      if (reply.tweaks.length === 0) {
        status.textContent = reply.explain || "The agent found nothing to change.";
        return;
      }
      const shown = previewText(reply.tweaks.map((t) => t.glyph));
      const was = host.hand();
      if (!host.edit((s, w) => applyTweaks(s, w, reply.tweaks))) return;
      // The card says what changed; the status line is for waiting and for what went wrong.
      status.textContent = "";
      announce("Changed. Before and after are shown.");
      explain.textContent = reply.explain;
      explain.hidden = reply.explain === "";
      list.replaceChildren(...reply.tweaks.map((t) => el("li", { text: tweakWords({ ...t, glyph: t.glyph === null ? null : keyLabel(t.glyph) }) })));
      before.replaceChildren(writtenSvg(was, shown, { label: "Before: " + shown, size: 30 }), el("figcaption", { class: "small muted", text: "Before" }));
      after.replaceChildren(writtenSvg(host.hand(), shown, { label: "After: " + shown, size: 30 }), el("figcaption", { class: "small muted", text: "After" }));
      cost.textContent = tweakCostWords(reply.cost) ?? "";
      cost.hidden = cost.textContent === "";
      result.hidden = false;
    })();
  });
  undoIt.addEventListener("click", () => {
    host.undo();
    result.hidden = true;
    status.textContent = "Undone.";
    say.focus();
  });
  return el("section", { class: "sect agent", attrs: { "aria-labelledby": "agent-h" } }, [el("h2", { class: "sect-h", text: "Describe a change", attrs: { id: "agent-h" } }), form, goes, status, result]);
}

function previewText(glyphs: readonly (string | null)[]): string {
  const own = [...new Set(glyphs.filter((g): g is string => g !== null).map((g) => charOfKey(g).char))].join(" ");
  return own === "" ? "the quick brown fox" : own + "  the quick brown fox";
}

export interface ReviewView {
  /** Shows the whole hand, or one letter. */
  show(key: string | null): void;
  readonly root: HTMLElement;
}

export function mountReview(root: HTMLElement, host: HandHost): ReviewView {
  // ---- the whole hand --------------------------------------------------------------------------
  const lineFig = el("div", { class: "hand-line" });
  // The page is Letters: its letters' row is not named again on screen (a screen reader hears its name).
  const lettersH = el("h2", { class: "sr", text: "Letters", attrs: { id: "letters-h" } });
  const letters = el("ul", { class: "chips hand-chips", attrs: { "aria-labelledby": "letters-h" } });
  const mathsH = el("h2", { class: "sect-h", text: "Maths", attrs: { id: "maths-h" } });
  const maths = el("ul", { class: "chips hand-chips", attrs: { "aria-labelledby": "maths-h" } });
  const missingLine = el("p", { class: "small muted" });
  const missingBtn = el("button", { class: "btn", text: "Write them", attrs: { type: "button" } });
  const missing = el("div", { class: "hand-missing" }, [missingLine, el("div", { class: "btns" }, [missingBtn])]);
  // Nothing written yet: the way to begin is a real control, not a word in a sentence.
  const empty = el("div", { class: "hand-empty" }, [
    el("p", { class: "muted", text: "Nothing is written yet. Each shape you write shows here." }),
    el("div", { class: "btns next-step" }, [el("a", { class: "btn primary", text: "Start training", attrs: { href: "#walk", id: "hand-empty-train" } })]),
  ]);
  const overview = el("div", { class: "hand-overview" }, [lineFig, empty, el("section", { class: "sect" }, [lettersH, letters]), el("section", { class: "sect" }, [mathsH, maths]), missing]);
  let missingKeys: string[] = [];
  missingBtn.addEventListener("click", () => host.retrain(missingKeys));

  // ---- one letter ------------------------------------------------------------------------------
  const fig = svgEl("svg", { class: "glyph-fig", role: "img" });
  const rubMarks = svgEl("g", { class: "glyph-rub" });
  const drawnG = svgEl("g", { class: "glyph-drawn" });
  const figKey = el("p", { class: "small muted", attrs: { id: "glyph-key" } });
  const redrawBtn = el("button", { class: "btn", text: "Erase and redraw", attrs: { type: "button", "aria-pressed": "false" } });
  const againBtn = el("button", { class: "btn", text: "Write again", attrs: { type: "button" } });
  const undoBtn = el("button", { class: "btn", text: "Undo", attrs: { type: "button" } });
  const tools = el("div", { class: "btns" }, [redrawBtn, againBtn, undoBtn]);
  // The same two tools as the walk's: the Eraser and the Pen.
  const modeRub = el("button", { text: "Eraser", attrs: { type: "button", "aria-pressed": "true" } });
  const modeDraw = el("button", { text: "Pen", attrs: { type: "button", "aria-pressed": "false" } });
  const useBtn = el("button", { class: "btn primary", text: "Use this", attrs: { type: "button" } });
  const cancelBtn = el("button", { class: "btn", text: "Cancel", attrs: { type: "button" } });
  const redrawTools = el("div", { class: "glyph-redraw-tools" }, [el("div", { class: "seg", attrs: { role: "group", "aria-label": "Eraser or pen" } }, [modeRub, modeDraw])]);
  const redrawBar = el("div", { class: "glyph-redraw" }, [redrawTools, el("div", { class: "btns" }, [useBtn, cancelBtn])]);
  redrawBar.hidden = true;
  const slider = (which: keyof Sliders, label: string, unit: (v: number) => string) => {
    const lim = SLIDERS[which];
    const input = el("input", { attrs: { type: "range", id: "glyph-" + which, min: String(lim.min), max: String(lim.max), step: String(lim.step) } });
    const out = el("span", { class: "num", attrs: { "aria-hidden": "true" } });
    input.addEventListener("input", () => {
      out.textContent = unit(Number(input.value));
      input.setAttribute("aria-valuetext", unit(Number(input.value)));
      const k = key;
      if (k === null) return;
      try {
        drawFigure(applyAdjustments(host.state().hand, sliderMove(host.walk(), k, which, Number(input.value))).hand);
      } catch {
        // A value the hand refuses is shown as it was.
      }
    });
    input.addEventListener("change", () => {
      const k = key;
      if (k === null) return;
      const moves = sliderMove(host.walk(), k, which, Number(input.value));
      if (moves.length > 0 && host.edit((s, w) => adjust(s, w, moves))) announce(label + ": " + unit(Number(input.value)) + ".");
      drawLetter();
    });
    return { input, out, unit, row: el("div", { class: "hand-slider" }, [el("label", { text: label, attrs: { for: input.id } }), input, out]) };
  };
  const deg = (v: number): string => (v === 0 ? "as written" : Math.abs(v) + "° " + (v > 0 ? "forward" : "back"));
  const sl = {
    slant: slider("slant", "Lean", deg),
    round: slider("round", "Roundness", (v) => (v === 0 ? "as written" : v > 0 ? "rounder" : "flatter")),
    size: slider("size", "Size", (v) => Math.round(v * 100) + "%"),
  };
  const sliderBox = el("div", { class: "hand-sliders" }, [sl.slant.row, sl.round.row, sl.size.row]);
  // The figure turns while it is drawn on, as the walk's page does; the marks are kept upright in its units.
  const glyphStage = el("div", { class: "glyph-stage" }, [fig]);
  const letter = el("div", { class: "hand-letter" }, [el("figure", { class: "glyph-box" }, [glyphStage]), figKey, redrawBar, tools, sliderBox]);
  fig.append(rubMarks, drawnG);
  /** What rubbing out and drawing held when the pointer now down began: a second finger turns the pad and takes it back. */
  let before = { rubbed: 0, drawn: 0 };
  const turn = mountPadTurn({
    stage: glyphStage,
    sheet: fig,
    keys: letter,
    name: "Turn the letter",
    sheetOf: sameSizeSheet,
    active: () => redrawing,
    keep: (a) => host.keepTurn?.(a),
    twisting() {
      if (down === null) return;
      down = null;
      rubbed.length = Math.min(rubbed.length, before.rubbed);
      drawn.length = Math.min(drawn.length, before.drawn);
      drawLetter();
    },
  });
  redrawTools.append(turn.element);

  const agent = agentBox(host, () => key);
  root.replaceChildren(overview, letter, agent);

  let key: string | null = null;

  function chip(k: string): HTMLLIElement {
    const a = el("a", { class: "chip glyph-chip", text: charOfKey(k).char, attrs: { href: glyphHash(k), "aria-label": keyLabel(k) } });
    return el("li", {}, [a]);
  }

  function drawOverview(): void {
    const state = host.state();
    const own = ownKeys(state).sort((a, b) => LETTER_ORDER(a) - LETTER_ORDER(b));
    const text = own.filter((k) => charOfKey(k).role === "text");
    const math = own.filter((k) => charOfKey(k).role === "math");
    letters.replaceChildren(...text.map(chip));
    maths.replaceChildren(...math.map(chip));
    letters.parentElement!.hidden = text.length === 0;
    maths.parentElement!.hidden = math.length === 0;
    empty.hidden = own.length > 0;
    lineFig.replaceChildren(writtenSvg(host.hand(), "The quick brown fox jumps over the lazy dog.", { label: "Your hand: The quick brown fox jumps over the lazy dog.", size: 34 }));
    lineFig.hidden = own.length === 0;
    const caps = host.walk().setup.allCaps;
    const want = [..."abcdefghijklmnopqrstuvwxyz"].map((c) => (caps ? c.toUpperCase() : c));
    missingKeys = want.filter((k) => !own.includes(k));
    missing.hidden = own.length === 0 || missingKeys.length === 0;
    missingLine.textContent = "Not written yet: " + missingKeys.map((k) => charOfKey(k).char).join(" ");
    missingBtn.textContent = missingKeys.length === 1 ? "Write it" : "Write them";
  }

  // ---- the letter's figure ---------------------------------------------------------------------

  let rubbed: RubOut[] = [];
  let drawn: { x: number; y: number }[][] = [];
  let redrawing = false;
  let mode: "rub" | "draw" = "rub";

  function drawFigure(hand: Hand): void {
    const k = key;
    if (k === null) return;
    const state = host.state();
    const m = state.hand.metrics;
    const glyph = hand.glyphs[k]?.[0];
    const samples = state.entries[k]?.samples ?? [];
    const width = Math.max(1, glyph?.advance ?? 0.8);
    fig.setAttribute("viewBox", "-0.15 " + (-m.ascent - 0.15).toFixed(3) + " " + (width + 0.3).toFixed(3) + " " + (m.ascent + m.descent + 0.3).toFixed(3));
    fig.setAttribute("aria-label", "Your " + (samples.length === 1 ? "writing" : samples.length + " writings") + " of " + keyLabel(k) + " under the shape " + FITTED_BY + " fitted");
    figKey.textContent = figureKeyWords(samples.length);
    const kept = [...fig.children].filter((n) => n === rubMarks || n === drawnG);
    fig.replaceChildren(svgEl("line", { x1: "-0.15", x2: String(width + 0.15), y1: "0", y2: "0", class: "glyph-base" }), svgEl("line", { x1: "-0.15", x2: String(width + 0.15), y1: String(-m.xHeight), y2: String(-m.xHeight), class: "glyph-x" }));
    for (const s of samples) {
      try {
        for (const p of normaliseSample(s, { metrics: m }).paths) fig.append(svgEl("path", { d: poly(p), class: "glyph-sample" }));
      } catch {
        // A writing that does not normalise is not drawn.
      }
    }
    if (glyph) {
      let shown = glyph;
      if (redrawing && (rubbed.length > 0 || drawn.length > 0)) {
        try {
          shown = { ...glyph, paths: glyph.paths.flatMap((p) => cut(p, rubbed)) };
        } catch {
          shown = glyph;
        }
      }
      for (const d of glyphPaths(shown)) fig.append(svgEl("path", { d, class: "glyph-fit" }));
    }
    fig.append(...kept);
  }

  function drawLetter(): void {
    const k = key;
    if (k === null) return;
    drawFigure(host.state().hand);
    const now = sliders(host.walk(), k);
    for (const which of ["slant", "round", "size"] as const) {
      const s = sl[which];
      if (document.activeElement !== s.input) s.input.value = String(now[which]);
      s.out.textContent = s.unit(now[which]);
      s.input.setAttribute("aria-valuetext", s.unit(now[which]));
    }
    undoBtn.hidden = !host.canUndo();
    rubMarks.replaceChildren(...rubbed.map((r) => svgEl("circle", { cx: String(r.x), cy: String(r.y), r: String(r.r) })));
    drawnG.replaceChildren(...drawn.map((p) => svgEl("path", { d: poly(p) })));
  }

  function setRedraw(on: boolean): void {
    redrawing = on;
    rubbed = [];
    drawn = [];
    redrawBtn.setAttribute("aria-pressed", String(on));
    redrawBar.hidden = !on;
    tools.hidden = on;
    sliderBox.hidden = on;
    fig.classList.toggle("editing", on);
    glyphStage.classList.toggle("editing", on);
    if (on) {
      turn.measure();
      turn.set(host.walk().turn);
    } else {
      // Seen, the shape stands upright and fills its box again.
      turn.set(0);
      fig.removeAttribute("style");
    }
    setMode("rub");
    drawLetter();
  }
  function setMode(m: "rub" | "draw"): void {
    mode = m;
    modeRub.setAttribute("aria-pressed", String(m === "rub"));
    modeDraw.setAttribute("aria-pressed", String(m === "draw"));
  }
  redrawBtn.addEventListener("click", () => {
    setRedraw(true);
    modeRub.focus();
  });
  modeRub.addEventListener("click", () => setMode("rub"));
  modeDraw.addEventListener("click", () => setMode("draw"));
  cancelBtn.addEventListener("click", () => {
    setRedraw(false);
    redrawBtn.focus();
  });
  useBtn.addEventListener("click", () => {
    const k = key;
    if (k === null) return;
    if (rubbed.length === 0 && drawn.length === 0) {
      announce("Erase or draw something first.");
      return;
    }
    const r = rubbed;
    const d: GlyphPath[] = drawn;
    if (host.edit((s, w) => patch(s, w, k, r, d))) announce("The shape of " + keyLabel(k) + " is changed. Later writings keep this change.");
    setRedraw(false);
    redrawBtn.focus();
  });
  againBtn.addEventListener("click", () => {
    if (key !== null) host.retrain([key]);
  });
  undoBtn.addEventListener("click", () => {
    host.undo();
    announce("Undone.");
    drawLetter();
    if (undoBtn.hidden) againBtn.focus();
  });

  /** A pointer on the figure in its own units (em), read upright on the turned pad. */
  const toEm = (e: PointerEvent): { x: number; y: number } | null => {
    const vb = fig.viewBox.baseVal;
    if (!vb || vb.width === 0) return null;
    const p = viewBoxPoint(turn.toSheet(e.clientX, e.clientY), turn.size(), vb);
    return { x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 };
  };
  let down: number | null = null;
  glyphStage.addEventListener("pointerdown", (e) => {
    if (!redrawing || down !== null || turn.busy()) return;
    down = e.pointerId;
    before = { rubbed: rubbed.length, drawn: drawn.length };
    try {
      glyphStage.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer tracks: the moves still come to the figure.
    }
    e.preventDefault();
    const p = toEm(e);
    if (!p) return;
    if (mode === "rub") rubbed.push({ ...p, r: 0.05 });
    else drawn.push([p]);
    drawLetter();
  });
  glyphStage.addEventListener("pointermove", (e) => {
    if (down !== e.pointerId) return;
    const p = toEm(e);
    if (!p) return;
    if (mode === "rub") {
      const last = rubbed[rubbed.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 0.02) rubbed.push({ ...p, r: 0.05 });
    } else {
      const path = drawn[drawn.length - 1];
      if (path) path.push(p);
    }
    drawLetter();
  });
  const up = (e: PointerEvent): void => {
    if (down !== e.pointerId) return;
    down = null;
    if (mode === "draw" && (drawn[drawn.length - 1]?.length ?? 0) < 2) drawn.pop();
    drawLetter();
  };
  glyphStage.addEventListener("pointerup", up);
  glyphStage.addEventListener("pointercancel", up);

  return {
    root,
    show(k) {
      key = k !== null && host.state().hand.glyphs[k] !== undefined && ownKeys(host.state()).includes(k) ? k : null;
      overview.hidden = key !== null;
      letter.hidden = key === null;
      if (redrawing) setRedraw(false);
      if (key === null) drawOverview();
      else drawLetter();
    },
  };
}

const poly = (p: readonly { x: number; y: number }[]): string => p.map((q, i) => (i === 0 ? "M" : "L") + q.x.toFixed(4) + " " + q.y.toFixed(4)).join(" ") + (p.length === 1 ? " l0.001 0" : "");

/** A path with the rubbed spots taken out, in pieces, for the live preview. */
function cut(path: readonly { x: number; y: number }[], rubbed: readonly RubOut[]): { x: number; y: number }[][] {
  const out: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  for (const q of path) {
    if (rubbed.some((r) => Math.hypot(q.x - r.x, q.y - r.y) <= r.r)) {
      if (run.length >= 2) out.push(run);
      run = [];
    } else run.push(q);
  }
  if (run.length >= 2) out.push(run);
  return out;
}

