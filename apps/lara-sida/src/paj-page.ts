/**
 * Browser entry of Explainers. The list: the person's own explainers first (made by the tutor, kept on the Mac), then
 * the demo scenes under a closed "Examples". One kept explainer is one document sent once and shown in a view picked
 * in the shell's View slot: Watch (paj's player on the dark stage, captions, the voice line under it) or Read (the
 * steps as a calm page with their mathematics). The address says what is shown: "#x/<id>" (with "?view=read"), the
 * ones of a concept "#concept=<id>", the making of a new one "#make?concept=<id>&q=…", a demo "#scene-<n>". Making
 * says what it costs first and starts only on the person's press; a kept one is deleted from the panel's tools,
 * after a plain confirm, with every copy of the same content the list showed as its one row, and a note with Undo that
 * brings them all back (explainer-delete.ts).
 * Sound comes from paj's narrator chain (prepared audio, else silent captions with a visible note; never the
 * browser's speech); the player starts it only inside its own Play button's click. Under the player, the voice line
 * (explainer-voice-view.ts) makes the narration at the price shown, in the chosen voice. On a narrow screen scenes
 * are laid out for paj's compact frame, a taller stage with larger labels.
 */
import { type MountedPlayer, mountPlayer, type Scene, spokenOf } from "@hylla-io/paj";
import { TUTOR_BROKEN, TUTOR_OFF } from "lara-delat";
import { demoScenes, demoScenesFor, type FrameKind } from "@hylla-io/paj/demo";
import { explainerScene, explainerSteps } from "@hylla-io/paj/explainer";
import { asConcept, asProblem, courseHref, routePath } from "./course-data.ts";
import { announce, el, getJson, must, postJson } from "./dom.ts";
import { creditBox } from "./credit-view.ts";
import {
  API_EXPLAINERS, API_EXPLAINERS_MAKE, asExplainerList, asKeptExplainer, EXPLAINER_VIEWS, type ExplainerView, type KeptExplainer, keptHash, listLede, MAKE_COST, makeBody, makeFailure, madeWords,
  type MakeAsk, MAKING, NONE_YET, type PajRoute, parsePajHash, type DeviceAskPlace, deviceExplainerId, deviceKeepBody, sendOutcome, waitingWords,
  foldKept,
} from "./explainer-data.ts";
import { BROUGHT_BACK, deletedWords, NOT_DELETED, pendingDeletes } from "./explainer-delete.ts";
import { API_EXPLAINER_NEW, narratedScene, narratedSteps, NEW_NOT_SET_UP, newVoiceLabel, type NewVoice, readNewVoice } from "./explainer-voice.ts";
import { mountVoiceView } from "./explainer-voice-view.ts";
import { explainerRows, explainerTrail, LIST_HASH, stepChip, stepChipLabel } from "./explainer-list.ts";
import { singleFrameScheduler } from "./frames.ts";
import { pageNarrator, stageOptions } from "./paj-choice.ts";
import { emSized, inlineMathNodes, inlineOnly, plainTitle, setInlineText } from "./math-inline.ts";
import { asCost, costWords } from "./tutor-data.ts";
import { humanWho } from "lara-delat";
import { mathSvg } from "./math-view.ts";
import { mountShell } from "./shell.ts";
import { explainerProject, filterExplainers, loadProjects, madeFromTag } from "./explainer-projects.ts";
import { inApplet, needsMacWords, send } from "./transport.ts";
import { appletParts } from "./applet-boot.ts";
import { type DeviceHost, deviceModel, deviceState } from "./device-models.ts";
import { deviceFailure } from "./device-settings.ts";
import { DEVICE_EXPLAINER_PREFIX, DEVICE_EXPLAINERS_KEY, type DevicePlace, explainOnDevice, OFFLINE_EXPLAIN_LINE } from "./device-tutor.ts";
import { validateExplainer } from "@hylla-io/paj/explainer";

const shell = mountShell({ place: "explainers" });
const app = must<HTMLElement>("#app");
const view = must<HTMLElement>("#main");
const listView = must<HTMLElement>("#list-view");
const listHeading = must<HTMLElement>("#list-h");
const listLedeLine = must<HTMLElement>("#list-lede");
const mineNone = must<HTMLElement>("#mine-none");
const mine = must<HTMLUListElement>("#my-explainers");
const examples = must<HTMLDetailsElement>("#examples");
const list = must<HTMLUListElement>("#explainer-list");
const makeView = must<HTMLElement>("#make-view");
const makeHeading = must<HTMLElement>("#make-h");
const makeWhat = must<HTMLElement>("#make-what");
const makeActs = must<HTMLElement>("#make-acts");
const makeGo = must<HTMLButtonElement>("#make-go");
const makeCost = must<HTMLElement>("#make-cost");
const makeNext = must<HTMLElement>("#make-next");
const makeVoice = must<HTMLElement>("#make-voice");
const makePick = must<HTMLElement>("#make-pick");
const makeWait = must<HTMLElement>("#make-wait");
const makeWaitWords = must<HTMLElement>("#make-wait-words");
const makeFail = must<HTMLElement>("#make-fail");
const makeFailWords = must<HTMLElement>("#make-fail-words");
const readView = must<HTMLElement>("#read-view");
const readHeading = must<HTMLElement>("#read-h");
const readGist = must<HTMLElement>("#read-gist");
const readSteps = must<HTMLOListElement>("#read-steps");
const readMore = must<HTMLElement>("#read-more");
const stageView = must<HTMLElement>("#stage-view");
const host = must<HTMLElement>("#player");
const stageHeading = must<HTMLElement>("#stage-h");
const voiceRoot = must<HTMLElement>("#voice");
const confirmBox = must<HTMLElement>("#confirm");
const readCost = must<HTMLElement>("#read-cost");
const stageCost = must<HTMLElement>("#stage-cost");
/** What the explainer just made cost, in words; shown once, under the first view of it, then dropped. */
let madeCost: { readonly id: string; readonly words: string } | null = null;

/** The cost line under a view: only for the explainer just made, and only the first time it is shown. */
function showMadeCost(id: string, where: HTMLElement): void {
  readCost.hidden = true;
  stageCost.hidden = true;
  if (madeCost === null || madeCost.id !== id) return;
  where.textContent = madeCost.words;
  where.hidden = false;
  madeCost = null;
}
const confirmWords = must<HTMLElement>("#confirm-words");
const confirmYes = must<HTMLButtonElement>("#confirm-yes");
const confirmNo = must<HTMLButtonElement>("#confirm-no");

/** A phone held upright: scenes are laid out for the compact frame. */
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
// A row is one line of words: a formula in its title or gist stays in the line (inlineOnly), never a block that breaks it.
const row = (href: string, title: string, gist: string, attrs: Record<string, string> = {}): HTMLLIElement =>
  el("li", {}, [el("a", { class: "row", attrs: { href, ...attrs } }, [el("span", { class: "t" }, [setInlineText(el("b"), inlineOnly(title)), ...(gist ? [setInlineText(el("span"), inlineOnly(gist))] : [])]), chevron()])]);

list.replaceChildren(...explainerRows(demoScenes).map((r) => row(r.href, r.title, r.gist, { "data-scene-link": String(r.index) })));

const scheduler = singleFrameScheduler({
  request: (cb) => globalThis.requestAnimationFrame(cb),
  cancel: (id) => globalThis.cancelAnimationFrame(id),
});
// One narrator for the page's life: iPadOS lets an audio element a tap once started play again,
// and refuses a fresh one, so opening another scene must not make a new one.
const narrationAudio = (): HTMLAudioElement => document.body.appendChild(el("audio", { attrs: { "data-audio": "narration", preload: "auto" } }));
const narrator = pageNarrator({ makeAudio: narrationAudio });
let mounted: MountedPlayer | null = null;
let muted = false;
/** The scene open on the stage: a demo's, or a kept explainer's whole (its voice is made for the whole). */
let current: Scene | null = null;
/** A kept explainer's step scenes as played, its narration's parts in them when one is made; null for a demo. */
let currentSteps: readonly Scene[] | null = null;
/** The same steps with no narration, so a new voice is laid on them afresh. */
let stepsUnvoiced: readonly Scene[] | null = null;

function closePlayer(): void {
  if (mounted) muted = mounted.player.view().muted;
  mounted?.destroy();
  mounted = null;
}

/** A kept explainer's steps as written: each idea, its own short title if it has one, and whether its stage is only a card of its words (no picture). */
let stepIdeas: readonly { readonly idea: string; readonly title?: string; readonly wordsOnStage: boolean }[] | null = null;

/** A step's chip: its number and its short title (explainer-list.ts stepChip), a formula drawn at the chip's own size; a demo's scenes keep their title. */
function chipOf(s: Scene, i: number): string | readonly Node[] {
  const step = stepIdeas?.[i];
  if (step === undefined) return stepChipLabel(plainTitle(s.title), i);
  const chip = stepChip(step, i);
  const out: Node[] = [document.createTextNode(chip.number + " ")];
  for (const p of chip.parts) {
    if (!p.math) out.push(document.createTextNode(p.text));
    else {
      const svg = mathSvg({ latex: p.text, em: 15, inline: true });
      out.push(svg === null ? document.createTextNode(p.text) : el("span", { class: "imath inl" }, [emSized(svg, 15)]));
    }
  }
  return out;
}

/** A row that scrolls sideways fades at the side that has more, so a cut chip reads as "more this way". */
function edgeFade(row: HTMLElement): void {
  row.classList.add("fade-x");
  const mark = (): void => {
    const left = row.scrollLeft > 2;
    const right = row.scrollLeft + row.clientWidth < row.scrollWidth - 2;
    row.toggleAttribute("data-more-left", left);
    row.toggleAttribute("data-more-right", right);
  };
  row.addEventListener("scroll", mark, { passive: true });
  new ResizeObserver(mark).observe(row);
  requestAnimationFrame(mark);
}

function mountScene(scene: Scene, play: boolean): void {
  mountScenes(currentSteps ?? [scene], scene, play);
}

/**
 * The player with scenes: a demo is one scene (its chips and previous and next are hidden, they would lead nowhere);
 * a kept explainer is one scene a step, with a chip for each step and previous and next (arrow keys too), so a learner
 * can go to any step. The whole scene names the player.
 */
function mountScenes(scenes: readonly Scene[], scene: Scene, play: boolean): void {
  const focused = host.contains(document.activeElement);
  const at = mounted?.player.view().sceneIndex ?? 0;
  closePlayer();
  stageView.dataset["steps"] = scenes.length > 1 ? "many" : "one";
  mounted = mountPlayer(host, {
    // The voice's line sits right under Play, so a silent explainer says why where the person presses.
    slot: voice.line,
    // A step chip is its number and a few words of the step's written idea (a formula drawn small); the full title is its tooltip.
    ...(scenes.length > 1 ? { chipLabel: (s: Scene, i: number) => chipOf(s, i) } : {}),
    // A step whose stage is a card of its own words shows no caption under it: the words are not said twice.
    ...(currentSteps !== null && stepIdeas !== null ? { captionHidden: (_s: Scene, i: number) => stepIdeas?.[i]?.wordsOnStage === true } : {}),
    // A step opened paused shows its finished picture with its first sentence: what the step is about.
    posterSentence: "first",
    scenes,
    narrator,
    ...stageOptions(),
    reducedMotion: "system",
    label: plainTitle(scene.title),
    scheduler,
    muted,
    caption: (sentence) => inlineMathNodes(sentence, 19),
    // The voice line under the player says when no narration was made; the player does not say it again.
    noteUnmade: false,
  });
  host.dataset["frame"] = scene.stage !== undefined && scene.stage.height > scene.stage.width ? "tall" : "wide";
  // Play is the round Play of every player (lara.css .play-btn), its focus ring round with it.
  host.querySelector(".paj-play")?.classList.add("play-btn");
  const chipRow = host.querySelector<HTMLElement>(".paj-chips ol");
  if (chipRow !== null) edgeFade(chipRow);
  // The chips are one row that scrolls sideways; paj moves the step shown into sight within that row only.
  mounted.player.subscribe((v) => {
    if (v.playing) voice.pauseSample();
  });
  // A new voice for the same steps keeps the step the person was on.
  if (scenes.length > 1 && at > 0 && at < scenes.length) mounted.player.goTo(at);
  if (play) mounted.player.play();
  if (focused || play) host.querySelector<HTMLButtonElement>(".paj-play")?.focus({ preventScroll: true });
}

const sampleAudio = document.body.appendChild(el("audio", { attrs: { "data-audio": "sample", preload: "auto" } }));
const voice = mountVoiceView({
  root: voiceRoot,
  get: getJson,
  post: postJson,
  unlock: () => narrator.unlock?.(),
  pausePlayer: () => mounted?.player.pause(),
  sampleAudio,
  useNarration: (narration, play) => {
    if (current === null) return;
    // A scene the person already started keeps playing as it is, unless the voice was just made for it.
    if (!play && mounted?.player.view().playing) return;
    if (currentSteps !== null) {
      const base = stepsUnvoiced ?? currentSteps;
      currentSteps = narration === null ? base : (narratedSteps(base, narration) ?? base);
      mountScenes(currentSteps, current, play);
      return;
    }
    const scene = narration === null ? current : (narratedScene(current, narration) ?? current);
    mountScene(scene, play);
  },
});

// ---- the views ------------------------------------------------------------------------------------

/** Each kept explainer read once: switching between Watch and Read draws the same document again. */
const kept = new Map<string, KeptExplainer>();
let shown = 0;

function hideAll(): void {
  closePlayer();
  current = null;
  currentSteps = null;
  stepsUnvoiced = null;
  voice.hide();
  app.classList.remove("stage-app");
  for (const v of [listView, makeView, readView, stageView]) v.hidden = true;
  confirmBox.hidden = true;
  for (const old of document.querySelectorAll(".xr-proj")) old.remove();
  shell.views(null);
  shell.tools([]);
}

function setTitle(title: string | null): void {
  shell.trail(explainerTrail(title));
  document.title = title === null ? "Explainers · Lära" : plainTitle(title) + " · Explainers · Lära";
  if (title !== null) document.querySelector(".bar .crumbs [aria-current]")?.setAttribute("title", plainTitle(title));
}

/** The stage, with a scene: the demo's or a kept explainer's. */
function showStage(scene: Scene, moved: boolean, steps: readonly Scene[] | null = null, voiceFor: { readonly explainer?: string; readonly makeNow?: boolean } = {}): void {
  stageView.hidden = false;
  // A kept explainer's credit is put back after; any other scene has none.
  for (const old of stageView.querySelectorAll(".xr-credit")) old.remove();
  currentSteps = steps;
  stepsUnvoiced = steps;
  stageView.setAttribute("aria-label", "Explainer: " + plainTitle(scene.title));
  app.classList.add("stage-app");
  current = scene;
  mountScene(scene, false);
  // The voice is made from the words said aloud, mathematics in a teacher's words.
  voice.show(spokenOf(scene.narration), voiceFor);
  // The trail names the scene; the heading is for a screen reader's headings list and is not shown twice.
  setInlineText(stageHeading, scene.title);
  setTitle(scene.title);
  view.scrollTop = 0;
  if (moved) host.querySelector<HTMLButtonElement>(".paj-play")?.focus({ preventScroll: true });
}

async function showList(concept: string | null, moved: boolean, mine0: number): Promise<void> {
  // Made on this device while the Mac was off: sent first when it answers, so the list below holds them.
  const waits = inApplet() ? await sendWaiting() : 0;
  const answer = await getJson(API_EXPLAINERS + (concept === null ? "" : "?concept=" + encodeURIComponent(concept)));
  if (mine0 !== shown) return;
  const got = answer.status === 200 ? asExplainerList(answer.body) : null;
  // Copies of the same content (one made twice, alike) are one row, the newest, standing for all of them; never one
  // row across two projects. One waiting out its Undo is left out.
  const projectsNow = concept === null && (got?.explainers.length ?? 0) > 1 ? await loadProjects() : null;
  if (mine0 !== shown) return;
  const gone = deletes.hidden();
  const folded = (await foldKept((got?.explainers ?? []).filter((r) => !gone.has(r.id)), (id) => (projectsNow === null ? "" : explainerProject(projectsNow, id)), readKept)).filter((f) => !gone.has(f.row.id));
  if (mine0 !== shown) return;
  copiesOf.clear();
  for (const f of folded) copiesOf.set(f.row.id, f.copies);
  const rows = folded.map((f) => f.row);
  // The ones still on this device show too, under the Mac's; with the Mac off they are the list.
  const here = concept === null ? (await deviceKept()).filter((d) => !gone.has(d.id) && !folded.some((f) => f.copies.includes(d.id))) : [];
  if (mine0 !== shown) return;
  listView.hidden = false;
  mine.replaceChildren(...rows.map((r) => row(keptHash(r.id), r.title, r.gist, { "data-explainer": r.id })), ...here.map((d) => row(keptHash(d.id), d.doc.title, d.doc.gist, { "data-explainer": d.id })));
  mine.hidden = rows.length + here.length === 0;
  // Projects: the list narrowed to one under View, when its explainers are in two projects or more.
  if (concept === null && rows.length > 0) {
    const projects = projectsNow ?? (await loadProjects());
    if (mine0 !== shown) return;
    filterExplainers(shell, mine, projects);
  }
  const waiting = waitingWords(waits);
  mineNone.textContent = waiting ?? "";
  if (concept === null) {
    listHeading.textContent = "Explainers";
    listLedeLine.textContent = listLede(rows.length + here.length);
    mineNone.hidden = waiting === null;
    examples.hidden = false;
    setTitle(null);
  } else {
    // The concept's name, from its own explainers; with none, from the course.
    let name = rows[0]?.concepts.find((c) => c.id === concept)?.title ?? null;
    if (name === null) {
      const c = await getJson(routePath({ kind: "concept", id: concept }));
      name = (c.status === 200 ? asConcept(c.body)?.concept?.title : null) ?? "this idea";
    }
    listHeading.textContent = "Explainers of " + name;
    listLedeLine.textContent = rows.length === 0 ? NONE_YET : "Made for you by the tutor.";
    mineNone.hidden = true;
    examples.hidden = true;
    shell.trail([{ label: "Explainers", href: LIST_HASH }, { label: name }]);
    document.title = "Explainers of " + name + " · Lära";
  }
  if (answer.status !== 200 && here.length === 0) {
    listLedeLine.textContent = needsMacWords("Your explainers cannot be read just now. Try again in a moment.");
  }
  if (moved) listHeading.focus({ preventScroll: true });
}

function readNode(x: KeptExplainer): void {
  setInlineText(readHeading, x.doc.title);
  setInlineText(readGist, x.doc.gist);
  readSteps.replaceChildren(
    ...x.doc.steps.map((s) => {
      const parts: Node[] = [el("p", {}, inlineMathNodes(s.idea))];
      if (s.math !== undefined) parts.push(el("div", { class: "bmath" }, [mathSvg({ latex: s.math, em: 20 }) ?? el("code", { text: s.math })]));
      return el("li", {}, parts);
    }),
  );
  const more: Node[] = [];
  if (x.concepts.length > 0) {
    more.push(el("p", { class: "xr-about" }, ["About ", ...x.concepts.flatMap((c, i) => [...(i > 0 ? [", "] : []), el("a", { text: c.title, attrs: { href: courseHref({ kind: "concept", id: c.id }) } })])]));
  }
  const fresh = x.doc.newIdeas ?? [];
  if (fresh.length > 0) {
    more.push(
      el("h2", { class: "sect-h", text: "Not in your course yet" }),
      el("ul", { class: "xr-new" }, fresh.map((n) => el("li", {}, [el("b", { text: n.name }), ...(n.why !== undefined ? [el("span", { class: "muted", text: " · " + n.why })] : [])]))),
    );
  }
  more.push(el("p", { class: "small muted xr-made", text: (x.question !== null ? "You asked: " + x.question + " · " : "") + "Made " + madeWords(x.madeAt, Date.now()) + " by " + humanWho(x.model) }));
  // The books it is made from, credited once, quietly, last.
  const credit = creditBox(x.sources ?? [], "explainer");
  if (credit !== null) more.push(credit);
  readMore.replaceChildren(...more);
}

async function showKept(id: string, as: ExplainerView, moved: boolean, mine0: number): Promise<void> {
  let x = kept.get(id);
  if (x === undefined && id.startsWith(DEVICE_EXPLAINER_PREFIX)) {
    x = (await deviceKept()).find((d) => d.id === id);
    if (mine0 !== shown) return;
    if (x !== undefined) kept.set(id, x);
  }
  if (x === undefined) {
    const answer = await getJson(API_EXPLAINERS + "/" + encodeURIComponent(id));
    if (mine0 !== shown) return;
    const got = answer.status === 200 ? asKeptExplainer(answer.body) : null;
    if (got === null) {
      listView.hidden = false;
      listHeading.textContent = "Explainers";
      listLedeLine.textContent = answer.status === 404 ? "That explainer is not kept any more." : needsMacWords("That explainer cannot be read just now. Try again in a moment.");
      mine.hidden = true;
      setTitle(null);
      return;
    }
    x = got;
    kept.set(id, x);
  }
  const doc = x;
  shell.views({
    items: EXPLAINER_VIEWS,
    current: as,
    pick: (v) => {
      keepExplainerView(v as ExplainerView);
      history.replaceState(null, "", keptHash(id, v as ExplainerView));
      void show(false);
    },
  });
  const del = el("button", { class: "btn wide", text: "Delete this explainer", attrs: { type: "button" } });
  del.addEventListener("click", () => {
    shell.close();
    askDelete(doc);
  });
  shell.tools([del], "This explainer");
  // Made from a page: its project, as a quiet tag under the explainer.
  void loadProjects().then((projects) => {
    const tag = madeFromTag(projects, id);
    if (tag === null || mine0 !== shown) return;
    for (const old of document.querySelectorAll(".xr-proj")) old.remove();
    const line = el("p", { class: "xr-proj" }, [tag]);
    if (as === "read") readMore.prepend(line);
    else stageView.insertBefore(line, stageCost);
  });
  if (as === "read") {
    readView.hidden = false;
    readNode(doc);
    showMadeCost(id, readCost);
    setTitle(doc.doc.title);
    view.scrollTop = 0;
    if (moved) readHeading.focus({ preventScroll: true });
    return;
  }
  // One scene a step for the player; the whole is what the voice is made for, so its sentences stay one narration.
  // A device-made explainer has no voice on the Mac to keep; a kept one names itself so its voice stays with it.
  const makeNow = voiceAfterMake === id;
  voiceAfterMake = null;
  stepIdeas = doc.doc.steps.map((s) => ({ idea: s.idea, ...(s.title !== undefined ? { title: s.title } : {}), wordsOnStage: s.scene === undefined }));
  showStage(explainerScene(doc.doc, { frame: frameNow() }), moved, explainerSteps(doc.doc, { frame: frameNow() }), id.startsWith(DEVICE_EXPLAINER_PREFIX) ? {} : { explainer: id, makeNow });
  // Under the player: the books it is made from, one quiet line that opens to their credit.
  const credit = creditBox(doc.sources ?? [], "explainer");
  if (credit !== null) {
    credit.classList.add("xr-credit");
    stageView.insertBefore(credit, stageCost);
  }
  showMadeCost(id, stageCost);
}

function askDelete(x: KeptExplainer): void {
  confirmWords.textContent = "Delete “" + plainTitle(x.doc.title) + "”?";
  confirmBox.hidden = false;
  confirmBox.dataset["id"] = x.id;
  confirmBox.dataset["title"] = plainTitle(x.doc.title);
  confirmNo.focus();
}

confirmNo.addEventListener("click", () => {
  confirmBox.hidden = true;
  (stageView.hidden ? readHeading : host.querySelector<HTMLElement>(".paj-play") ?? stageHeading).focus({ preventScroll: true });
});
confirmBox.addEventListener("keydown", (e) => {
  if (e.key === "Escape") confirmNo.click();
});
confirmYes.addEventListener("click", async () => {
  const id = confirmBox.dataset["id"] ?? "";
  confirmYes.setAttribute("aria-disabled", "true");
  // The row and every copy it stands for (the same content, kept again) go together, and come back together on Undo.
  const ids = copiesOf.get(id) ?? (await copiesNow(id));
  confirmYes.setAttribute("aria-disabled", "false");
  confirmBox.hidden = true;
  const title = confirmBox.dataset["title"] ?? "";
  deletes.start({ ids, title });
  // The list in its place (Back does not lead to the one deleted), then the note, its Undo taking the focus.
  history.replaceState(null, "", LIST_HASH);
  await show(false);
  showToast(deletedWords(title), true);
});

/** The copies of a kept explainer, read afresh: opened from a link, the list was not drawn first. */
async function copiesNow(id: string): Promise<readonly string[]> {
  if (id.startsWith(DEVICE_EXPLAINER_PREFIX)) return [id];
  const answer = await getJson(API_EXPLAINERS);
  const rows = answer.status === 200 ? (asExplainerList(answer.body)?.explainers ?? []) : [];
  const projects = rows.length > 1 ? await loadProjects() : null;
  const folded = await foldKept(rows, (x) => (projects === null ? "" : explainerProject(projects, x)), readKept);
  return folded.find((f) => f.copies.includes(id))?.copies ?? [id];
}

/** A kept explainer, read once (the list reads only the ones that look alike, to know whether they are copies). */
async function readKept(id: string): Promise<KeptExplainer | null> {
  const had = kept.get(id);
  if (had !== undefined) return had;
  const answer = await getJson(API_EXPLAINERS + "/" + encodeURIComponent(id));
  const got = answer.status === 200 ? asKeptExplainer(answer.body) : null;
  if (got !== null) kept.set(id, got);
  return got;
}

/** Each row's copies, as the list last drew them: its own id first. */
const copiesOf = new Map<string, readonly string[]>();

/** Deletes waiting out their Undo (explainer-delete.ts); deleted for good when the note goes, or the page is left. */
const deletes = pendingDeletes({
  clock: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
  remove: async (ids, keepalive) => {
    hideToast();
    const onDevice = ids.filter((id) => id.startsWith(DEVICE_EXPLAINER_PREFIX));
    if (onDevice.length > 0) await keepOnDevice((await deviceKept()).filter((d) => !onDevice.includes(d.id)));
    const answers = await Promise.all(
      ids.filter((id) => !id.startsWith(DEVICE_EXPLAINER_PREFIX)).map((id) =>
        send(API_EXPLAINERS + "/" + encodeURIComponent(id), { method: "DELETE", headers: { "Content-Type": "application/json" }, keepalive }).then((r) => r.status, () => null),
      ),
    );
    for (const id of ids) kept.delete(id);
    return answers.every((s) => s !== null && ((s >= 200 && s < 300) || s === 404));
  },
  failed: () => {
    showToast(needsMacWords(NOT_DELETED), false);
    if (!listView.hidden) void show(false);
  },
});
addEventListener("pagehide", () => void deletes.flush(true));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void deletes.flush(true);
});

// The note at the bottom after a delete: its words and Undo, the way the Library says a delete.
const toast = must<HTMLElement>("#xr-toast");
const toastWords = must<HTMLElement>("#xr-toast-words");
const undoButton = must<HTMLButtonElement>("#xr-undo");
function showToast(words: string, undo: boolean): void {
  toastWords.textContent = words;
  undoButton.hidden = !undo;
  toast.hidden = false;
  if (undo) undoButton.focus({ preventScroll: true });
  else announce(words);
}
function hideToast(): void {
  if (toast.contains(document.activeElement)) listHeading.focus({ preventScroll: true });
  toast.hidden = true;
}
undoButton.addEventListener("click", () => {
  if (deletes.undo() === null) return;
  hideToast();
  announce(BROUGHT_BACK);
  if (!listView.hidden) void show(false);
});

// ---- making one ------------------------------------------------------------------------------------

let making = false;
/** The explainer just made with "With voice" on: its narration is made when it opens. */
let voiceAfterMake: string | null = null;
/** The voice a new explainer is made with, as the making view shows it; null until read, or on this device. */
let newVoice: NewVoice | null = null;

// The making view's chooser: the same one as under the player, opened alone, priced for a typical explainer.
const makeChooser = mountVoiceView({ root: makePick, get: getJson, post: postJson, unlock: () => undefined, pausePlayer: () => undefined, useNarration: () => undefined, sampleAudio });

/** The one quiet line under Make it: a switch "With voice: Heart · about $0.006" and Change voice; or why not. */
function renderNewVoice(): void {
  makeVoice.hidden = newVoice === null;
  if (newVoice === null) return;
  if (!newVoice.setUp) {
    makeVoice.replaceChildren(el("p", { class: "small muted", text: NEW_NOT_SET_UP }));
    return;
  }
  const nv = newVoice;
  const sw = el("button", { class: "mk-switch", attrs: { type: "button", role: "switch", "aria-checked": String(nv.on), "data-action": "voice-switch" } }, [
    el("span", { class: "switch", attrs: { "aria-hidden": "true" } }),
    el("span", { text: newVoiceLabel(nv.voice.name, nv.aboutUsd) }),
  ]);
  sw.addEventListener("click", async () => {
    const want = sw.getAttribute("aria-checked") !== "true";
    sw.setAttribute("aria-checked", String(want));
    // Remembered on the Mac, so the next explainer starts the way this one was left.
    const answer = await postJson(API_EXPLAINER_NEW, JSON.stringify({ on: want }));
    const got = answer.status === 200 ? readNewVoice(answer.body) : null;
    if (got !== null && got.setUp) newVoice = got;
    else sw.setAttribute("aria-checked", String(!want));
  });
  const change = el("button", { class: "btn quiet mk-change", text: "Change voice", attrs: { type: "button", "aria-controls": "make-pick" } });
  change.addEventListener("click", () => {
    if (!makePick.hidden && makePick.querySelector(".ev-pick:not([hidden])") !== null) {
      makeChooser.hide();
      return;
    }
    makePick.hidden = false;
    makeChooser.pick(nv.sentences, () => {
      void loadNewVoice().then(() => makeVoice.querySelector<HTMLElement>(".mk-change")?.focus({ preventScroll: true }));
    });
  });
  makeVoice.replaceChildren(el("p", { class: "mk-line" }, [sw, change]));
}

async function loadNewVoice(): Promise<void> {
  const answer = await postJson(API_EXPLAINER_NEW, "{}");
  newVoice = answer.status === 200 ? readNewVoice(answer.body) : null;
  renderNewVoice();
}
/** The Mac is off and a connection is chosen: a new explainer is made on this device. */
let makeOnDevice = false;
/** The making on this device; aborted when the page is left, which cancels its stream. */
let makingOnDevice: AbortController | null = null;
addEventListener("pagehide", () => makingOnDevice?.abort());

async function awayState(): Promise<Awaited<ReturnType<typeof deviceState>> | null> {
  const applet = appletParts();
  return applet === null ? null : deviceState(applet.host as unknown as DeviceHost);
}

/** One made on this device: where it was asked from, and "stays" once the Mac said it will never take it. */
type DeviceRecord = KeptExplainer & { readonly place: DeviceAskPlace; readonly stays?: true };

const readAskPlace = (v: unknown): DeviceAskPlace => {
  const p = v as { kind?: unknown; id?: unknown } | null;
  return p !== null && typeof p === "object" && (p.kind === "concept" || p.kind === "problem" || p.kind === "unit") && typeof p.id === "string" ? { kind: p.kind, id: p.id } : null;
};

/** Explainers made on this device, kept in the host's kv (a few, newest first) until the Mac has them. */
async function deviceKept(): Promise<DeviceRecord[]> {
  const applet = appletParts();
  const v = applet === null ? null : await applet.host.kv.get(DEVICE_EXPLAINERS_KEY).catch(() => null);
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): DeviceRecord[] => {
    const r = x as (Partial<KeptExplainer> & { place?: unknown; stays?: unknown }) | null;
    if (r === null || typeof r.id !== "string" || typeof r.madeAt !== "number" || typeof r.model !== "string") return [];
    const doc = validateExplainer(r.doc);
    return doc.ok ? [{ id: r.id, madeAt: r.madeAt, model: r.model, question: typeof r.question === "string" ? r.question : null, doc: doc.value, concepts: [], place: readAskPlace(r.place), ...(r.stays === true ? { stays: true as const } : {}) }] : [];
  });
}

/**
 * The Mac answers: each explainer made on this device while it was off is sent to it once (POST /api/explainers, signed
 * by the device through Zephium; the Mac checks it as its own and keeps it once by its id). Resolves how many still wait.
 */
async function sendWaiting(): Promise<number> {
  const all = await deviceKept();
  const next = [...all];
  let changed = false;
  for (const x of all.filter((d) => d.stays !== true)) {
    const answer = await postJson(API_EXPLAINERS, deviceKeepBody(x, x.place));
    const out = sendOutcome(answer.status);
    if (out === "waits") {
      if (answer.status === null) break;
      continue;
    }
    changed = true;
    const i = next.findIndex((d) => d.id === x.id);
    if (out === "kept") next.splice(i, 1);
    else next[i] = { ...x, stays: true };
  }
  if (changed) await keepOnDevice(next);
  return next.filter((d) => d.stays !== true).length;
}

async function keepOnDevice(list: readonly DeviceRecord[]): Promise<void> {
  const applet = appletParts();
  if (applet === null) return;
  // kv keeps 64 KB a value: the newest that fit.
  let keep = list.slice(0, 5);
  while (keep.length > 1 && JSON.stringify(keep).length > 60_000) keep = keep.slice(0, -1);
  await applet.host.kv.set(DEVICE_EXPLAINERS_KEY, keep as never).catch(() => undefined);
}

function askPlace(ask: MakeAsk): DevicePlace {
  if (ask.concept !== undefined) return { kind: "concept", id: ask.concept };
  if (ask.problem !== undefined) return { kind: "problem", id: ask.problem };
  if (ask.unit !== undefined) return { kind: "unit", id: ask.unit };
  return null;
}

/** One explainer made on this device; shown at once and kept on this device. */
async function makeHere(ask: MakeAsk, mine0: number): Promise<string | null> {
  const s = await awayState();
  const applet = appletParts();
  if (s === null || s.kind !== "ready" || applet === null) return "The tutor cannot be reached just now. Try again in a moment.";
  const controller = new AbortController();
  makingOnDevice = controller;
  let written = 0;
  try {
    const model = deviceModel("tutor", { host: applet.host as unknown as DeviceHost, events: globalThis, connection: s.connection, settings: s.settings });
    const out = await explainOnDevice(model, {
      place: askPlace(ask),
      question: ask.question ?? null,
      signal: controller.signal,
      onDelta: (t) => {
        written += t.length;
        makeWaitWords.textContent = MAKING + " (on this device, " + written.toLocaleString("en-US") + " characters so far)";
      },
    });
    if (!out.ok) return NOT_MADE_HERE;
    const x: DeviceRecord = { id: deviceExplainerId(DEVICE_EXPLAINER_PREFIX, Date.now()), madeAt: Date.now(), model: out.model, question: ask.question ?? null, doc: out.doc, concepts: [], place: askPlace(ask) };
    await keepOnDevice([x, ...(await deviceKept())]);
    kept.set(x.id, x);
    announce("The explainer is ready.");
    history.replaceState(null, "", keptHash(x.id));
    if (mine0 === shown) void show(true);
    return null;
  } catch (e) {
    return deviceFailure(e);
  } finally {
    if (makingOnDevice === controller) makingOnDevice = null;
  }
}

const NOT_MADE_HERE = "The explainer did not come out right this time. Try again, or ask in other words.";

async function showMake(ask: MakeAsk, moved: boolean, mine0: number): Promise<void> {
  makeView.hidden = false;
  makeFail.hidden = true;
  makeWait.hidden = true;
  makeActs.hidden = true;
  makeCost.hidden = true;
  makeNext.hidden = true;
  makeVoice.hidden = true;
  makeChooser.hide();
  newVoice = null;
  setTitle("A new explainer");
  const [state, what] = await Promise.all([getJson(API_EXPLAINERS + "?concept=-"), whatWords(ask)]);
  if (mine0 !== shown) return;
  makeWhat.replaceChildren(...inlineMathNodes(what));
  const got = state.status === 200 ? asExplainerList(state.body) : null;
  makeOnDevice = false;
  const away = state.status === null && inApplet() ? await awayState() : null;
  if (mine0 !== shown) return;
  if (away !== null && away.kind === "ready") {
    // The Mac is off and a connection is chosen: made on this device, said plainly first.
    makeOnDevice = true;
    makeCost.textContent = OFFLINE_EXPLAIN_LINE;
    makeCost.hidden = false;
    makeActs.hidden = false;
  } else if (away !== null) {
    makeCost.textContent = needsMacWords("The tutor cannot be reached just now.") + " " + (away.kind === "no-connections" ? "Add a connection in ro's Settings › Applets to make explainers with the Mac off." : "Choose a connection in Lära's Settings, under “When the Mac is off”, to make explainers with the Mac off.");
    makeCost.hidden = false;
  } else if (got === null || !got.on) {
    // Nothing can be made: one plain line, and no button that would do nothing.
    makeCost.textContent = got === null ? needsMacWords("The tutor cannot be reached just now. Try again in a moment.") : (got.reason ?? TUTOR_OFF) + ".";
    makeCost.hidden = false;
    // The one way on: a tutor model to choose, when that is why.
    makeNext.hidden = got === null || !(got.reason === null || got.reason.startsWith(TUTOR_OFF) || got.reason.startsWith(TUTOR_BROKEN));
  } else {
    makeCost.textContent = MAKE_COST;
    makeCost.hidden = false;
    makeActs.hidden = false;
    // The voice is chosen here, before anything is made, with its price.
    await loadNewVoice();
    if (mine0 !== shown) return;
  }
  makeGo.onclick = () => void make(ask, mine0);
  if (moved) makeHeading.focus({ preventScroll: true });
}

async function whatWords(ask: MakeAsk): Promise<string> {
  let place = "";
  if (ask.concept !== undefined) {
    const c = await getJson(routePath({ kind: "concept", id: ask.concept }));
    place = "Of the idea: " + ((c.status === 200 ? asConcept(c.body)?.concept?.title : null) ?? ask.concept) + ".";
  } else if (ask.problem !== undefined) {
    const p = await getJson(routePath({ kind: "problem", id: ask.problem }));
    place = "Of the idea behind: " + ((p.status === 200 ? asProblem(p.body)?.problem?.title : null) ?? "this problem") + ".";
  } else if (ask.unit !== undefined) place = "Of this unit of your course.";
  else if (ask.note !== undefined) place = ask.note.section !== undefined ? "Of this section of your notes." : "Of this page of your notes.";
  return [place, ask.question !== undefined ? "Your question: " + ask.question : ""].filter((s) => s !== "").join(" ");
}

async function make(ask: MakeAsk, mine0: number): Promise<void> {
  if (making) return;
  making = true;
  makeActs.hidden = true;
  makeCost.hidden = true;
  makeVoice.hidden = true;
  makeChooser.hide();
  makeFail.hidden = true;
  makeWaitWords.textContent = MAKING;
  makeWait.hidden = false;
  if (makeOnDevice) {
    const failed = await makeHere(ask, mine0);
    making = false;
    makeWait.hidden = true;
    if (failed === null) return;
    makeFailWords.textContent = failed;
    makeFail.hidden = false;
    makeGo.textContent = "Try again";
    makeActs.hidden = false;
    makeGo.focus();
    return;
  }
  const answer = await postJson(API_EXPLAINERS_MAKE, makeBody(ask));
  making = false;
  makeWait.hidden = true;
  const body = answer.body as { on?: boolean; reason?: string; explainer?: { id?: string }; cost?: unknown } | null;
  if (answer.status === 200 && body?.on === true && typeof body.explainer?.id === "string") {
    const words = costWords(asCost(body.cost));
    madeCost = words === null ? null : { id: body.explainer.id, words };
    voiceAfterMake = newVoice !== null && newVoice.setUp && newVoice.on ? body.explainer.id : null;
    announce("The explainer is ready." + (words === null ? "" : " " + words));
    // The making is done: the address becomes the explainer's, so Back and a reload do not make another.
    history.replaceState(null, "", keptHash(body.explainer.id));
    if (mine0 === shown) void show(true);
    return;
  }
  makeFailWords.textContent = answer.status === 200 && body?.on === false ? (body.reason ?? "The tutor is not switched on yet") + "." : answer.status === null ? needsMacWords(makeFailure(null, null)) : makeFailure(answer.status, answer.body);
  makeFail.hidden = false;
  makeGo.textContent = "Try again";
  makeActs.hidden = false;
  renderNewVoice();
  makeGo.focus();
}

// ---- the address -----------------------------------------------------------------------------------

const EXPLAINER_VIEW_KEY = "lara-course-view.explainer";
function storedExplainerView(): ExplainerView {
  try {
    return localStorage.getItem(EXPLAINER_VIEW_KEY) === "read" ? "read" : "watch";
  } catch {
    return "watch";
  }
}
function keepExplainerView(v: ExplainerView): void {
  try {
    localStorage.setItem(EXPLAINER_VIEW_KEY, v);
  } catch {
    // kept for this visit only
  }
}

async function show(moved: boolean): Promise<void> {
  const mine0 = ++shown;
  const route: PajRoute = parsePajHash(location.hash, demoScenes.length);
  hideAll();
  if (route.kind === "demo") {
    stepIdeas = null;
    showStage(scenesFor(frameNow())[route.index]!, moved);
    return;
  }
  // A link that names no view opens the one last chosen for an explainer (kept for explainers alone).
  if (route.kind === "kept") return showKept(route.id, /[?&]view=/.test(location.hash) ? route.view : storedExplainerView(), moved, mine0);
  if (route.kind === "make") {
    makeGo.textContent = "Make it";
    return showMake(route.ask, moved, mine0);
  }
  return showList(route.kind === "concept" ? route.id : null, moved, mine0);
}

addEventListener("hashchange", () => void show(true));
// Turning a phone, or a window narrowed past the line, lays the scene out again for its frame.
narrow.addEventListener("change", () => {
  if (current !== null && !(mounted?.player.view().playing ?? false)) void show(false);
});
void show(false);
