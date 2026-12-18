/**
 * Mounts a player for a list of scenes into an element: stage, play/pause,
 * previous and next, a scrubber, scene chips and captions. Keyboard: space
 * plays or pauses, left and right arrows change scene, Home and End jump.
 */
import { silentNarrator, type Narrator } from "./narrator.ts";
import { manim, type Palette } from "./palette.ts";
import { createPlayer, type Player, type PlayerView } from "./player.ts";
import { DEFAULT_STAGE, render, type Scene, type Stage } from "./scene.ts";
import { createSvgDomRenderer, SVG_NS } from "./svg-dom.ts";
import { playerStyles } from "./styles.ts";

/** What a key does, given what has focus. Data, so it is tested without a browser. */
export type KeyAction = "toggle" | "next" | "prev" | "first" | "last";
export type FocusKind = "range" | "button" | "other";

export function keyAction(key: string, focus: FocusKind): KeyAction | null {
  // The scrubber keeps its own arrow, Home and End keys.
  if (focus === "range") return null;
  switch (key) {
    case " ":
    case "Spacebar":
      // A focused button already acts on space.
      return focus === "button" ? null : "toggle";
    case "ArrowRight":
      return "next";
    case "ArrowLeft":
      return "prev";
    case "Home":
      return focus === "button" ? null : "first";
    case "End":
      return focus === "button" ? null : "last";
    default:
      return null;
  }
}

export interface FrameScheduler {
  request(callback: (timeMs: number) => void): number;
  cancel(id: number): void;
}

export interface MountOptions {
  readonly scenes: readonly Scene[];
  readonly narrator?: Narrator;
  readonly palette?: Palette;
  readonly stage?: Stage;
  /** "system" follows prefers-reduced-motion and its changes; a boolean fixes it. */
  readonly reducedMotion?: boolean | "system";
  /** Accessible name of the whole player. */
  readonly label?: string;
  /** Defaults to requestAnimationFrame. */
  readonly scheduler?: FrameScheduler;
  /** Defaults to globalThis.matchMedia; used only for reducedMotion "system". */
  readonly matchMedia?: (query: string) => MediaQueryList;
}

export interface MountedPlayer {
  readonly player: Player;
  /** Stops the frame loop and speech and removes everything mounted. */
  destroy(): void;
}

let mountCount = 0;

export function mountPlayer(host: HTMLElement, options: MountOptions): MountedPlayer {
  const doc = host.ownerDocument;
  const palette = options.palette ?? manim;
  const stage = options.stage ?? DEFAULT_STAGE;
  const scheduler: FrameScheduler = options.scheduler ?? {
    request: (cb) => globalThis.requestAnimationFrame(cb),
    cancel: (id) => globalThis.cancelAnimationFrame(id),
  };
  mountCount += 1;
  const uid = "paj-" + mountCount;

  const motionQuery =
    options.reducedMotion === undefined || options.reducedMotion === "system"
      ? (options.matchMedia ?? globalThis.matchMedia)?.("(prefers-reduced-motion: reduce)")
      : undefined;
  const reducedAtStart = typeof options.reducedMotion === "boolean" ? options.reducedMotion : (motionQuery?.matches ?? false);
  const narrator = options.narrator ?? silentNarrator;

  const player = createPlayer({ scenes: options.scenes, narrator, reducedMotion: reducedAtStart });

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const root = el("section", { class: "paj-player", "aria-label": options.label ?? "Animation player" });
  const style = el("style", {}, playerStyles(palette));
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "paj-stage");
  svg.setAttribute("viewBox", "0 0 " + stage.width + " " + stage.height);
  svg.setAttribute("role", "img");
  svg.setAttribute("tabindex", "0");
  svg.setAttribute("aria-labelledby", uid + "-title");
  svg.setAttribute("aria-describedby", uid + "-desc");
  const svgTitle = doc.createElementNS(SVG_NS, "title");
  svgTitle.setAttribute("id", uid + "-title");
  const svgDesc = doc.createElementNS(SVG_NS, "desc");
  svgDesc.setAttribute("id", uid + "-desc");
  const layer = doc.createElementNS(SVG_NS, "g");
  svg.appendChild(svgTitle);
  svg.appendChild(svgDesc);
  svg.appendChild(layer);

  const controls = el("div", { class: "paj-controls", role: "group", "aria-label": "Playback" });
  const prevB = el("button", { type: "button", "aria-label": "Previous scene" }, "◀◀");
  const playB = el("button", { type: "button", class: "paj-play", "aria-label": "Play" }, "▶");
  const nextB = el("button", { type: "button", "aria-label": "Next scene" }, "▶▶");
  const scrub = el("input", { type: "range", min: "0", max: "1000", step: "1", value: "0", "aria-label": "Position in scene" });
  controls.append(prevB, playB, nextB, scrub);

  const nav = el("nav", { class: "paj-chips", "aria-label": "Scenes" });
  const list = el("ol");
  const chips = options.scenes.map((s, i) => {
    const li = el("li");
    const b = el("button", { type: "button", "data-scene": String(i) }, i + 1 + ". " + s.title);
    li.appendChild(b);
    list.appendChild(li);
    return b;
  });
  nav.appendChild(list);

  // Captions repeat a live voice, so they are announced only when there is no voice.
  const captions = el("div", { class: "paj-captions", "aria-live": narrator.gates ? "off" : "polite" });
  const capTitle = el("h3");
  const capText = el("p");
  captions.append(capTitle, capText);

  root.append(style, svg, controls, nav, captions);
  host.appendChild(root);

  const shapes = createSvgDomRenderer({ container: layer, document: doc });
  let drawnKey = "";
  let captionKey = "";
  let chipIndex = -1;
  let playingShown: boolean | null = null;

  const sync = (v: PlayerView): void => {
    const frameKey = v.sceneIndex + ":" + v.frame + ":" + v.reducedMotion;
    if (frameKey !== drawnKey) {
      drawnKey = frameKey;
      shapes.update(render(v.scene, v.frame, { palette, stage, reducedMotion: v.reducedMotion }));
    }
    const pos = String(Math.round(v.progress * 1000));
    if (scrub.value !== pos) scrub.value = pos;
    scrub.setAttribute("aria-valuetext", Math.round(v.progress * 100) + " percent of scene " + (v.sceneIndex + 1));
    if (playingShown !== v.playing) {
      playingShown = v.playing;
      playB.textContent = v.playing ? "❚❚" : "▶";
      playB.setAttribute("aria-label", v.playing ? "Pause" : "Play");
    }
    if (chipIndex !== v.sceneIndex) {
      chipIndex = v.sceneIndex;
      chips.forEach((b, i) => {
        if (i === v.sceneIndex) b.setAttribute("aria-current", "step");
        else b.removeAttribute("aria-current");
      });
      svgDesc.textContent = v.scene.description ?? "";
    }
    const ck = v.sceneIndex + ":" + v.sentenceIndex;
    if (ck !== captionKey) {
      captionKey = ck;
      capTitle.textContent = v.sceneIndex + 1 + ". " + v.scene.title;
      capText.replaceChildren();
      (v.scene.narration ?? []).forEach((sentence, i) => {
        const span = el("span", i === v.sentenceIndex ? { class: "paj-on", "aria-current": "true" } : {}, sentence + " ");
        capText.appendChild(span);
      });
      const current = v.scene.narration?.[v.sentenceIndex];
      svgTitle.textContent = v.scene.title + (current === undefined ? "" : ": " + current);
    }
  };

  let frameId: number | null = null;
  let last: number | null = null;
  const loop = (t: number): void => {
    frameId = null;
    if (last !== null) player.tick((t - last) / 1000);
    last = t;
    if (player.view().playing) frameId = scheduler.request(loop);
    else last = null;
  };
  const unsubscribe = player.subscribe((v) => {
    sync(v);
    if (v.playing && frameId === null) frameId = scheduler.request(loop);
  });

  const run = (a: KeyAction): void => {
    const v = player.view();
    if (a === "toggle") player.toggle();
    else if (a === "next") player.next();
    else if (a === "prev") player.prev();
    else if (a === "first") player.goTo(0);
    else player.goTo(v.sceneCount - 1);
  };

  const listeners: Array<() => void> = [];
  const on = <E extends Event>(target: EventTarget, type: string, handler: (e: E) => void): void => {
    const h = handler as EventListener;
    target.addEventListener(type, h);
    listeners.push(() => target.removeEventListener(type, h));
  };

  on(playB, "click", () => player.toggle());
  on(prevB, "click", () => player.prev());
  on(nextB, "click", () => player.next());
  on(scrub, "input", () => player.seek(Number(scrub.value) / 1000, { restartNarration: false }));
  on(scrub, "change", () => player.seek(Number(scrub.value) / 1000));
  on<Event>(list, "click", (e) => {
    const target = e.target as Element | null;
    const b = target?.closest?.("[data-scene]");
    const i = Number(b?.getAttribute("data-scene"));
    if (b !== null && b !== undefined && Number.isInteger(i)) player.goTo(i);
  });
  on<KeyboardEvent>(root, "keydown", (e) => {
    const target = e.target as Element | null;
    const tag = target?.tagName.toLowerCase() ?? "";
    const focus: FocusKind = tag === "input" ? "range" : tag === "button" ? "button" : "other";
    const a = keyAction(e.key, focus);
    if (a === null) return;
    e.preventDefault();
    run(a);
  });
  if (motionQuery !== undefined) {
    on<MediaQueryListEvent>(motionQuery, "change", (e) => player.setReducedMotion(e.matches));
  }

  sync(player.view());

  return {
    player,
    destroy() {
      if (frameId !== null) scheduler.cancel(frameId);
      frameId = null;
      unsubscribe();
      for (const off of listeners) off();
      player.dispose();
      shapes.clear();
      if (root.parentNode === host) host.removeChild(root);
    },
  };
}
