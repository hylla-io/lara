/**
 * Mounts a player for a list of scenes into an element: stage, play/pause,
 * previous and next, a scrubber, scene chips and captions. Keyboard, while any
 * control has focus: left and right arrows change scene, Home and End jump to the
 * first and last scene; a focused button acts on space and Enter as usual. The
 * picture is an image, not a control, so it takes no focus.
 *
 * Sound: the narrator defaults to a scene's prepared audio, made by a voice model through an API, else silent
 * captions; a scene without audio says plainly "No narration has been made for this scene yet". The browser's own
 * speech is an opt-in (createAutoNarrator({ browserSpeech: true })), never the default. Sound starts only inside the Play button's own click handler (or the keyboard's
 * toggle, also a user's act), synchronously, because iPadOS plays nothing that starts outside a user's act.
 * Right after, still inside the tap, the narrator's unlock() makes sure its audio element and speech have made sound
 * once during a person's act, so later sentences and scenes, which start from the frame loop, may sound too. A
 * scene's sentences play from one joined file with marks, so a scene needs one play() call, not one per sentence.
 * A browser that still refuses makes the status say a tap is needed; the captions keep in step.
 * A Sound button, a speaker icon named "Sound" whose pressed state says on or off, turns it off and on. The status
 * line says at most one short thing, and only when something needs saying: it is empty while all is well.
 */
import { createAutoNarrator, type Narrator } from "./narrator.ts";
import { createPlayer, type Player, type PlayerView } from "./player.ts";
import { DEFAULT_STAGE, readOf, render, sentencesOf, spokenOf, usableAudio, type Scene, type Stage } from "./scene.ts";
import { createSvgDomRenderer, SVG_NS } from "./svg-dom.ts";
import { playerStyles } from "./styles.ts";
import { DEFAULT_THEMES, type Theme, type ThemePair } from "./theme.ts";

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
      return "first";
    case "End":
      return "last";
    default:
      return null;
  }
}

export interface FrameScheduler {
  request(callback: (timeMs: number) => void): number;
  cancel(id: number): void;
}

export type ColorSchemeChoice = "system" | "light" | "dark";

export interface MountOptions {
  readonly scenes: readonly Scene[];
  /** Defaults to createAutoNarrator(): prepared audio, else silent captions with a note that none was made. */
  readonly narrator?: Narrator;
  /** One theme, or a light and a dark one to follow the colour scheme. Defaults to paper and stage. */
  readonly theme?: Theme | ThemePair;
  /** "system" (the default) follows prefers-color-scheme and its changes; ignored for a single theme. */
  readonly colorScheme?: ColorSchemeChoice;
  /** @deprecated One fixed theme, by its old name; theme wins when both are given. */
  readonly palette?: Theme;
  /** Start with sound off. */
  readonly muted?: boolean;
  readonly stage?: Stage;
  /** "system" follows prefers-reduced-motion and its changes; a boolean fixes it. */
  readonly reducedMotion?: boolean | "system";
  /** Accessible name of the whole player. */
  readonly label?: string;
  /** Defaults to requestAnimationFrame. */
  readonly scheduler?: FrameScheduler;
  /** Defaults to globalThis.matchMedia; used for reducedMotion and colorScheme "system". */
  readonly matchMedia?: (query: string) => MediaQueryList;
  /**
   * Draws one caption sentence, as a page that sets mathematics between dollar signs does. By default a caption is
   * the sentence's spoken words as text. Whatever it returns, a screen reader is told the sentence's exact words.
   */
  readonly caption?: (sentence: string) => readonly Node[];
  /** False when the page itself says that a scene has no narration yet, so the player does not say it twice. */
  readonly noteUnmade?: boolean;
  /** A scene chip's words, as text or nodes (a formula drawn small); by default "2. " and the scene's title. The full title stays the chip's tooltip. */
  readonly chipLabel?: (scene: Scene, index: number) => string | readonly Node[];
  /** True for a scene whose own picture already shows its words (a card of the step's idea): its captions are hidden, so nothing is said twice. */
  readonly captionHidden?: (scene: Scene, index: number) => boolean;
  /** One element of the page's own, placed right under the controls (such as a line about the voice). */
  readonly slot?: HTMLElement;
  /** What a paused scene's finished picture captions; see PlayerOptions.posterSentence. */
  readonly posterSentence?: "first" | "last";
}

/**
 * The chip row's new scrollLeft so the chip shown is inside the row (centred when it was not), or null when it already
 * is. Only the row scrolls: nothing around it moves. Positions are the row's and the chip's client boxes.
 */
export function chipScrollLeft(row: { readonly left: number; readonly width: number; readonly scrollLeft: number }, chip: { readonly left: number; readonly width: number }): number | null {
  const right = chip.left + chip.width;
  if (chip.left >= row.left && right <= row.left + row.width) return null;
  return Math.max(0, row.scrollLeft + chip.left - row.left - (row.width - chip.width) / 2);
}

export interface MountedPlayer {
  readonly player: Player;
  /** Stops the frame loop and speech and removes everything mounted. */
  destroy(): void;
}

const SPEAKER = "M4 9.5h3.5L12 5.5v13l-4.5-4H4z";
const WAVES = "M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11";
const CROSS = "M16 9.5l5 5M21 9.5l-5 5";

/** The plain note a scene without prepared narration shows in the player's status line. */
export const NO_NARRATION_NOTE = "No narration has been made for this scene yet.";

let mountCount = 0;

const isPair = (t: Theme | ThemePair): t is ThemePair => "light" in t && "dark" in t;

/** A frame timestamp in whole microseconds, so a step is the same however the frames fell. */
const micros = (ms: number): number => Math.round(ms * 1000);

export function mountPlayer(host: HTMLElement, options: MountOptions): MountedPlayer {
  const doc = host.ownerDocument;
  const chosen = options.theme ?? options.palette ?? DEFAULT_THEMES;
  const pair: ThemePair = isPair(chosen) ? chosen : { light: chosen, dark: chosen };
  const media = options.matchMedia ?? globalThis.matchMedia;
  const stage = options.stage ?? options.scenes[0]?.stage ?? DEFAULT_STAGE;
  const scheduler: FrameScheduler = options.scheduler ?? {
    request: (cb) => globalThis.requestAnimationFrame(cb),
    cancel: (id) => globalThis.cancelAnimationFrame(id),
  };
  mountCount += 1;
  const uid = "paj-" + mountCount;

  const motionQuery =
    options.reducedMotion === undefined || options.reducedMotion === "system"
      ? media?.("(prefers-reduced-motion: reduce)")
      : undefined;
  const reducedAtStart = typeof options.reducedMotion === "boolean" ? options.reducedMotion : (motionQuery?.matches ?? false);
  const scheme = options.colorScheme ?? "system";
  const schemeQuery = scheme === "system" && pair.light !== pair.dark ? media?.("(prefers-color-scheme: dark)") : undefined;
  let dark = scheme === "dark" || (scheme === "system" && (schemeQuery?.matches ?? false));
  let theme = dark ? pair.dark : pair.light;
  const narrator = options.narrator ?? createAutoNarrator();

  const player = createPlayer({
    scenes: options.scenes,
    narrator,
    reducedMotion: reducedAtStart,
    muted: options.muted ?? false,
    ...(options.posterSentence === undefined ? {} : { posterSentence: options.posterSentence }),
  });

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const root = el("section", { class: "paj-player", "aria-label": options.label ?? "Animation player", "data-theme": theme.name });
  const style = el("style", {}, playerStyles(theme));
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "paj-stage");
  svg.setAttribute("viewBox", "0 0 " + stage.width + " " + stage.height);
  svg.setAttribute("role", "img");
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
  // A toggle: its name stays "Sound" and aria-pressed says whether it is on; the icon shows it, a speaker with waves
  // or with a cross.
  const soundB = el("button", { type: "button", class: "paj-sound", "aria-label": "Sound", "aria-pressed": "true", "data-state": "on" });
  const soundIcon = doc.createElementNS(SVG_NS, "svg");
  soundIcon.setAttribute("viewBox", "0 0 24 24");
  soundIcon.setAttribute("aria-hidden", "true");
  soundIcon.setAttribute("class", "paj-icon");
  const speakerPath = doc.createElementNS(SVG_NS, "path");
  speakerPath.setAttribute("d", SPEAKER);
  const statePath = doc.createElementNS(SVG_NS, "path");
  statePath.setAttribute("d", WAVES);
  soundIcon.append(speakerPath, statePath);
  soundB.appendChild(soundIcon);
  controls.append(prevB, playB, nextB, scrub, soundB);
  // Says plainly when there is no sound, and why; polite, as it changes only on a person's act or a failure.
  const status = el("p", { class: "paj-status", role: "status" });
  status.hidden = true;

  const nav = el("nav", { class: "paj-chips", "aria-label": "Scenes" });
  const list = el("ol");
  const chips = options.scenes.map((s, i) => {
    const li = el("li");
    const label = options.chipLabel ? options.chipLabel(s, i) : i + 1 + ". " + s.title;
    const b = el("button", { type: "button", "data-scene": String(i) }, typeof label === "string" ? label : undefined);
    if (typeof label !== "string") for (const n of label) b.appendChild(n);
    if (options.chipLabel) b.setAttribute("title", s.title);
    li.appendChild(b);
    list.appendChild(li);
    return b;
  });
  nav.appendChild(list);

  // The visible captions are not live: they hold the whole narration and are redrawn in place.
  const captions = el("div", { class: "paj-captions" });
  const capTitle = el("h3");
  const capText = el("p");
  captions.append(capTitle, capText);
  // A hidden live region gets only the sentence now playing, so a screen reader hears each
  // sentence once. It stays quiet when a voice already reads the narration aloud.
  const announcer = el("p", { class: "paj-sr", "aria-live": narrator.gates && !(options.muted ?? false) ? "off" : "polite" });

  root.append(style, svg, controls, status, ...(options.slot ? [options.slot] : []), nav, captions, announcer);
  host.appendChild(root);

  const shapes = createSvgDomRenderer({ container: layer, document: doc });
  let drawnKey = "";
  let captionKey = "";
  let captionScene = -1;
  let announced = false;
  let spans: HTMLSpanElement[] = [];
  let chipIndex = -1;
  let playingShown: boolean | null = null;
  let valueText = "";
  let soundKey = "";

  // Every write below is skipped when its value has not changed, so a frame touches only what moved.
  const sync = (v: PlayerView): void => {
    const frameKey = theme.name + ":" + v.sceneIndex + ":" + v.frame + ":" + v.reducedMotion;
    if (frameKey !== drawnKey) {
      drawnKey = frameKey;
      shapes.update(render(v.scene, v.frame, { theme, stage, reducedMotion: v.reducedMotion }));
    }
    const pos = String(Math.round(v.progress * 1000));
    if (scrub.value !== pos) scrub.value = pos;
    const vt = Math.round(v.progress * 100) + " percent of scene " + (v.sceneIndex + 1);
    if (vt !== valueText) {
      valueText = vt;
      scrub.setAttribute("aria-valuetext", vt);
    }
    const voiceOn = narrator.gates && !v.muted;
    const blocked = voiceOn && v.soundBlocked;
    // A scene with words but no prepared audio, and a narrator that reads only prepared audio: nothing to hear.
    const unmade = narrator.speaksText === false && sentencesOf(v.scene.narration).length > 0 && usableAudio(v.scene.narration) === null;
    const sk = voiceOn + ":" + v.muted + ":" + v.voiceError + ":" + blocked + ":" + unmade;
    if (sk !== soundKey) {
      soundKey = sk;
      const off = v.muted || blocked;
      soundB.setAttribute("aria-pressed", off ? "false" : "true");
      soundB.setAttribute("data-state", off ? "off" : "on");
      statePath.setAttribute("d", off ? CROSS : WAVES);
      // One short line, only when something needs saying; the Sound icon already shows on and off.
      const say = v.muted
        ? ""
        : unmade
          ? (options.noteUnmade === false ? "" : NO_NARRATION_NOTE)
          : !narrator.gates
          ? "This device has no voice; the captions follow the picture."
          : blocked
            ? "Tap to turn sound on."
            : v.voiceError
              ? "The voice did not play; the captions follow the picture."
              : "";
      status.textContent = say;
      status.hidden = say === "";
      const heard = voiceOn && !v.voiceError && !blocked && !unmade;
      status.setAttribute("data-sound", heard ? "on" : "off");
      status.setAttribute("data-narration", unmade ? "none" : "made");
      announcer.setAttribute("aria-live", heard ? "off" : "polite");
    }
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
      // The chip shown is moved into sight within its row only (scrollIntoView would scroll the page and the stage).
      const chip = chips[v.sceneIndex];
      if (chip !== undefined && list.scrollWidth > list.clientWidth) {
        const r = list.getBoundingClientRect();
        const c = chip.getBoundingClientRect();
        const left = chipScrollLeft({ left: r.left, width: r.width, scrollLeft: list.scrollLeft }, { left: c.left, width: c.width });
        if (left !== null) list.scrollLeft = left;
      }
      svgDesc.textContent = v.scene.description ?? "";
    }
    const ck = v.sceneIndex + ":" + v.sentenceIndex;
    if (ck !== captionKey) {
      captionKey = ck;
      if (captionScene !== v.sceneIndex) {
        captionScene = v.sceneIndex;
        // The screen reader's live line still says each sentence; only the visible repeat goes.
        captions.hidden = options.captionHidden?.(v.scene, v.sceneIndex) ?? false;
        capTitle.textContent = v.sceneIndex + 1 + ". " + v.scene.title;
        capText.replaceChildren();
        const spoken = spokenOf(v.scene.narration);
        spans = sentencesOf(v.scene.narration).map((sentence, i) => {
          const span = el("span");
          if (options.caption) {
            for (const node of options.caption(sentence)) span.appendChild(node);
            span.appendChild(doc.createTextNode(" "));
          } else span.textContent = (spoken[i] ?? sentence) + " ";
          capText.appendChild(span);
          return span;
        });
      }
      spans.forEach((span, i) => {
        if (i === v.sentenceIndex) {
          span.setAttribute("class", "paj-on");
          span.setAttribute("aria-current", "true");
        } else {
          span.removeAttribute("class");
          span.removeAttribute("aria-current");
        }
      });
      // A screen reader gets the exact words, mathematics included.
      const current = readOf(v.scene.narration)[v.sentenceIndex];
      // The first draw is the poster; announcing it on page load would only be noise.
      if (announced) announcer.textContent = current ?? "";
      announced = true;
      svgTitle.textContent = v.scene.title + (current === undefined ? "" : ": " + current);
    }
  };

  // The one place a frame is asked for or given up, so at most one is ever pending: tick emits,
  // and the listener and the loop both come here.
  let frameId: number | null = null;
  let last: number | null = null;
  const schedule = (playing: boolean): void => {
    if (playing) {
      if (frameId === null) frameId = scheduler.request(loop);
      return;
    }
    if (frameId !== null) scheduler.cancel(frameId);
    frameId = null;
    // A paused stretch is not played time: the next frame only starts the clock.
    last = null;
  };
  function loop(t: number): void {
    frameId = null;
    // Time comes from the frame's own timestamp, never from a count of frames.
    const before = last;
    last = micros(t);
    if (before !== null) player.tick((last - before) / 1e6);
    schedule(player.view().playing);
  }
  const unsubscribe = player.subscribe((v) => {
    sync(v);
    schedule(v.playing);
  });

  /** A person's tap: the player acts first, so a voice it asks for starts inside the tap, then the narrator unlocks. */
  const tapped = (act: () => void): void => {
    act();
    narrator.unlock?.();
  };

  const run = (a: KeyAction): void => {
    const v = player.view();
    if (a === "toggle") tapped(() => player.toggle());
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

  // Sound starts here, inside the click, with no await before it: player.play() asks the narrator to
  // speak or play at once, which iPadOS allows only during a person's act.
  on(playB, "click", () => tapped(() => player.toggle()));
  on(soundB, "click", () =>
    tapped(() => {
      const v = player.view();
      if (v.soundBlocked && !v.muted) player.retrySound();
      else player.setMuted(!v.muted);
    }),
  );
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
  if (schemeQuery !== undefined) {
    on<MediaQueryListEvent>(schemeQuery, "change", (e) => {
      dark = e.matches;
      theme = dark ? pair.dark : pair.light;
      style.textContent = playerStyles(theme);
      root.setAttribute("data-theme", theme.name);
      sync(player.view());
    });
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
