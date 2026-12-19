/**
 * Browser entry of "My hand": handstil's trainer, loaded from and saved to the server (with a copy
 * on this device), letters traced from a photo, and an agent's proposed adjustments. One calm start
 * leads to three steps (hand-steps.ts): Train (five boxes a letter, small letters first, the set's
 * letters below), Variations, Tune in words; each shows only its own part, with one primary action.
 * The save state is the shell's sync dot.
 */
import { findTool, guideLines, type Hand, NATURAL_FEATURES, VARIATION_KINDS } from "handstil";
import {
  charFor,
  DEFAULT_QUEUE,
  letterVariation,
  mountTrainer,
  type MountTrainerOptions,
  SETTINGS,
  type TrainerHandle,
  type TrainerSample,
  VARIATION_LABELS,
  variationRow,
} from "handstil/trainer";
import { strokePath } from "linje";
import { initAdvise } from "./advise-view.ts";
import { announce, el, must } from "./dom.ts";
import { API_HAND, handFailure } from "./hand-api.ts";
import { createHandSaver, LOCAL_KEY, type SaveState, saveStateText } from "./hand-save.ts";
import {
  BOXES,
  boxesOf,
  HAND_SETS,
  isTrained,
  type HandSet,
  type HandStep,
  handTitle,
  handTrail,
  nextToTrain,
  START_HASH,
  setKeys,
  setName,
  setOf,
  startOffer,
  stepOf,
  trainAction,
  trainEyebrow,
  trainHeading,
  VARIATIONS_SHOWN,
  variationsNote,
  varyText,
} from "./hand-steps.ts";
import { initPhoto } from "./photo-view.ts";
import { mountShell } from "./shell.ts";
import { fetchStoredHand } from "./stored-hand.ts";
import { send } from "./transport.ts";

const shell = mountShell({ place: "hand", trail: handTrail(stepOf(location.hash)) });
const view = must<HTMLElement>("#main");
const start = must<HTMLElement>("#start");
const steps = must<HTMLElement>("#steps");
const startGist = must<HTMLElement>("#start-gist");
const startTrain = must<HTMLAnchorElement>("#start-train");
const note = must<HTMLElement>("#hand-note");
const stepEyebrow = must<HTMLElement>("#step-eyebrow");
const stepHeading = must<HTMLElement>("#step-h");
const stepLede = must<HTMLElement>("#step-lede");
const holder = must<HTMLElement>("#trainer");

async function put(body: string) {
  try {
    // Through the transport: inside Zephium the page's server on the device writes it to the log.
    const res = await send(API_HAND, { method: "PUT", headers: { "Content-Type": "application/json" }, body });
    return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
  } catch {
    return { status: null, body: null };
  }
}

let lastSaid = "";
const saver = createHandSaver({
  put,
  store: { get: () => localStorage.getItem(LOCAL_KEY), set: (t) => localStorage.setItem(LOCAL_KEY, t), remove: () => localStorage.removeItem(LOCAL_KEY) },
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (id) => window.clearTimeout(id),
  onState: (s: SaveState) => {
    const words = saveStateText(s);
    if (s.kind === "waiting" || s.kind === "saving") shell.sync("saving");
    else if (s.kind === "saved") shell.sync("saved", s.note);
    else if (s.kind === "device" || s.kind === "failed") shell.sync("offline", words || undefined);
    // Only a save that did not reach the server, or a device that keeps no copy, is spoken, once per message.
    const said = s.kind === "failed" || s.kind === "device" ? s.message : s.kind === "saved" && s.note !== undefined ? s.note : "";
    if (said !== "" && said !== lastSaid) announce(said);
    if (s.kind !== "waiting" && s.kind !== "saving") lastSaid = said;
  },
});
// A change waiting to be sent goes out before the page closes.
addEventListener("pagehide", () => void saver.flush());

let handle: TrainerHandle;
let step: HandStep = stepOf(location.hash);

function mount(options: MountTrainerOptions): TrainerHandle {
  return mountTrainer(holder, {
    ...options,
    onProgress: (json) => {
      saver.change(handle.state().hand, json);
      drawWords();
    },
  });
}

/** A new trainer asks for small letters first, then capitals, digits and symbols. */
const ORDER = HAND_SETS.flatMap((s) => DEFAULT_QUEUE.map((q) => q.key).filter((k) => setOf(k) === s.id));

const stored = await fetchStoredHand();
let fresh = false;
try {
  handle = mount(stored.progress ? { progress: stored.progress } : stored.hand ? { hand: stored.hand, queue: ORDER } : { queue: ORDER });
} catch {
  // Progress this build cannot read: start again from the hand, and say so.
  fresh = true;
  holder.replaceChildren();
  handle = mount(stored.hand ? { hand: stored.hand, queue: ORDER } : { queue: ORDER });
}

// ---- the trainer, cut into the steps' parts ------------------------------------------------------
// The trainer draws one long form. Its pieces stay inside its own root (so it keeps focus right after
// each step) and are grouped there: the writing for Train, the variations and settings for Variations.
// What this page draws itself (the boxes, the letters, the variations) drives the trainer by its
// actions and by its own buttons, which stay out of sight.

const root = must<HTMLElement>("#trainer .hs-trainer");
const part = <T extends Element>(selector: string): T => {
  const n = root.querySelector<T>(selector);
  if (!n) throw new Error("lara-sida: the trainer has no " + selector);
  return n;
};
const before = (n: Element): HTMLElement => n.previousElementSibling as HTMLElement;

const pad = part<HTMLElement>(".hs-pad");
const addButton = part<HTMLButtonElement>('[data-hs-focus="add"]');
const clearButton = part<HTMLButtonElement>('[data-hs-focus="clear"]');
const slip = part<HTMLElement>(".hs-slip");
const compareKey = part<HTMLElement>('[id$="-comparekey"]');
const compare = part<HTMLElement>(".hs-compare");
const preview = part<HTMLElement>(".hs-preview");
const previewHead = before(preview);
const settings = part<HTMLElement>(".hs-settings");
// The rest of the trainer's own form is replaced by this page's parts; it stays, out of sight, so the trainer works as it was made.
const unused = el("div", { attrs: { hidden: "" } }, [...root.children].filter((n) => n.tagName !== "H2" && n !== slip && n !== compareKey && n !== compare && n !== preview && n !== previewHead && n !== settings && n !== pad));

const SVG_NS = "http://www.w3.org/2000/svg";
const svgEl = (tag: string, attrs: Record<string, string> = {}): SVGElement => {
  const n = document.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const more = (summary: string, hint: string, children: readonly Node[]): HTMLDetailsElement =>
  el("details", { class: "more" }, [el("summary", {}, [summary + " ", el("span", { class: "muted small", text: hint })]), el("div", { class: "body" }, children)]);
const button = (text: string, cls: string, onClick: () => void): HTMLButtonElement => {
  const b = el("button", { class: cls, text, attrs: { type: "button" } });
  b.addEventListener("click", onClick);
  return b;
};

const current = (): string => handle.state().queue[handle.state().index] ?? "";
const samplesOf = (key: string): readonly TrainerSample[] => handle.state().entries[key]?.samples ?? [];

// ---- Train: five boxes, one primary action, the letters of the set ---------------------------------

const boxes = el("div", { class: "boxes hand-boxes", attrs: { role: "group" } });
const trainNote = el("p", { class: "small muted hand-train-note", attrs: { role: "status" } });
const primary = button("", "btn primary lg", () => onPrimary());
const clearBox = button("", "btn quiet", () => {
  clearButton.click();
  trainNote.textContent = "";
});
const redoBox = button("", "btn quiet", () => {
  const n = samplesOf(current()).length;
  if (n > 0) handle.dispatch({ type: "remove", index: n - 1 });
});
const trainButtons = el("div", { class: "btns" }, [primary, clearBox, redoBox]);
const setSeg = el("div", { class: "seg", attrs: { role: "group", "aria-label": "Which letters" } });
const setHead = el("h2", { class: "sect-h", attrs: { id: "letters-h" } });
const letters = el("ul", { class: "letters hand-letters", attrs: { "aria-labelledby": "letters-h" } });
let shownSet: HandSet | null = null;
const setButtons = HAND_SETS.map((s) =>
  button(s.short, "", () => {
    shownSet = s.id;
    drawLetters();
  }),
);
for (const [i, b] of setButtons.entries()) b.setAttribute("aria-label", HAND_SETS[i]!.name);
setSeg.append(...setButtons);

// Start over: quiet, behind More, and always asked once more, since a test run or a bad day can leave letters that are not his.
const restartWords = el("p", { class: "small", attrs: { role: "status" } });
const restartYes = button("", "btn", () => doRestart());
const restartNo = button("Keep them", "btn quiet", () => askRestart(null));
const restartAsk = el("div", { class: "hand-restart-ask" }, [restartWords, el("div", { class: "btns" }, [restartYes, restartNo])]);
restartAsk.hidden = true;
const restartLetter = button("", "btn quiet", () => askRestart("letter"));
const restartAll = button("Start over with the whole hand", "btn quiet", () => askRestart("all"));
const restartChoices = el("div", { class: "btns" }, [restartLetter, restartAll]);
const restartMore = more("More", "start over", [el("p", { class: "small muted", text: "Your letters are saved by themselves when five boxes are full. Start over clears what you wrote; the settings stay." }), restartChoices, restartAsk]);
restartMore.classList.add("hand-restart");
let restarting: "letter" | "all" | null = null;
const trainedKeys = (): string[] => Object.keys(handle.state().entries).filter((k) => samplesOf(k).length > 0 || handle.state().entries[k]?.status === "accepted");
function askRestart(what: "letter" | "all" | null): void {
  restarting = what;
  restartAsk.hidden = what === null;
  restartChoices.hidden = what !== null;
  if (what === null) {
    restartLetter.focus();
    return;
  }
  const n = trainedKeys().length;
  restartWords.textContent = what === "letter" ? "Clear what you wrote for " + charFor(current()) + "? It cannot be undone." : "Clear all " + n + (n === 1 ? " letter" : " letters") + " you trained? It cannot be undone.";
  restartYes.textContent = what === "letter" ? "Clear " + charFor(current()) : "Clear the whole hand";
  restartYes.focus();
}
function doRestart(): void {
  const what = restarting;
  if (what === null) return;
  const here = current();
  if (what === "letter") {
    if (handle.state().entries[here] !== undefined) handle.dispatch({ type: "redo" });
  } else {
    for (const k of trainedKeys()) {
      handle.dispatch({ type: "goto", key: k });
      handle.dispatch({ type: "redo" });
    }
    handle.dispatch({ type: "goto", key: ORDER[0] ?? here });
  }
  if (what === "letter" && current() !== here) handle.dispatch({ type: "goto", key: here });
  trainNote.textContent = "";
  restartMore.open = false;
  askRestart(null);
  announce(what === "letter" ? "Cleared " + charFor(here) + ". Write it again." : "Cleared the whole hand. Start again with " + charFor(current()) + ".");
  primary.focus();
}

const trainPart = el("div", { class: "hand-part", attrs: { "data-part": "train" } }, [
  boxes,
  slip,
  trainNote,
  trainButtons,
  el("section", { class: "sect hand-set", attrs: { "aria-labelledby": "letters-h" } }, [setHead, setSeg, letters]),
  more("The shape Lära learned", "your writings under the shape it fitted", [compareKey, compare]),
  restartMore,
]);

/** A box's picture of one kept writing, on the same lines it was written on. */
function sampleSvg(s: TrainerSample): SVGElement {
  const metrics = handle.state().hand.metrics;
  const unit = guideLines(metrics, 1);
  const h = s.baseline / unit.baseline;
  const w = (h * 3) / 4;
  const g = guideLines(metrics, h);
  const svg = svgEl("svg", { viewBox: "0 0 " + w.toFixed(1) + " " + h.toFixed(1), "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  svg.append(svgEl("line", { x1: "0", x2: w.toFixed(1), y1: g.baseline.toFixed(1), y2: g.baseline.toFixed(1), class: "hand-base" }));
  for (const st of s.strokes) svg.append(svgEl("path", { d: strokePath(st).d, class: "hs-ink" }));
  return svg;
}

let boxesDrawn = "";
function drawBoxes(): void {
  const key = current();
  const list = samplesOf(key);
  const kinds = boxesOf(list.length);
  const pending = handle.state().pending !== undefined;
  const sign = key + ":" + list.length + ":" + String(pending);
  boxes.setAttribute("aria-label", "Boxes for " + charFor(key) + ": " + list.length + " of " + kinds.length + " written");
  if (sign === boxesDrawn) return;
  boxesDrawn = sign;
  boxes.replaceChildren(
    ...kinds.map((kind, i) => {
      const box = el("div", { class: "box " + (kind === "now" ? "now" : kind === "empty" ? "empty" : "filled") }, [el("span", { class: "n", text: String(i + 1), attrs: { "aria-hidden": "true" } })]);
      if (kind === "filled") {
        box.append(sampleSvg(list[i]!));
        box.setAttribute("role", "img");
        box.setAttribute("aria-label", "Box " + (i + 1) + ": written");
      } else if (kind === "now") box.append(pad);
      return box;
    }),
  );
  // The pad moved into its new box: its lines are drawn again for the box's size.
  clearButton.click();
}

function drawLetters(): void {
  const s = handle.state();
  const key = current();
  const set = shownSet ?? setOf(key);
  const keys = setKeys(s, set);
  const done = keys.filter((k) => isTrained(s, k)).length;
  setHead.replaceChildren(setName(set) + " ", el("span", { class: "count", text: done + " of " + keys.length + " trained" }));
  for (const [i, b] of setButtons.entries()) b.setAttribute("aria-pressed", String(HAND_SETS[i]!.id === set));
  letters.replaceChildren(
    ...keys.map((k) => {
      const state = k === key ? "now" : isTrained(s, k) ? "done" : "todo";
      const c = charFor(k);
      const b = button(c, "", () => {
        handle.dispatch({ type: "goto", key: k });
        trainNote.textContent = "";
        boxes.scrollIntoView({ block: "nearest" });
      });
      b.setAttribute("aria-label", c + (state === "done" ? ", trained" : state === "now" ? ", writing now" : ""));
      if (state === "now") b.setAttribute("aria-current", "true");
      return el("li", { class: state }, [b]);
    }),
  );
}

function drawTrain(): void {
  const s = handle.state();
  const key = current();
  const n = samplesOf(key).length;
  const act = trainAction(s, key);
  const pending = s.pending !== undefined;
  primary.textContent = act.label;
  trainButtons.hidden = pending;
  clearBox.textContent = "Clear box " + (n + 1);
  clearBox.hidden = act.kind !== "keep";
  redoBox.textContent = "Redo box " + n;
  redoBox.hidden = n === 0;
  restartLetter.textContent = "Start over with " + charFor(key);
  restartLetter.hidden = handle.state().entries[key] === undefined;
  restartAll.hidden = trainedKeys().length === 0;
  // An empty hand has nothing to start over: the More row goes too, rather than opening on no button.
  restartMore.hidden = restartLetter.hidden && restartAll.hidden && restarting === null;
  drawBoxes();
  drawLetters();
}

function onPrimary(): void {
  const key = current();
  const act = trainAction(handle.state(), key);
  if (act.kind === "keep") {
    const was = handle.state();
    addButton.click();
    if (handle.state() === was) trainNote.textContent = "Write in box " + (samplesOf(key).length + 1) + " first.";
    else trainNote.textContent = "";
    // The last box filled trains the letter at once, and it is saved; the page stays on it until Next.
    if (samplesOf(key).length >= BOXES && handle.state().entries[key]?.status !== "accepted") {
      handle.dispatch({ type: "accept" });
      if (current() !== key) handle.dispatch({ type: "goto", key });
      announce("Trained " + charFor(key) + ".");
    }
    return;
  }
  trainNote.textContent = "";
  if (handle.state().entries[key]?.status !== "accepted") handle.dispatch({ type: "accept" });
  if (act.kind === "next") {
    handle.dispatch({ type: "goto", key: act.next });
    announce("Trained " + charFor(key) + ". Now " + charFor(act.next) + ".");
    primary.focus();
  } else location.hash = START_HASH;
}

// The lines in the writing box follow its size.
new ResizeObserver(() => {
  if (pad.isConnected && pad.getBoundingClientRect().height > 0) clearButton.click();
}).observe(pad);

// ---- Variations: his letter drawn fresh, how much it varies, and the whole hand's settings ---------

const varyLine = el("p", { class: "hand-vary-line" });
const varyWrite = el("a", { class: "btn", attrs: { href: "#train" } });
varyWrite.addEventListener("click", () => {
  const k = varyKey;
  if (k !== "" && k !== current()) handle.dispatch({ type: "goto", key: k });
});
const varyFew = el("div", { class: "hand-vary-few" }, [varyLine, el("div", { class: "btns" }, [varyWrite])]);
const varyPick = el("ul", { class: "chips hand-vary-pick", attrs: { "aria-label": "Your learned letters" } });
const varyRow = el("div", { class: "hand-vary-row", attrs: { role: "img" } });
// Its own seed: new writings here change nothing in the hand, so nothing is saved for them.
let varySeed = 1;
const varyNew = button("Draw new ones", "btn quiet", () => {
  varySeed = (Math.imul(varySeed, 1664525) + 1013904223) >>> 0;
  drawVariations();
});

interface Slider {
  readonly row: HTMLElement;
  readonly input: HTMLInputElement;
  readonly output: HTMLElement;
}
function slider(id: string, label: string, onInput: (v: number) => void): Slider {
  const input = el("input", { attrs: { type: "range", id, min: "0", max: "3", step: "0.05" } });
  const output = el("span", { class: "num", attrs: { "aria-hidden": "true" } });
  input.addEventListener("input", () => onInput(Number(input.value)));
  return { row: el("div", { class: "hand-slider" }, [el("label", { text: label, attrs: { for: id } }), input, output]), input, output };
}
const varyAll = slider("vary-all", "How much it varies", (value) => handle.dispatch({ type: "vary", kind: "all", value }));
const varyKinds = VARIATION_KINDS.map((kind) => ({ kind, s: slider("vary-" + kind, VARIATION_LABELS[kind], (value) => handle.dispatch({ type: "vary", kind, value })) }));
const varyOn = el("div", { class: "hand-vary-on" }, [
  varyRow,
  el("div", { class: "btns" }, [varyNew]),
  varyAll.row,
  more("Each kind of variation", "starts, ends, curves, width, size, lean, height", varyKinds.map((k) => k.s.row)),
]);

const toolSeg = el("div", { class: "seg", attrs: { role: "group", "aria-label": "Writing tool" } });
const toolButtons = (["pen", "pencil"] as const).map((kind) => {
  const b = button(kind === "pen" ? "Pen" : "Pencil", "", () => handle.dispatch({ type: "tool", kind }));
  b.dataset.tool = kind;
  return b;
});
toolSeg.append(...toolButtons);
const switches = NATURAL_FEATURES.map((feature) => {
  const name = SETTINGS.find((s) => s.id === "natural." + feature)?.label ?? feature;
  const sw = el("button", { class: "switch", attrs: { type: "button", role: "switch", "aria-label": name, "aria-checked": "false" } });
  sw.addEventListener("click", () => handle.dispatch({ type: "natural", feature, on: sw.getAttribute("aria-checked") !== "true" }));
  return { feature, sw, row: el("div", { class: "change hand-switch" }, [el("span", { class: "t" }, [el("b", { text: name, attrs: { "aria-hidden": "true" } })]), sw]) };
});

const variationsPart = el("div", { class: "hand-part", attrs: { "data-part": "variations" } }, [
  varyPick,
  varyFew,
  varyOn,
  previewHead,
  preview,
  more("Settings for the whole hand", "tool, natural writing, slant, size and more", [
    el("p", { class: "hand-label", text: "Writing tool" }),
    toolSeg,
    el("p", { class: "hand-label", text: "Natural writing" }),
    ...switches.map((s) => s.row),
    settings,
  ]),
]);
root.append(trainPart, variationsPart, unused);

let varyKey = "";
let varyDrawn = "";
function setSlider(s: Slider, value: number, label: string): void {
  if (document.activeElement !== s.input) s.input.value = String(value);
  const t = varyText(value);
  s.output.textContent = t.shown;
  s.input.setAttribute("aria-valuetext", t.spoken);
  s.input.setAttribute("aria-label", label);
}

function drawVariations(): void {
  const s = handle.state();
  varyKey = current();
  const c = charFor(varyKey);
  const learnedKeys = s.queue.filter((k) => s.entries[k]?.status === "accepted" || s.entries[k]?.fitted !== undefined);
  varyPick.hidden = learnedKeys.length < 2;
  if (!varyPick.hidden) {
    varyPick.replaceChildren(
      ...learnedKeys.map((k) => {
        const b = button(charFor(k), "chip", () => handle.dispatch({ type: "goto", key: k }));
        b.setAttribute("aria-pressed", String(k === varyKey));
        return el("li", {}, [b]);
      }),
    );
  }
  const note = variationsNote(s, varyKey, s.rules.fitAfter);
  varyFew.hidden = note.learned;
  varyOn.hidden = !note.learned;
  varyLine.textContent = note.words;
  varyWrite.textContent = note.button;
  if (!note.learned) return;
  const lv = letterVariation(s);
  setSlider(varyAll, lv.all, "How much " + c + " varies");
  for (const k of lv.kinds) setSlider(varyKinds.find((v) => v.kind === k.kind)!.s, k.value, k.label + ", " + c);
  const sign = varyKey + ":" + varySeed + ":" + JSON.stringify(lv) + ":" + JSON.stringify(s.hand.settings);
  if (sign === varyDrawn) return;
  varyDrawn = sign;
  const row = variationRow({ ...s, seed: varySeed }, { count: VARIATIONS_SHOWN, size: 100 });
  const paths = row.map(({ written }) => written.strokes.map((st) => strokePath(st, { profile: written.widthProfile })));
  // One frame for all of them, so a difference between two is a difference in the writing.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of paths.flat()) {
    if (!p.bounds) continue;
    minX = Math.min(minX, p.bounds.minX);
    minY = Math.min(minY, p.bounds.minY);
    maxX = Math.max(maxX, p.bounds.maxX);
    maxY = Math.max(maxY, p.bounds.maxY);
  }
  if (!Number.isFinite(minX)) [minX, minY, maxX, maxY] = [0, 0, 100, 100];
  const padding = 0.15 * Math.max(maxX - minX, maxY - minY);
  const box = [minX - padding, minY - padding, maxX - minX + 2 * padding, maxY - minY + 2 * padding].map((v) => v.toFixed(1)).join(" ");
  varyRow.setAttribute("aria-label", VARIATIONS_SHOWN + " fresh writings of " + c + ", each a little different");
  varyRow.replaceChildren(
    ...paths.map((ps) => {
      const svg = svgEl("svg", { viewBox: box, "aria-hidden": "true", focusable: "false" });
      for (const p of ps) svg.append(svgEl("path", { d: p.d, class: "hs-ink" }));
      return svg;
    }),
  );
}

function drawSettings(): void {
  const hand = handle.state().hand;
  const tool = findTool({ hand }).kind;
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
  for (const s of switches) s.sw.setAttribute("aria-checked", String(hand.settings.natural[s.feature].on));
}

// ---- the words: start gist and step headings ----------------------------------------------------

function drawWords(): void {
  const s = handle.state();
  const offer = startOffer(s);
  startGist.textContent = offer.words;
  startTrain.textContent = offer.button;
  startKey = offer.key;
  const key = current();
  const n = samplesOf(key).length;
  if (step === "train") {
    stepEyebrow.textContent = trainEyebrow(s, key);
    stepHeading.textContent = trainHeading(key);
    // One line, before the first writing; after that the boxes show how far it is.
    stepLede.textContent = n === 0 ? "Your normal writing, not your best, sitting on the dark line." : "";
    drawTrain();
  } else if (step === "variations") {
    stepEyebrow.textContent = "Letter " + charFor(key);
    stepHeading.textContent = "Your hand, drawn back";
    stepLede.textContent = variationsNote(s, key, s.rules.fitAfter).learned ? "Fresh writings of " + charFor(key) + ", each a little different, the way a hand varies." : "";
    drawVariations();
    drawSettings();
  } else if (step === "tune") {
    stepEyebrow.textContent = "";
    stepHeading.textContent = "Say what looks wrong";
    stepLede.textContent = "The agent proposes changes. You see before and after, and keep each one or not.";
  }
  stepEyebrow.hidden = stepEyebrow.textContent === "";
  stepLede.hidden = stepLede.textContent === "";
}

let startKey = "";
startTrain.addEventListener("click", () => {
  if (startKey !== "" && startKey !== current()) handle.dispatch({ type: "goto", key: startKey });
});

function show(moved: boolean): void {
  step = stepOf(location.hash);
  start.hidden = step !== "start";
  steps.hidden = step === "start";
  for (const p of document.querySelectorAll<HTMLElement>("[data-part]")) p.hidden = p.dataset.part !== step;
  for (const a of document.querySelectorAll<HTMLAnchorElement>("[data-step-link]")) {
    if (a.dataset.stepLink === step) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  shell.trail(handTrail(step));
  document.title = handTitle(step);
  shownSet = null;
  trainNote.textContent = "";
  drawWords();
  if (moved) {
    view.scrollTop = 0;
    must<HTMLElement>(step === "start" ? "#start-h" : "#step-h").focus({ preventScroll: true });
  }
}
addEventListener("hashchange", () => show(true));
// Progress saved before the trainer asked for small letters first, with nothing written yet, starts at a.
if (Object.values(handle.state().entries).every((e) => e.samples.length === 0 && e.status !== "accepted") && current() !== nextToTrain(handle.state()) && nextToTrain(handle.state()) !== "") {
  handle.dispatch({ type: "goto", key: nextToTrain(handle.state()) });
}
show(false);

// ---- the start's note: where the hand came from ---------------------------------------------------

const notes: string[] = [];
if (stored.from === "device") notes.push("Your hand is loaded from this device.");
if (stored.status !== null && stored.status !== 200 && stored.status !== 404) notes.push(handFailure(stored.status, stored.body, "load"));
if (stored.status === 404) notes.push("Your hand is kept on this device for now.");
if (stored.status === null) notes.push("Lära on your Mac cannot be reached, so changes are kept on this device until it can.");
if (fresh) notes.push("Your saved progress could not be read, so the trainer starts again from your hand.");
note.textContent = notes.join(" ");
note.hidden = notes.length === 0;
if (stored.status === null || stored.status === 404) shell.sync("offline");
else shell.sync("saved");
if (stored.resend) saver.change(handle.state().hand, handle.save());

initPhoto({
  queue: () => handle.state().queue,
  add(samples) {
    const back = handle.state().queue[handle.state().index];
    let added = 0;
    const refused: string[] = [];
    for (const { key, sample } of samples) {
      handle.dispatch({ type: "goto", key });
      const before = handle.state().entries[key]?.samples.length ?? 0;
      let after = handle.dispatch({ type: "add", sample });
      // The person accepted this writing, so a sample held as a slip is kept.
      if (after.pending) after = handle.dispatch({ type: "keepSlip" });
      if ((after.entries[key]?.samples.length ?? 0) > before) added++;
      else refused.push(key);
    }
    if (back !== undefined) handle.dispatch({ type: "goto", key: back });
    return { added, note: refused.length === 0 ? "" : "Not added (the letter has the most samples it can hold): " + [...new Set(refused)].join(", ") + "." };
  },
  focusWriting: () => holder.querySelector<HTMLElement>('[data-hs-focus="pad"]')?.focus(),
});

initAdvise({
  hand: (): Hand => handle.state().hand,
  apply: (a) => void handle.dispatch({ type: "adjust", adjustments: [a] }),
  undo: () => void handle.dispatch({ type: "undoAdjust" }),
  canUndo: () => handle.state().undo !== undefined,
});
