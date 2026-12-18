/**
 * The trainer in the browser: a framework-free view over the pure state machine, with linje's
 * pen capture in the guide box. Text from the person is set as text, never as HTML.
 */
import { attachPen, type PenAttachment } from "linje/pen";
import { SETTINGS, readSetting, type SettingId } from "../adjust.ts";
import { findTool } from "../tool.ts";
import { type Hand, MAX_VARIATION, NATURAL_FEATURES, VARIATION_KINDS, type VariationKind } from "../form.ts";
import { strokePath, type Stroke } from "../linje.ts";
import { strokesAt, write } from "../write.ts";
import { charFor } from "./queue.ts";
import { focusTarget } from "./focus.ts";
import { createTrainer, step, type TrainerAction, type TrainerRules, type TrainerState } from "./state.ts";
import { loadTrainer, saveTrainer } from "./store.ts";
import { TRAINER_STYLES } from "./styles.ts";
import { TRAINER_PEN } from "./pen.ts";
import {
  compareView,
  DEFAULT_FORMULA,
  DEFAULT_SEED_TEXT,
  guideLines,
  letterVariation,
  previewFrame,
  sampleFromBox,
  sampleThumb,
  valueText,
  VARIATION_LABELS,
  variationRow,
  variationRowLabel,
  viewOf,
} from "./view-model.ts";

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
  const button = (label: string, onClick: () => void, cls = "", focusKey = ""): HTMLButtonElement => {
    const b = el("button", { type: "button", ...(cls ? { class: cls } : {}), ...(focusKey ? { "data-hs-focus": focusKey } : {}) }, label);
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
  const pad = el("div", { class: "hs-pad", role: "group", "aria-label": "Writing box", "aria-describedby": `${id}-padhelp`, tabindex: "-1", "data-hs-focus": "pad" });
  const padHelp = el("p", { class: "hs-help", id: `${id}-padhelp` },
    "Write the character in the box with Pencil, a finger or a mouse, sitting on the dark baseline with small letters reaching the line above it. Then press Add sample.");
  const padSvg = svgEl("svg", { "aria-hidden": "true" });
  pad.append(padSvg);

  const addBtn = button("Add sample", () => commit("add"), "hs-primary", "add");
  const blendBtn = button("Blend into ideal", () => commit("blend"), "", "blend");
  const clearBtn = button("Clear box", () => {
    drawn = [];
    drawPad();
  }, "", "clear");
  const padRow = el("div", { class: "hs-row" });
  padRow.append(addBtn, blendBtn, clearBtn);

  const slip = el("div", { class: "hs-slip", role: "group", "aria-labelledby": `${id}-sliptext`, hidden: "" });
  const slipText = el("p", { id: `${id}-sliptext` });
  const keepBtn = button("Keep anyway", () => dispatch({ type: "keepSlip" }), "", "keep");
  const dropBtn = button("Drop it", () => dispatch({ type: "dropSlip" }), "", "drop");
  const slipRow = el("div", { class: "hs-row" });
  slipRow.append(keepBtn, dropBtn);
  slip.append(slipText, slipRow);

  const samplesHead = el("h3", { id: `${id}-samples` }, "Samples");
  const samples = el("ul", { class: "hs-samples", "aria-labelledby": samplesHead.id });
  const compareHead = el("h3", {}, "Ideal over the samples");
  // The two kinds of line differ in thickness as well as colour, and this key says so in words.
  const compareKey = el("p", { class: "hs-help", id: `${id}-comparekey` }, "Thin grey lines are your samples; the thick line is the ideal.");
  const compare = el("div", { class: "hs-compare" });
  const acceptBtn = button("Accept ideal", () => dispatch({ type: "accept" }), "hs-primary", "accept");
  const redoBtn = button("Redo character", () => dispatch({ type: "redo" }), "", "redo");
  const undoBtn = button("Undo adjustments", () => dispatch({ type: "undoAdjust" }), "", "undo");
  const decideRow = el("div", { class: "hs-row" });
  decideRow.append(acceptBtn, redoBtn, undoBtn);

  const varyHead = el("h3", { id: `${id}-vary` }, "How this letter varies");
  const varyHelp = el("p", { class: "hs-help", id: `${id}-varyhelp` },
    "Twelve fresh writings of the letter with the variation set below. Move the slider until they vary as much as you want.");
  // One picture with one name: a list of twelve separately named pictures says the same thing twelve times.
  const varyRow = el("div", { class: "hs-variations", role: "img", "aria-describedby": varyHelp.id });
  const varyNew = button("Draw twelve new", () => dispatch({ type: "newSeed" }), "", "vary-new");
  const varyRange = (kind: VariationKind | "all", label: string, max: number) => {
    const row = el("div", { class: "hs-setting" });
    const input = el("input", { type: "range", id: `${id}-vary-${kind}`, min: "0", max: String(max), step: "0.05", "data-hs-focus": `vary-${kind}` });
    // The visible value is plain text; the slider's own value text carries it to assistive technology.
    const output = el("span", { class: "hs-value", "aria-hidden": "true" });
    input.addEventListener("input", () => dispatch({ type: "vary", kind, value: Number(input.value) }));
    row.append(el("label", { for: input.id }, label), input, output);
    return { row, input, output };
  };
  const varyAll = varyRange("all", "How much this letter varies (times the hand)", 3);
  const varyMore = el("details", { class: "hs-vary-more" });
  varyMore.append(el("summary", {}, "Each kind of variation"));
  const varyKinds = new Map(VARIATION_KINDS.map((k) => {
    const r = varyRange(k, `${VARIATION_LABELS[k]} (times the hand)`, Math.min(3, MAX_VARIATION));
    varyMore.append(r.row);
    return [k, r] as const;
  }));
  const varyBox = el("div", { class: "hs-vary" });
  varyBox.append(varyHelp, varyRow, varyNew, varyAll.row, varyMore);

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
  const naturalGroup = el("fieldset", { class: "hs-natural" });
  naturalGroup.append(el("legend", {}, "Natural writing"));
  const switches = new Map(NATURAL_FEATURES.map((feature) => {
    const box = el("input", { type: "checkbox", id: `${id}-natural-${feature}`, "data-hs-focus": `natural-${feature}` });
    box.addEventListener("change", () => dispatch({ type: "natural", feature, on: box.checked }));
    const l = el("label", { for: box.id });
    l.append(box, doc.createTextNode(SETTINGS.find((s) => s.id === `natural.${feature}`)?.label ?? feature));
    naturalGroup.append(l);
    return [feature, box] as const;
  }));
  settings.append(naturalGroup);
  const ranges = new Map<SettingId, { input: HTMLInputElement; output: HTMLSpanElement }>();
  for (const s of SETTINGS) {
    const row = el("div", { class: "hs-setting" });
    const input = el("input", {
      type: "range", id: `${id}-${s.id}`, min: String(s.min), max: String(s.max), step: String(s.step),
    });
    const output = el("span", { class: "hs-value", "aria-hidden": "true" });
    input.addEventListener("input", () => dispatch({ type: "set", setting: s.id, value: Number(input.value) }));
    row.append(el("label", { for: input.id }, `${s.label} (${s.unit})`), input, output);
    settings.append(row);
    ranges.set(s.id, { input, output });
  }
  settings.append(button("New seed", () => {
    dispatch({ type: "newSeed" });
    replay();
  }));

  root.append(status, progress, nav, prompt, padHelp, pad, padRow, slip, samplesHead, samples, compareHead, compareKey, compare, decideRow, varyHead, varyBox, previewHead, preview, settings);
  element.append(style, root);

  const toolStyle = () => {
    const t = findTool({ hand: state.hand });
    return { tool: t.kind, color: "#1b1a18", baseWidth: 3 };
  };
  const pen: PenAttachment = attachPen(pad, {
    ...TRAINER_PEN,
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
    let start: number | undefined;
    const tick = (now: number): void => {
      start ??= now;
      // The writing is shown at a fixed quick pace, whatever its real duration; reduced motion,
      // even when turned on mid-way, shows it whole at once.
      const f = previewFrame(now - start, { total: 1500, pace: 8, reduced: reduced() });
      drawPreview(f.limitMs);
      frame = f.done ? undefined : win.requestAnimationFrame(tick);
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
      li.append(svg, button(`Remove sample ${i + 1}`, () => dispatch({ type: "remove", index: i }), "", `remove-${i}`));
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
      setText(r.output, valueText(value, s.unit));
      r.input.setAttribute("aria-valuetext", valueText(value, s.unit));
    }
    const lv = letterVariation(state);
    const setRange = (r: { input: HTMLInputElement; output: HTMLSpanElement }, value: number) => {
      if (doc.activeElement !== r.input) r.input.value = String(value);
      setText(r.output, valueText(value, "times"));
      r.input.setAttribute("aria-valuetext", `${valueText(value, "times")} the hand`);
      r.input.disabled = lv.glyph === undefined;
    };
    setRange(varyAll, lv.all);
    for (const k of lv.kinds) setRange(varyKinds.get(k.kind)!, k.value);
    const row = variationRow(state);
    if (row.length === 0) varyRow.setAttribute("aria-label", `No writings of ${v.char} yet`);
    else varyRow.setAttribute("aria-label", variationRowLabel(v.char, row.length, lv.all));
    varyRow.replaceChildren(...row.map(({ written }) => {
      const svg = svgEl("svg", { viewBox: "0 0 60 60", "aria-hidden": "true", focusable: "false" });
      for (const s of written.strokes) {
        const p = strokePath(s, { profile: written.widthProfile });
        svg.append(svgEl("path", { d: p.d, class: "hs-ink" }));
      }
      return svg;
    }));
    for (const [feature, box] of switches) box.checked = state.hand.settings.natural[feature].on;
    if (frame === undefined) drawPreview();
    drawPad();
  }

  /** Sets text only when it changes, so nothing is rewritten that a screen reader might read again. */
  function setText(n: Element, text: string): void {
    if (n.textContent !== text) n.textContent = text;
  }

  const focusKeyOf = (n: Element | null): string | null => (n && root.contains(n) ? n.getAttribute("data-hs-focus") : null);
  const canFocus = (n: Element): boolean =>
    !(n as HTMLButtonElement).disabled && n.closest("[hidden]") === null && n.isConnected;

  /** After a render, puts focus back on the control it was on, or on a neighbour when that is gone or off. */
  function keepFocus(was: string | null, before: Element | null): void {
    const now = doc.activeElement;
    // Focus that a render moved on purpose, such as to the held-sample question, stays where it went.
    const kept = now !== null && root.contains(now) && canFocus(now);
    const available = new Set<string>();
    for (const n of root.querySelectorAll("[data-hs-focus]")) if (canFocus(n)) available.add(n.getAttribute("data-hs-focus")!);
    const target = focusTarget({ was, kept, available });
    if (target === null) return;
    const n = root.querySelector<HTMLElement>(`[data-hs-focus="${target}"]`);
    n?.focus();
  }

  function dispatch(action: TrainerAction): TrainerState {
    const before = state.hand;
    const focused = doc.activeElement;
    const was = focusKeyOf(focused);
    state = step(state, action);
    render();
    keepFocus(was, focused);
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
