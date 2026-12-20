/**
 * The walk, full screen: one prompt at a time, the writing surface edge to edge with its guide
 * lines, a small prompt at the top, and only three small controls on the side away from the writing
 * hand (Next, Again, and ✕ to stop and see the hand), plus a small handle to turn the surface and
 * "Upright" once it is turned. The Pencil writes anywhere on the surface; a palm or a stray finger
 * that lands while the Pencil is down, or just after it lifts, never presses a control and never
 * draws (canvas-palm.ts). Two fingers twist the surface; strokes are kept upright on it.
 *
 * Fingers follow the notebook's rules (touch-rules.ts): a finger draws only when "Draw with a
 * finger" is on (the same device choice, ≡ → More on the notebook), on every device; a finger's
 * stroke that is cancelled is dropped; and a press that begins on what is not the writing surface
 * (the prompt's words over it, or a host control over the page) never draws. The choice is read
 * when the walk opens, never changed under a stroke being written.
 */
import type { TrainerState } from "handstil/trainer";
import { attachPen, type PenAttachment } from "linje/pen";
import type { Stroke } from "linje";
import { PalmGuard } from "./canvas-palm.ts";
import { FINGER_KEY, fingerDraws, parseFinger } from "./canvas-prefs.ts";
import { deviceKeep } from "./device-keep.ts";
import { watchHostOverlays } from "./host-overlays.ts";
import { fingerStyle, insideAny, type KeepOutRect } from "./touch-rules.ts";
import { announce, el } from "./dom.ts";
import { inkD, inkPath, svgEl } from "./hand-ink.ts";
import { progressWords } from "./hand-steps.ts";
import { controlsSide, walkGuides, walkXHeight, type WalkGuides } from "./hand-walk-layout.ts";
import { nextPrompt, PART_WORDS, progressOf, type Prompt, skipPrompt, type WalkRecord, writePrompt } from "./hand-walk.ts";
import { strokeStyle } from "./pen-profile.ts";
import { angleWords, attachTwist, handleAngle, keyTurn, normalAngle, sheetTransform, snapUpright, strokeToSurface, type Turn, turnFor } from "./surface-rotate.ts";

export interface WalkHost {
  state(): TrainerState;
  walk(): WalkRecord;
  plan(): readonly Prompt[];
  /** Keeps a new state and record (and saves them). */
  commit(state: TrainerState, walk: WalkRecord): void;
  /** Leaves the walk for the hand built so far. */
  leave(): void;
}

export interface WalkView {
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

const INK = "#1b1a18";

/** Whether a finger draws on this device, as last read (the notebook's switch). */
const fingerOn = (): boolean => fingerDraws(parseFinger(deviceKeep.get(FINGER_KEY)));

export function mountWalk(root: HTMLElement, host: WalkHost): WalkView {
  root.classList.add("walk");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "walk-say");
  root.setAttribute("aria-describedby", "walk-text");
  root.hidden = true;

  const bar = el("span");
  const progress = el("div", { class: "walk-progress", attrs: { "aria-hidden": "true" } }, [bar]);
  const guidesSvg = svgEl("svg", { class: "walk-guides", "aria-hidden": "true" });
  const inkSvg = svgEl("svg", { class: "walk-ink", "aria-hidden": "true" });
  const sheet = el("div", { class: "walk-sheet" });
  sheet.append(guidesSvg, inkSvg);
  const stage = el("div", { class: "walk-stage", attrs: { "aria-hidden": "true" } }, [sheet]);
  const say = el("p", { class: "walk-say", attrs: { id: "walk-say" } });
  const text = el("p", { class: "walk-text", attrs: { id: "walk-text", tabindex: "-1" } });
  const why = el("p", { class: "walk-why" });
  const top = el("header", { class: "walk-top" }, [say, text, why]);
  const close = el("button", { class: "walk-close", text: "✕", attrs: { type: "button", "aria-label": "Stop here and see my hand" } });
  const next = el("button", { class: "btn primary walk-next", text: "Next", attrs: { type: "button" } });
  const again = el("button", { class: "btn walk-again", text: "Again", attrs: { type: "button" } });
  const controls = el("div", { class: "walk-controls" }, [close, next, again]);
  const handle = el("button", { class: "walk-handle", attrs: { type: "button", role: "slider", "aria-label": "Turn the page", "aria-valuemin": "-180", "aria-valuemax": "180" } });
  handle.append(svgIcon());
  const upright = el("button", { class: "btn quiet walk-upright", text: "Upright", attrs: { type: "button" } });
  const turnBox = el("div", { class: "walk-turn" }, [handle, upright]);
  root.replaceChildren(progress, stage, top, controls, turnBox);

  let open = false;
  let prompt: Prompt | null = null;
  let strokes: Stroke[] = [];
  let paths: SVGPathElement[] = [];
  let livePath: SVGPathElement | null = null;
  let live: Stroke | null = null;
  let frame = 0;
  let guides: WalkGuides = walkGuides(1000, 60);
  let turn: Turn = turnFor(1000, 800, 0);
  let pen: PenAttachment | null = null;
  let untwist: (() => void) | null = null;
  const guard = new PalmGuard();
  /** The finger rule the attached pen was given. */
  let fingersDraw = false;
  /** The kind of the last pointer down on the walk: the stroke starting now is a finger's when "touch". */
  let downType = "";
  let overlays: ReturnType<typeof watchHostOverlays> | null = null;

  // ---- the turned sheet ------------------------------------------------------------------------

  function placeSheet(): void {
    const s = sheetTransform(turn);
    Object.assign(sheet.style, s);
    const deg = Math.round((turn.angle * 180) / Math.PI);
    handle.setAttribute("aria-valuenow", String(deg));
    handle.setAttribute("aria-valuetext", angleWords(turn.angle));
    upright.hidden = deg === 0;
  }

  function setTurn(angle: number, keep = false): void {
    const r = stage.getBoundingClientRect();
    turn = turnFor(r.width || innerWidth, r.height || innerHeight, angle);
    placeSheet();
    if (keep) host.commit(host.state(), { ...host.walk(), turn: turn.angle });
  }

  function drawGuides(): void {
    const S = turn.size;
    guidesSvg.setAttribute("viewBox", "0 0 " + S + " " + S);
    inkSvg.setAttribute("viewBox", "0 0 " + S + " " + S);
    const line = (y: number, cls: string): SVGLineElement => svgEl("line", { x1: "0", x2: String(S), y1: y.toFixed(1), y2: y.toFixed(1), class: cls });
    guidesSvg.replaceChildren(
      svgEl("rect", { x: "0", width: String(S), y: guides.xLine.toFixed(1), height: guides.xHeight.toFixed(1), class: "walk-band" }),
      line(guides.capLine, "walk-cap"),
      line(guides.xLine, "walk-x"),
      line(guides.baseline, "walk-base"),
      line(guides.descender, "walk-desc"),
    );
  }

  // ---- the ink ---------------------------------------------------------------------------------

  const profile = () => host.walk().pen;

  function drawLive(): void {
    frame = 0;
    if (!live) return;
    const upright = strokeToSurface(live, turn);
    livePath ??= inkSvg.appendChild(svgEl("path", { class: "hand-ink" }));
    livePath.setAttribute("d", inkD(upright, profile()).d);
  }

  function redrawInk(): void {
    inkSvg.replaceChildren();
    paths = strokes.map((s) => inkSvg.appendChild(inkPath(s, profile())));
    livePath = null;
    showControls();
  }

  /**
   * Attaches the pen with the finger rule as it is now. Only when no stroke is being written: a
   * new attachment drops a stroke in progress (the first Pencil stroke of a first walk was lost so).
   */
  function attach(): void {
    pen?.detach();
    fingersDraw = fingerOn();
    pen = attachPen(stage, {
      // A finger's stroke the browser or a second finger cancels is dropped; the Pencil's is kept.
      style: () => fingerStyle(strokeStyle(profile(), INK), downType === "touch"),
      palm: { touch: fingersDraw ? "draw" : "ignore" },
      onStart: (s) => {
        live = s;
      },
      onPoint: (s) => {
        live = s;
        if (frame === 0) frame = requestAnimationFrame(drawLive);
      },
      onEnd: (s) => {
        live = null;
        if (frame !== 0) cancelAnimationFrame(frame);
        frame = 0;
        const upright = strokeToSurface(s, turn);
        strokes = [...strokes, upright];
        livePath?.remove();
        livePath = null;
        paths.push(inkSvg.appendChild(inkPath(upright, profile())));
        showControls();
      },
      onCancel: () => {
        live = null;
        livePath?.remove();
        livePath = null;
      },
    });
  }

  // ---- the prompt ------------------------------------------------------------------------------

  function showControls(): void {
    again.hidden = strokes.length === 0;
  }

  function show(): void {
    prompt = nextPrompt(host.plan(), host.walk());
    strokes = [];
    const r = stage.getBoundingClientRect();
    const w = r.width || innerWidth;
    const h = r.height || innerHeight;
    turn = turnFor(w, h, host.walk().turn);
    placeSheet();
    const side = controlsSide(host.walk().setup.handed);
    root.dataset.side = side;
    const p = progressOf(host.plan(), host.walk());
    bar.style.width = (p.fraction * 100).toFixed(1) + "%";
    if (prompt === null) {
      say.textContent = "That is the whole walk";
      text.textContent = "Your hand is ready to see.";
      text.classList.remove("small-caps");
      why.textContent = "";
      next.textContent = "See my hand";
      guides = walkGuides(turn.size, walkXHeight(w, h, "your hand"), host.state().hand.metrics);
    } else {
      say.textContent = PART_WORDS[prompt.part] + " · " + progressWords(p.done, p.total);
      text.textContent = prompt.text;
      text.classList.toggle("small-caps", prompt.small === true);
      text.classList.toggle("math", prompt.role === "math");
      why.textContent = prompt.why ?? "";
      next.textContent = "Next";
      guides = walkGuides(turn.size, walkXHeight(w, h, prompt.text), host.state().hand.metrics);
    }
    why.hidden = why.textContent === "";
    drawGuides();
    redrawInk();
  }

  function onNext(): void {
    if (prompt === null) {
      host.leave();
      return;
    }
    const state = host.state();
    const walk = host.walk();
    if (strokes.length === 0) {
      host.commit(state, skipPrompt(walk, prompt));
      announce("Skipped.");
    } else {
      const r = writePrompt(state, walk, prompt, { strokes, guides: { baseline: guides.baseline, xHeight: guides.xHeight } });
      host.commit(r.state, r.walk);
      if (r.unsure.length > 0) announce(r.unsure.map((u) => u.words).join(" ") + " I will ask for those alone.");
    }
    show();
    text.focus({ preventScroll: true });
  }

  // ---- a palm never presses a control ----------------------------------------------------------

  // The last pointer that went down: a click that follows a palm's touch is the palm's.
  let lastDownWasPalm = false;
  /** The prompt's words over the surface take no press, but a press on them is not writing. */
  const wordsOver = (): KeepOutRect[] =>
    [say, text, why].flatMap((p) => {
      if (p.hidden || p.textContent === "") return [];
      // The words' own box, not the full-width paragraph: a range hugs the text.
      const range = document.createRange();
      range.selectNodeContents(p);
      return [...range.getClientRects()].map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    });
  const keptOut = (e: PointerEvent): boolean => insideAny(e.clientX, e.clientY, overlays?.rects() ?? []) || insideAny(e.clientX, e.clientY, wordsOver());
  const onDownAnywhere = (e: PointerEvent): void => {
    downType = e.pointerType;
    if (stage.contains(e.target as Node) && keptOut(e)) {
      // Begun on what is not the writing surface: never a mark, whatever the pointer or the setting.
      e.preventDefault();
      e.stopPropagation();
      if (e.pointerType === "pen") guard.penSeen(e.timeStamp);
      return;
    }
    if (e.pointerType === "pen") {
      guard.penSeen(e.timeStamp);
      guard.penDown(e.pointerId);
      lastDownWasPalm = false;
      return;
    }
    if (e.pointerType !== "touch") {
      lastDownWasPalm = false;
      return;
    }
    const palm = guard.touchDown(e.pointerId, e.timeStamp);
    lastDownWasPalm = palm;
    if (palm && (controls.contains(e.target as Node) || turnBox.contains(e.target as Node))) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onUpAnywhere = (e: PointerEvent): void => {
    if (e.pointerType === "pen") guard.penUp(e.pointerId, e.timeStamp);
    else if (e.pointerType === "touch") guard.touchUp(e.pointerId);
  };
  // A click made by a palm (a touch that landed while the Pencil was down or just after; a key's
  // click has detail 0) is swallowed before any control sees it.
  const onClickAnywhere = (e: MouseEvent): void => {
    if (e.detail > 0 && lastDownWasPalm) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  root.addEventListener("pointerdown", onDownAnywhere, true);
  root.addEventListener("pointerup", onUpAnywhere, true);
  root.addEventListener("pointercancel", onUpAnywhere, true);
  root.addEventListener("click", onClickAnywhere, true);

  next.addEventListener("click", onNext);
  again.addEventListener("click", () => {
    strokes = [];
    redrawInk();
    announce("Cleared. Write it again.");
    text.focus({ preventScroll: true });
  });
  close.addEventListener("click", () => host.leave());
  upright.addEventListener("click", () => {
    setTurn(0, true);
    announce("The page is upright.");
    handle.focus();
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && e.target !== handle) {
      e.preventDefault();
      host.leave();
    }
  });

  // ---- the turn handle: drag it round the middle, or arrow keys --------------------------------

  let dragging: number | null = null;
  handle.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" && guard.isPalm(e.pointerId)) return;
    dragging = e.pointerId;
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  handle.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const r = stage.getBoundingClientRect();
    setTurn(handleAngle({ x: e.clientX - r.left, y: e.clientY - r.top }, { x: r.width / 2, y: r.height / 2 }));
  });
  const endDrag = (e: PointerEvent): void => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    setTurn(snapUpright(turn.angle), true);
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
  handle.addEventListener("keydown", (e) => {
    const a = keyTurn(e.key, turn.angle, e.shiftKey);
    if (a === null) return;
    e.preventDefault();
    setTurn(a, true);
  });

  const onResize = (): void => {
    if (!open) return;
    const before = turn.size;
    const r = stage.getBoundingClientRect();
    turn = turnFor(r.width, r.height, turn.angle);
    const d = (turn.size - before) / 2;
    if (d !== 0) {
      strokes = strokes.map((s) => ({ ...s, samples: s.samples.map((q) => ({ ...q, x: q.x + d, y: q.y + d })) }));
      guides = { ...guides, baseline: guides.baseline + d, xLine: guides.xLine + d, capLine: guides.capLine + d, descender: guides.descender + d };
    }
    placeSheet();
    drawGuides();
    redrawInk();
  };

  const app = document.getElementById("app");
  return {
    get isOpen() {
      return open;
    },
    open() {
      if (open) return;
      open = true;
      root.hidden = false;
      if (app) app.inert = true;
      document.documentElement.classList.add("walk-open");
      overlays = watchHostOverlays(globalThis as unknown as Parameters<typeof watchHostOverlays>[0]);
      attach();
      // Inside ro the choice is in the host's kv: read, then used if it differs and nothing is being written.
      void deviceKeep.load(FINGER_KEY).then(() => {
        if (open && live === null && fingerOn() !== fingersDraw) attach();
      });
      untwist = attachTwist(stage, {
        guard,
        angle: () => turn.angle,
        turn: (a) => setTurn(normalAngle(a)),
        done: (a) => setTurn(a, true),
      });
      addEventListener("resize", onResize);
      show();
      text.focus({ preventScroll: true });
    },
    close() {
      if (!open) return;
      open = false;
      pen?.detach();
      pen = null;
      overlays?.stop();
      overlays = null;
      untwist?.();
      untwist = null;
      removeEventListener("resize", onResize);
      root.hidden = true;
      if (app) app.inert = false;
      document.documentElement.classList.remove("walk-open");
      strokes = [];
    },
  };
}

function svgIcon(): SVGSVGElement {
  const s = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "i" });
  s.append(svgEl("path", { d: "M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4" }));
  return s;
}
