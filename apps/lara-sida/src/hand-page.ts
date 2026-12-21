/**
 * Browser entry of "My hand". One calm start (one action, train, and the rows below it) leads to
 * the guided walk (full screen, hand-walk-view.ts), the hand built so far (hand-review-view.ts,
 * where each shape can be tweaked by hand or in words, and "Settings for your hand" holds which hand
 * and all caps), "Try it" and the pen (hand-try-view.ts). The trainer's pure state (handstil) holds the samples and fitted shapes; the
 * walk's record rides inside its progress. Everything is saved by itself, to the server with a copy
 * on this device; the save state is the shell's sync dot.
 */
import { type Hand, HandError } from "handstil";
import { createTrainer, loadTrainer, type TrainerSample, type TrainerState } from "handstil/trainer";
import { announce, el, must } from "./dom.ts";
import { API_HAND, handFailure } from "./hand-api.ts";
import { writeAllCaps } from "./hand-caps.ts";
import { type Edited, type Snapshot, undo as undoEdit } from "./hand-edit.ts";
import { mountReview } from "./hand-review-view.ts";
import { createHandSaver, LOCAL_KEY, type SaveState, saveStateText } from "./hand-save.ts";
import { CLEAR_UNDO_MS, clearedWords, handTitle, handTrail, type HandRoute, keyLabel, LETTERS_LEDE, PLACE_LABEL, restartQuestion, routeOf, startOffer } from "./hand-steps.ts";
import { mountPen, mountTry } from "./hand-try-view.ts";
import { mountWalk } from "./hand-walk-view.ts";
import { addSamples, ownKeys, progressOf, progressText, publishedHand, readWalk, retrainLetters, startOver, walkPlan, walkTrainer, type WalkRecord } from "./hand-walk.ts";
import { PEN_PROFILE_KEY, parsePenProfile, type PenProfile } from "./pen-profile.ts";
import { penPt } from "./hand-surface.ts";
import { API_SETTINGS, DEFAULT_SETTINGS, parseSettings, settingsBody } from "./canvas-api.ts";
import { inTurn } from "./fresh-reads.ts";
import { SettingsReads } from "./settings-reads.ts";
import { browserLocal, createWritingStore } from "./writing-settings.ts";
import { writingOffer } from "./writing-offer.ts";
import { initPhoto } from "./photo-view.ts";
import { mountShell } from "./shell.ts";
import { fetchStoredHand } from "./stored-hand.ts";
import { send } from "./transport.ts";

const shell = mountShell({ place: "hand", trail: handTrail(routeOf(location.hash)) });
const view = must<HTMLElement>("#main");
const start = must<HTMLElement>("#start");
const place = must<HTMLElement>("#place");
const placeEyebrow = must<HTMLElement>("#place-eyebrow");
const placeHeading = must<HTMLElement>("#place-h");
const placeLede = must<HTMLElement>("#place-lede");
const startGist = must<HTMLElement>("#start-gist");
const startTrain = must<HTMLAnchorElement>("#start-train");
const note = must<HTMLElement>("#hand-note");

// ---- what is stored ----------------------------------------------------------------------------

const stored = await fetchStoredHand();
let fresh = false;
let state: TrainerState;
try {
  state = stored.progress ? loadTrainer(stored.progress) : createTrainer(stored.hand ? { hand: stored.hand } : {});
} catch {
  // Progress this build cannot read: start again from the hand, and say so.
  fresh = true;
  state = createTrainer(stored.hand ? { hand: stored.hand } : {});
}
state = walkTrainer(state);
let walk: WalkRecord = readWalk(stored.progress);
const hadWalk = stored.progress !== null && walk.done.length + walk.again.length > 0;
// The pen is kept on this device too, for the notebook; the record's copy wins once it has one.
const localPen = (() => {
  try {
    return localStorage.getItem(PEN_PROFILE_KEY);
  } catch {
    return null;
  }
})();
if (!hadWalk && localPen !== null) walk = { ...walk, pen: parsePenProfile(localPen) };
writeAllCaps(globalThis.localStorage, walk.setup.allCaps);

// How the person writes (writing-settings.ts): the pen and all caps are one setting for every device,
// with "Only on this device"; the notebook reads the same one. The Mac's copy is asked for once here.
// Each PUT answers with all the settings: one answered late never undoes a change made after it (settings-reads.ts).
const settingsReads = new SettingsReads(DEFAULT_SETTINGS);
/** One PUT at a time, so the Mac ends with the newest. */
const settingsTurn = inTurn();
const writingStore = createWritingStore({
  local: browserLocal(),
  shared: () => settingsReads.now.writing,
  putShared: async (part) => {
    const change = settingsReads.change({ writing: part });
    try {
      const res = await settingsTurn(() => send(API_SETTINGS, { method: "PUT", headers: { "Content-Type": "application/json" }, body: settingsBody({ writing: part }) }));
      if (res.ok) {
        settingsReads.answered(change, parseSettings(await res.json()));
        return true;
      }
    } catch {
      // The Mac did not answer: not kept there.
    }
    settingsReads.drop(change);
    return false;
  },
});
const settingsAsked = settingsReads.ask();
try {
  const res = await send(API_SETTINGS);
  if (res.ok) settingsReads.answered(settingsAsked, parseSettings(await res.json()));
} catch {
  // The Mac is away: this device's own, or its last copy, is used.
}
{
  // The shared setting, once there is one, is the pen and the all caps this page shows.
  const w = writingStore.now();
  if (settingsReads.now.writing !== undefined || writingStore.here()) walk = { ...walk, pen: w.pen, setup: { ...walk.setup, allCaps: w.allCaps } };
}
const capsSaid = writingOffer(writingStore, () => {
  const w = writingStore.now();
  walk = { ...walk, pen: w.pen, setup: { ...walk.setup, allCaps: w.allCaps } };
  drawStart();
});
const penSaid = writingOffer(writingStore, () => {
  walk = { ...walk, pen: writingStore.now().pen };
  penView.show();
});

async function put(body: string) {
  try {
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
    const said = s.kind === "failed" || s.kind === "device" ? s.message : s.kind === "saved" && s.note !== undefined ? s.note : "";
    if (said !== "" && said !== lastSaid) announce(said);
    if (s.kind !== "waiting" && s.kind !== "saving") lastSaid = said;
  },
});
addEventListener("pagehide", () => void saver.flush());

const plan = () => walkPlan(walk.setup);
const hand = (): Hand => publishedHand(state, walk);

/** Keeps a new state and record, saves both, and redraws what shows. */
function commit(s: TrainerState, w: WalkRecord): void {
  state = s;
  walk = w;
  saver.change(hand(), progressText(state, walk));
  drawStart();
}

// ---- undo, for every tweak --------------------------------------------------------------------

const undos: Snapshot[] = [];
const host = {
  state: () => state,
  walk: () => walk,
  hand,
  edit(change: (s: TrainerState, w: WalkRecord) => Edited): boolean {
    let e: Edited;
    try {
      e = change(state, walk);
    } catch (err) {
      if (!(err instanceof HandError)) throw err;
      announce("That change does not fit this shape: " + err.message.replace(/^handstil: [^:]*: /, ""));
      return false;
    }
    undos.push(e.undo);
    if (undos.length > 50) undos.shift();
    commit(e.state, e.walk);
    return true;
  },
  undo(): void {
    const snap = undos.pop();
    if (!snap) return;
    const back = undoEdit(state, snap);
    commit(back.state, back.walk);
  },
  canUndo: () => undos.length > 0,
  keepTurn,
  retrain(keys: readonly string[]): void {
    if (keys.length === 0) return;
    const r = retrainLetters(state, walk, keys);
    undos.length = 0;
    commit(r.state, r.walk);
    location.hash = "#walk";
  },
};

// ---- the start ----------------------------------------------------------------------------------

const handedButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-handed]")];
const capsSwitches = [...document.querySelectorAll<HTMLButtonElement>("[data-all-caps]")];
for (const b of handedButtons) {
  b.addEventListener("click", () => {
    const handed = b.dataset.handed === "left" ? "left" : "right";
    commit(state, { ...walk, setup: { ...walk.setup, handed } });
    announce(handed === "left" ? "Left hand. The buttons sit on the right while you write." : "Right hand. The buttons sit on the left while you write.");
  });
}
for (const sw of capsSwitches) {
  sw.addEventListener("click", () => {
    const allCaps = sw.getAttribute("aria-checked") !== "true";
    writeAllCaps(globalThis.localStorage, allCaps);
    commit(state, { ...walk, setup: { ...walk.setup, allCaps } });
    sw.closest(".hand-switch")?.after(capsSaid.element);
    void writingStore.set({ ...writingStore.now(), allCaps }).then((s) => capsSaid.said(s));
    announce(allCaps ? "All caps on. Lära asks for your capitals and your small capitals, and reads both as ordinary text." : "All caps off.");
  });
}

function drawStart(): void {
  const p = progressOf(plan(), walk);
  const offer = startOffer({ done: p.done, total: p.total, letters: ownKeys(state).length });
  startGist.textContent = offer.gist;
  startTrain.textContent = offer.button;
  for (const b of handedButtons) b.setAttribute("aria-pressed", String(b.dataset.handed === walk.setup.handed));
  for (const sw of capsSwitches) sw.setAttribute("aria-checked", String(walk.setup.allCaps));
  drawRestart();
  const penRow = document.querySelector("#pen-row-words");
  if (penRow) penRow.textContent = penLine(walk.pen);
}
const penLine = (p: PenProfile): string => p.tip.charAt(0).toUpperCase() + p.tip.slice(1) + ", " + penPt(p.width) + " pt";

// ---- start over: quiet, inside the hand's settings, asked once more, then Undo for a while ------------

const restart = must<HTMLElement>("#restart");
/** Start over has something to clear only when a shape is trained; it shows on every place the settings do. */
function drawRestart(): void {
  restart.hidden = ownKeys(state).length === 0;
}
const restartAll = must<HTMLButtonElement>("#restart-all");
const restartAsk = must<HTMLElement>("#restart-ask");
const restartWords = must<HTMLElement>("#restart-words");
const restartYes = must<HTMLButtonElement>("#restart-yes");
function askRestart(on: boolean): void {
  restartAsk.hidden = !on;
  restartAll.hidden = on;
  if (on) {
    restartWords.textContent = restartQuestion(ownKeys(state).length);
    restartYes.focus();
  } else restartAll.focus();
}
restartAll.addEventListener("click", () => askRestart(true));
must<HTMLButtonElement>("#restart-no").addEventListener("click", () => askRestart(false));
/** The note after clearing, with its one action, Undo, at the bottom of the screen, as the Library's. */
const toastText = el("span", { class: "t" });
const toastUndo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", id: "restart-undo" } });
const toast = el("div", { class: "hand-toast", attrs: { id: "hand-toast", role: "status" } }, [toastText, toastUndo]);
toast.hidden = true;
must<HTMLElement>("#app").append(toast);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let undoClear: (() => void) | null = null;
function hideToast(): void {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = null;
  undoClear = null;
  const hadFocus = toast.contains(document.activeElement);
  toast.hidden = true;
  if (hadFocus) must<HTMLElement>("#place-h").focus();
}
// Somewhere else on the hand, or training again: the Undo would take back more than the clearing, so it goes.
addEventListener("hashchange", () => {
  if (!toast.hidden) hideToast();
});
toastUndo.addEventListener("click", () => {
  const back = undoClear;
  hideToast();
  back?.();
});
restartYes.addEventListener("click", () => {
  const before = { state, walk, undos: [...undos] };
  const n = ownKeys(state).length;
  const r = startOver(state, walk);
  undos.length = 0;
  commit(r.state, r.walk);
  restartAsk.hidden = true;
  restartAll.hidden = false;
  review.show(null);
  undoClear = () => {
    undos.splice(0, undos.length, ...before.undos);
    commit(before.state, before.walk);
    if (routeOf(location.hash).place === "hand") review.show(routeOf(location.hash).key);
    announce("Your hand is back: " + n + (n === 1 ? " shape." : " shapes."));
  };
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastText.textContent = clearedWords(n);
  toast.hidden = false;
  // The one action takes the focus, so a keyboard reaches Undo at once; it goes by itself after a while.
  toastUndo.focus({ preventScroll: true });
  toastTimer = setTimeout(hideToast, CLEAR_UNDO_MS);
});

// ---- the places ---------------------------------------------------------------------------------

/** A writing pad turned (the pen's pad, a letter being redrawn): the walk's turn, kept with the hand. */
function keepTurn(angle: number): void {
  if (angle !== walk.turn) commit(state, { ...walk, turn: angle });
}

/** A new pen, from Pen and tip or from the walk: kept on this device and for every device. */
function keepPen(pen: PenProfile): void {
  try {
    localStorage.setItem(PEN_PROFILE_KEY, JSON.stringify(pen));
  } catch {
    // The record keeps it.
  }
  commit(state, { ...walk, pen });
  void writingStore.set({ ...writingStore.now(), pen }).then((s) => penSaid.said(s));
}

const walkView = mountWalk(must<HTMLElement>("#walk"), {
  state: () => state,
  walk: () => walk,
  plan,
  commit,
  leave() {
    location.hash = "#hand";
  },
  setPen: keepPen,
  // The eraser's size is the writing setting's, for every device (writing-settings.ts).
  eraser: () => writingStore.now().toolSizes.eraser,
  setEraser(pt, done) {
    const now = writingStore.now();
    if (done && pt !== now.toolSizes.eraser) void writingStore.set({ ...now, toolSizes: { ...now.toolSizes, eraser: pt } });
  },
  eraserMode: () => writingStore.now().eraserMode,
  setEraserMode(m) {
    if (m !== writingStore.now().eraserMode) void writingStore.set({ ...writingStore.now(), eraserMode: m });
  },
});
const review = mountReview(must<HTMLElement>("#review"), host);
const tryView = mountTry(must<HTMLElement>("#try"), host);
const penView = mountPen(must<HTMLElement>("#pen"), {
  pen: () => walk.pen,
  setPen: keepPen,
  below: penSaid.element,
  // The pad turns as the walk's page does, and shares its turn.
  turn: { get: () => walk.turn, set: keepTurn },
});
// What the all-caps switch did, under it.
capsSwitches[0]?.closest(".hand-switch")?.after(capsSaid.element);

const LEDE: Readonly<Record<string, string>> = {
  hand: LETTERS_LEDE,
  try: "Your hand writing a line, a paragraph and maths.",
  pen: "How the pen writes, in training and in the notebook, on all your devices.",
};

function show(moved: boolean): void {
  const route: HandRoute = routeOf(location.hash);
  shell.trail(handTrail(route));
  document.title = handTitle(route);
  if (route.place === "walk") {
    walkView.open();
    return;
  }
  const wasWalking = walkView.isOpen;
  walkView.close();
  start.hidden = route.place !== "start";
  place.hidden = route.place === "start";
  for (const n of document.querySelectorAll<HTMLElement>("[data-place]")) n.hidden = n.dataset.place !== route.place;
  if (route.place !== "pen") penView.hide();
  drawRestart();
  if (route.place === "start") drawStart();
  else {
    // No eyebrow over a letter: the trail already says where it is (My hand › Letters › a).
    placeEyebrow.textContent = "";
    placeEyebrow.hidden = true;
    placeHeading.textContent = route.place === "hand" && route.key !== null ? letterHeading(route.key) : PLACE_LABEL[route.place];
    placeLede.textContent = route.place === "hand" && route.key !== null ? "" : (LEDE[route.place] ?? "");
    placeLede.hidden = placeLede.textContent === "";
    if (route.place === "hand") review.show(route.key);
    else if (route.place === "try") tryView.show();
    else if (route.place === "pen") penView.show();
  }
  if (moved || wasWalking) {
    view.scrollTop = 0;
    must<HTMLElement>(route.place === "start" ? "#start-h" : "#place-h").focus({ preventScroll: true });
  }
  if (wasWalking) announce("Your hand is built from what you wrote.");
}

const letterHeading = (key: string): string => "Your " + keyLabel(key);

addEventListener("hashchange", () => show(true));
startTrain.addEventListener("click", (e) => {
  e.preventDefault();
  location.hash = "#walk";
});
show(false);

// ---- where the hand came from -------------------------------------------------------------------

const notes: string[] = [];
if (stored.from === "device") notes.push("Your hand is loaded from this device.");
if (stored.status !== null && stored.status !== 200 && stored.status !== 404) notes.push(handFailure(stored.status, stored.body, "load"));
if (stored.status === 404) notes.push("Your hand is kept on this device for now.");
if (stored.status === null) notes.push("Lära on your Mac cannot be reached, so changes are kept on this device until it can.");
if (fresh) notes.push("Your saved progress could not be read, so training starts again from your hand.");
note.textContent = notes.join(" ");
note.hidden = notes.length === 0;
if (stored.status === null || stored.status === 404) shell.sync("offline");
else shell.sync("saved");
if (stored.resend) saver.change(hand(), progressText(state, walk));

initPhoto({
  queue: () => state.queue,
  add(samples: readonly { key: string; sample: TrainerSample }[]) {
    const before = state;
    const next = addSamples(state, samples, walk.patches);
    const added = samples.filter((s) => (next.entries[s.key]?.samples.length ?? 0) > (before.entries[s.key]?.samples.length ?? 0)).length;
    commit(next, walk);
    review.show(null);
    return { added, note: added === samples.length ? "" : "Some letters already hold the most writings they can, so not every one was added." };
  },
  focusWriting: () => must<HTMLElement>("#place-h").focus(),
});

