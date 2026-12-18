/**
 * Browser entry of Explainers: a short list of the scenes, each with a short title and one line;
 * one opens on the dark stage in paj's player (captions, one play button, the scrubber, sound). The
 * address's hash says which (#scene-<n>), so Back and the trail go up to the list in the page.
 * Sound comes from paj's narrator chain (prepared audio, else silent captions with a visible note;
 * never the browser's speech); the player starts it only inside its own Play button's click.
 * Under the player, the scene's voice (explainer-voice-view.ts): its made narration in the chosen voice plays with
 * the picture; without one, one button makes it at the price shown, and "Change voice" opens the chooser. That line
 * is the one status under the player, so the player itself does not also say that no narration was made.
 * Captions draw their mathematics through the shared renderer (math-inline.ts); the voice is made from the spoken
 * words, mathematics said as a teacher says it. On a narrow screen the explainers are laid out for paj's compact
 * frame, a taller stage with larger labels and fewer ticks, and the stage takes the full width.
 */
import { type MountedPlayer, mountPlayer, type Scene, spokenOf } from "@hylla-io/paj";
import { demoScenes, demoScenesFor, type FrameKind } from "@hylla-io/paj/demo";
import { el, getJson, must, postJson } from "./dom.ts";
import { narratedScene } from "./explainer-voice.ts";
import { mountVoiceView } from "./explainer-voice-view.ts";
import { explainerRows, explainerTrail, sceneOfHash } from "./explainer-list.ts";
import { singleFrameScheduler } from "./frames.ts";
import { pageNarrator, stageOptions } from "./paj-choice.ts";
import { inlineMathNodes } from "./math-inline.ts";
import { mountShell } from "./shell.ts";

const shell = mountShell({ place: "explainers" });
const app = must<HTMLElement>("#app");
const view = must<HTMLElement>("#main");
const listView = must<HTMLElement>("#list-view");
const listHeading = must<HTMLElement>("#list-h");
const list = must<HTMLUListElement>("#explainer-list");
const stageView = must<HTMLElement>("#stage-view");
const host = must<HTMLElement>("#player");
const stageHeading = must<HTMLElement>("#stage-h");
const voiceRoot = must<HTMLElement>("#voice");

/** A phone held upright: the explainers are laid out for the compact frame. */
const narrow = globalThis.matchMedia("(max-width: 600px)");
const frameNow = (): FrameKind => (narrow.matches ? "compact" : "wide");
const scenesByFrame = new Map<FrameKind, readonly Scene[]>([["wide", demoScenes]]);
function scenesFor(frame: FrameKind): readonly Scene[] {
  let s = scenesByFrame.get(frame);
  if (s === undefined) {
    s = demoScenesFor(frame);
    scenesByFrame.set(frame, s);
  }
  return s;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const chevron = (): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "i");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", "M9 5l7 7-7 7");
  svg.append(p);
  return svg;
};

list.replaceChildren(
  ...explainerRows(demoScenes).map((r) =>
    el("li", {}, [el("a", { class: "row", attrs: { href: r.href, "data-scene-link": String(r.index) } }, [el("span", { class: "t" }, [el("b", { text: r.title }), ...(r.gist ? [el("span", { text: r.gist })] : [])]), chevron()])]),
  ),
);

const scheduler = singleFrameScheduler({
  request: (cb) => globalThis.requestAnimationFrame(cb),
  cancel: (id) => globalThis.cancelAnimationFrame(id),
});
// One narrator for the page's life: iPadOS lets an audio element a tap once started play again,
// and refuses a fresh one, so opening another scene must not make a new one.
// Its element sits in the page (never shown), so a test can see that the voice plays.
const narrationAudio = (): HTMLAudioElement => document.body.appendChild(el("audio", { attrs: { "data-audio": "narration", preload: "auto" } }));
const narrator = pageNarrator({ makeAudio: narrationAudio });
let mounted: MountedPlayer | null = null;
let muted = false;
/** The scene open on the stage, as the list has it. */
let current: Scene | null = null;

function close(): void {
  if (mounted) muted = mounted.player.view().muted;
  mounted?.destroy();
  mounted = null;
}

function mountScene(scene: Scene, play: boolean): void {
  const focused = host.contains(document.activeElement);
  close();
  // One scene a player: its chips and previous and next would lead nowhere, so the page hides them.
  mounted = mountPlayer(host, {
    scenes: [scene],
    narrator,
    ...stageOptions(),
    reducedMotion: "system",
    label: scene.title,
    scheduler,
    muted,
    caption: (sentence) => inlineMathNodes(sentence, 19),
    // The voice line under the player says when no narration was made; the player does not say it again.
    noteUnmade: false,
  });
  host.dataset["frame"] = scene.stage !== undefined && scene.stage.height > scene.stage.width ? "tall" : "wide";
  mounted.player.subscribe((v) => {
    if (v.playing) voice.pauseSample();
  });
  if (play) mounted.player.play();
  if (focused || play) host.querySelector<HTMLButtonElement>(".paj-play")?.focus({ preventScroll: true });
}

const voice = mountVoiceView({
  root: voiceRoot,
  get: getJson,
  post: postJson,
  unlock: () => narrator.unlock?.(),
  pausePlayer: () => mounted?.player.pause(),
  sampleAudio: document.body.appendChild(el("audio", { attrs: { "data-audio": "sample", preload: "auto" } })),
  useNarration: (narration, play) => {
    if (current === null) return;
    const scene = narration === null ? current : (narratedScene(current, narration) ?? current);
    // A scene the person already started keeps playing as it is, unless the voice was just made for it.
    if (!play && mounted?.player.view().playing) return;
    mountScene(scene, play);
  },
});

function show(moved: boolean): void {
  const index = sceneOfHash(location.hash, demoScenes.length);
  close();
  if (index === null) {
    current = null;
    voice.hide();
    app.classList.remove("stage-app");
    stageView.hidden = true;
    listView.hidden = false;
    shell.trail(explainerTrail(null));
    document.title = "Explainers · Lära";
    if (moved) listHeading.focus({ preventScroll: true });
    return;
  }
  const scene = scenesFor(frameNow())[index]!;
  listView.hidden = true;
  stageView.hidden = false;
  stageView.setAttribute("aria-label", "Explainer: " + scene.title);
  app.classList.add("stage-app");
  current = scene;
  mountScene(scene, false);
  // The voice is made from the words said aloud, mathematics in a teacher's words.
  voice.show(spokenOf(scene.narration));
  shell.trail(explainerTrail(scene.title));
  // The trail names the scene; the heading is for a screen reader's headings list and is not shown twice.
  stageHeading.textContent = scene.title;
  document.querySelector(".bar .crumbs [aria-current]")?.setAttribute("title", scene.title);
  document.title = scene.title + " · Explainers · Lära";
  view.scrollTop = 0;
  if (moved) host.querySelector<HTMLButtonElement>(".paj-play")?.focus({ preventScroll: true });
}

addEventListener("hashchange", () => show(true));
// Turning a phone, or a window narrowed past the line, lays the scene out again for its frame.
narrow.addEventListener("change", () => {
  if (current !== null && !(mounted?.player.view().playing ?? false)) show(false);
});
show(false);
