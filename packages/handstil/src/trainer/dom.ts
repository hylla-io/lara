/**
 * The trainer in the browser: a framework-free view over the pure state machine, with linje's
 * pen capture in the guide box. Text from the person is set as text, never as HTML.
 */
import { attachPen, type PenAttachment } from "linje/pen";
import { SETTINGS, readSetting, type SettingId } from "../adjust.ts";
import { findTool } from "../tool.ts";
import type { Hand } from "../form.ts";
import { strokePath, type Stroke } from "../linje.ts";
import { strokesAt, write } from "../write.ts";
import { charFor } from "./queue.ts";
import { createTrainer, step, type TrainerAction, type TrainerRules, type TrainerState } from "./state.ts";
import { loadTrainer, saveTrainer } from "./store.ts";
import { TRAINER_STYLES } from "./styles.ts";
import { compareView, DEFAULT_FORMULA, DEFAULT_SEED_TEXT, guideLines, sampleFromBox, sampleThumb, viewOf } from "./view-model.ts";

export interface MountTrainerOptions {
  /** The hand to start from; the built-in hand when absent. Ignored when `progress` is given. */
  readonly hand?: Hand;
  /** Called with the new hand whenever it changes. */
  readonly onChange?: (hand: Hand) => void;
  /** Called with the progress JSON after every step, to save it. */
  readonly onProgress?: (json: string) => void;
  /** Progress JSON from an earlier session. */
  readonly progress?: string;
  /** The sentence the preview writes. */
  readonly seedText?: string;
  readonly formula?: string;
  readonly queue?: readonly string[];
  readonly rules?: Partial<TrainerRules>;
}

export interface TrainerHandle {
  state(): TrainerState;
  /** Runs one step, as the controls do; an agent's adjustments come in this way. */
  dispatch(action: TrainerAction): TrainerState;
  save(): string;
  destroy(): void;
}

const SVG = "http://www.w3.org/2000/svg";
let counter = 0;

/** Builds the trainer inside `element` and returns a handle. */
export function mountTrainer(element: HTMLElement, options: MountTrainerOptions = {}): TrainerHandle {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const id = `hs${++counter}`;
  const reduced = (): boolean => win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  let state: TrainerState = options.progress
    ? loadTrainer(options.progress)
    : createTrainer({
        ...(options.hand ? { hand: options.hand } : {}),
        ...(options.queue ? { queue: options.queue } : {}),
        ...(options.rules ? { rules: options.rules } : {}),
      });
  const seedText = options.seedText ?? DEFAULT_SEED_TEXT;
  const formula = options.formula ?? DEFAULT_FORMULA;
  let drawn: Stroke[] = [];
  let live: Stroke | undefined;
  let frame: number | undefined;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const svgEl = (tag: string, attrs: Record<string, string> = {}): SVGElement => {
    const n = doc.createElementNS(SVG, tag) as SVGElement;
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const button = (label: string, onClick: () => void, cls = ""): HTMLButtonElement => {
    const b = el("button", { type: "button", ...(cls ? { class: cls } : {}) }, label);
    b.addEventListener("click", onClick);
    return b;
  };

  const style = el("style", {}, TRAINER_STYLES);
  const root = el("section", { class: "hs-trainer", "aria-labelledby": `${id}-title` });
  root.append(el("h2", { id: `${id}-title` }, "Handwriting trainer"));
  const status = el("p", { class: "hs-status", role: "status", "aria-live": "polite" });
  const progress = el("p", { class: "hs-help", id: `${id}-progress` });

  const select = el("select", { id: `${id}-char` });
  for (const k of state.queue) select.append(el("option", { value: k }, charFor(k) === k ? k : `${charFor(k)} (${k})`));
  select.addEventListener("change", () => dispatch({ type: "goto", key: select.value }));
  const nav = el("div", { class: "hs-row" });
  nav.append(
    button("Previous", () => dispatch({ type: "previous" })),
    el("label", { for: select.id }, "Character"),
    select,
    button("Next", () => dispatch({ type: "next" })),
    button("Skip", () => dispatch({ type: "skip" })),
  );

  const prompt = el("p", { class: "hs-prompt" });
  const pad = el("div", { class: "hs-pad", role: "group", "aria-label": "Writing box", "aria-describedby": `${id}-padhelp` });
  const padHelp = el("p", { class: "hs-help", id: `${id}-padhelp` },
    "Write the character in the box with Pencil, a finger or a mouse, sitting on the dark baseline with small letters reaching the line above it. Then press Add sample.");
  const padSvg = svgEl("svg", { "aria-hidden": "true" });
  pad.append(padSvg);

  const addBtn = button("Add sample", () => commit("add"), "hs-primary");
  const blendBtn = button("Blend into ideal", () => commit("blend"));
  const clearBtn = button("Clear box", () => {
    drawn = [];
    drawPad();
  });
  const padRow = el("div", { class: "hs-row" });
  padRow.append(addBtn, blendBtn, clearBtn);

  const slip = el("div", { class: "hs-slip", role: "group", "aria-labelledby": `${id}-sliptext`, hidden: "" });
  const slipText = el("p", { id: `${id}-sliptext` });
  const keepBtn = button("Keep anyway", () => dispatch({ type: "keepSlip" }));
  const dropBtn = button("Drop it", () => dispatch({ type: "dropSlip" }));
  const slipRow = el("div", { class: "hs-row" });
  slipRow.append(keepBtn, dropBtn);
  slip.append(slipText, slipRow);

  const samplesHead = el("h3", { id: `${id}-samples` }, "Samples");
  const samples = el("ul", { class: "hs-samples", "aria-labelledby": samplesHead.id });
  const compareHead = el("h3", {}, "Ideal over the samples");
  const compare = el("div", { class: "hs-compare" });
  const acceptBtn = button("Accept ideal", () => dispatch({ type: "accept" }), "hs-primary");
  const redoBtn = button("Redo character", () => dispatch({ type: "redo" }));
  const undoBtn = button("Undo adjustments", () => dispatch({ type: "undoAdjust" }));
  const decideRow = el("div", { class: "hs-row" });
  decideRow.append(acceptBtn, redoBtn, undoBtn);

  const previewHead = el("h3", {}, "Preview");
  const preview = el("div", { class: "hs-preview" });

  const settings = el("fieldset", { class: "hs-settings" });
  settings.append(el("legend", {}, "Settings"));
  const toolGroup = el("div", { class: "hs-tool", role: "radiogroup", "aria-label": "Tool" });
  const radios = (["pen", "pencil"] as const).map((kind) => {
    const r = el("input", { type: "radio", name: `${id}-tool`, value: kind, id: `${id}-tool-${kind}` });
    r.addEventListener("change", () => r.checked && dispatch({ type: "tool", kind }));
    const l = el("label", { for: r.id });
    l.append(r, doc.createTextNode(kind === "pen" ? "Pen" : "Pencil"));
    toolGroup.append(l);
    return r;
  });
  settings.append(toolGroup);
  const ranges = new Map<SettingId, { input: HTMLInputElement; output: HTMLOutputElement }>();
  for (const s of SETTINGS) {
    const row = el("div", { class: "hs-setting" });
    const input = el("input", {
      type: "range", id: `${id}-${s.id}`, min: String(s.min), max: String(s.max), step: String(s.step),
    });
    const output = el("output", { for: input.id });
    input.addEventListener("input", () => dispatch({ type: "set", setting: s.id, value: Number(input.value) }));
    row.append(el("label", { for: input.id }, `${s.label} (${s.unit})`), input, output);
    settings.append(row);
    ranges.set(s.id, { input, output });
  }
  settings.append(button("New seed", () => {
    dispatch({ type: "newSeed" });
    replay();
  }));

  root.append(status, progress, nav, prompt, padHelp, pad, padRow, slip, samplesHead, samples, compareHead, compare, decideRow, previewHead, preview, settings);
  element.append(style, root);

  const toolStyle = () => {
    const t = findTool({ hand: state.hand });
    return { tool: t.kind, color: "#1b1a18", baseWidth: 3 };
  };
  const pen: PenAttachment = attachPen(pad, {
    style: toolStyle,
    onStart: (s) => { live = s; drawPad(); },
    onPoint: (s) => { live = s; drawPad(); },
    onEnd: (s) => { live = undefined; drawn = [...drawn, s]; drawPad(); },
    onCancel: () => { live = undefined; drawPad(); },
  });

  function commit(kind: "add" | "blend"): void {
    if (drawn.length === 0) {
      status.textContent = "Nothing written yet.";
      return;
    }
    const sample = sampleFromBox(drawn, state.hand.metrics, pad.getBoundingClientRect().height || 320);
    drawn = [];
    dispatch({ type: kind, sample });
  }

  function drawPad(): void {
    const h = pad.getBoundingClientRect().height || 320;
    const g = guideLines(state.hand.metrics, h);
    padSvg.replaceChildren();
    const line = (y: number, cls: string) => padSvg.append(svgEl("line", { x1: "0", x2: "100%", y1: String(y), y2: String(y), class: cls }));
    line(g.capLine, "hs-guide");
    line(g.xLine, "hs-guide");
    line(g.baseline, "hs-guide hs-guide-base");
    line(g.descender, "hs-guide");
    for (const s of live ? [...drawn, live] : drawn) {
      padSvg.append(svgEl("path", { d: strokePath(s).d, class: "hs-ink" }));
    }
  }

  function drawPreview(limitMs?: number): void {
    const size = 30;
    const a = write(seedText, state.hand, { seed: state.seed, x: 8, y: 50, size });
    const b = write(formula, state.hand, { seed: state.seed ^ 0x5bd1e995, x: 8, y: 130, size });
    const svg = svgEl("svg", { role: "img", "aria-label": `Preview: ${seedText} Then: ${formula}`, viewBox: "0 0 900 180", preserveAspectRatio: "xMinYMin meet" });
    for (const w of [a, b]) {
      const strokes = limitMs === undefined ? w.strokes : strokesAt(w, limitMs);
      for (const s of strokes) {
        const p = strokePath(s, { profile: w.widthProfile });
        svg.append(svgEl("path", { d: p.d, fill: s.meta.color, ...(p.opacity < 1 ? { "fill-opacity": String(p.opacity) } : {}) }));
      }
    }
    preview.replaceChildren(svg);
  }

  function replay(): void {
    if (frame !== undefined) win?.cancelAnimationFrame(frame);
    frame = undefined;
    if (reduced() || !win?.requestAnimationFrame) return drawPreview();
    const total = 1500;
    let start: number | undefined;
    const tick = (now: number): void => {
      start ??= now;
      const t = now - start;
      // The writing is shown at a fixed quick pace, whatever its real duration.
      drawPreview(t >= total ? undefined : t * 8);
      frame = t >= total ? undefined : win.requestAnimationFrame(tick);
    };
    frame = win.requestAnimationFrame(tick);
  }

  function render(): void {
    const v = viewOf(state);
    status.textContent = state.notice;
    progress.textContent = v.progress;
    select.value = v.key;
    prompt.replaceChildren(doc.createTextNode("Write"), el("strong", {}, v.char));
    pad.setAttribute("aria-label", `Writing box for ${v.char}`);
    blendBtn.disabled = !v.canBlend;
    acceptBtn.disabled = !v.canAccept;
    redoBtn.disabled = !v.canRedo;
    undoBtn.disabled = !v.canUndoAdjust;
    if (v.pending) {
      const shown = slip.hasAttribute("hidden");
      slip.removeAttribute("hidden");
      if (shown) keepBtn.focus();
      slipText.textContent = v.pending;
    } else slip.setAttribute("hidden", "");
    samplesHead.textContent = `Samples (${v.samples}, ${v.status})`;
    samples.replaceChildren(...state.entries[v.key]?.samples.map((s, i) => {
      const t = sampleThumb(s);
      const li = el("li");
      const svg = svgEl("svg", { viewBox: t.viewBox, role: "img", "aria-label": `Sample ${i + 1}` });
      for (const d of t.paths) svg.append(svgEl("path", { d, class: "hs-line" }));
      li.append(svg, button(`Remove sample ${i + 1}`, () => dispatch({ type: "remove", index: i })));
      return li;
    }) ?? []);
    const c = compareView(state);
    const csvg = svgEl("svg", { viewBox: c.viewBox, role: "img", "aria-label": c.ideal.length > 0 ? `Fitted ideal of ${v.char} over ${v.samples} samples` : `No ideal of ${v.char} yet` });
    for (const d of c.samples) csvg.append(svgEl("path", { d, class: "hs-ghost" }));
    for (const d of c.ideal) csvg.append(svgEl("path", { d, class: "hs-ideal" }));
    compare.replaceChildren(csvg);
    const kind = findTool({ hand: state.hand }).kind;
    for (const r of radios) r.checked = r.value === kind;
    for (const s of SETTINGS) {
      const r = ranges.get(s.id)!;
      const value = readSetting(state.hand, s.id);
      if (doc.activeElement !== r.input) r.input.value = String(value);
      r.output.textContent = String(Math.round(value * 1000) / 1000);
    }
    if (frame === undefined) drawPreview();
    drawPad();
  }

  function dispatch(action: TrainerAction): TrainerState {
    const before = state.hand;
    state = step(state, action);
    render();
    if (state.hand !== before) options.onChange?.(state.hand);
    options.onProgress?.(saveTrainer(state));
    return state;
  }

  render();
  return {
    state: () => state,
    dispatch,
    save: () => saveTrainer(state),
    destroy() {
      if (frame !== undefined) win?.cancelAnimationFrame(frame);
      pen.detach();
      style.remove();
      root.remove();
    },
  };
}
