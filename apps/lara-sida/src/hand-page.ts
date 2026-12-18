/**
 * Browser entry of "My hand": handstil's trainer, loaded from and saved to the server (with a
 * copy on this device), letters traced from a photo, and an agent's proposed adjustments.
 */
import type { Hand } from "handstil";
import { mountTrainer, type MountTrainerOptions, type TrainerHandle } from "handstil/trainer";
import { initAdvise } from "./advise-view.ts";
import { announce, must } from "./dom.ts";
import { API_HAND, handFailure } from "./hand-api.ts";
import { createHandSaver, LOCAL_KEY, type SaveState, saveStateText } from "./hand-save.ts";
import { initPhoto } from "./photo-view.ts";
import { fetchStoredHand } from "./stored-hand.ts";

const note = must<HTMLElement>("#hand-note");
const saveLine = must<HTMLElement>("#save-state");
const holder = must<HTMLElement>("#trainer");

async function put(body: string) {
  try {
    const res = await fetch(API_HAND, { method: "PUT", headers: { "Content-Type": "application/json" }, body });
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
    saveLine.textContent = saveStateText(s);
    saveLine.dataset.state = s.kind;
    // Only a save that did not reach the server, or a device that keeps no copy, is spoken, once per message.
    const said = s.kind === "failed" || s.kind === "device" ? s.message : s.kind === "saved" && s.note !== undefined ? s.note : "";
    if (said !== "" && said !== lastSaid) announce(said);
    if (s.kind !== "waiting" && s.kind !== "saving") lastSaid = said;
  },
});
// A change waiting to be sent goes out before the page closes.
addEventListener("pagehide", () => void saver.flush());

function mount(options: MountTrainerOptions): TrainerHandle {
  return mountTrainer(holder, {
    ...options,
    onProgress: (json) => saver.change(handle.state().hand, json),
  });
}

const start = await fetchStoredHand();
let handle: TrainerHandle;
let fresh = false;
try {
  handle = mount(start.progress ? { progress: start.progress } : start.hand ? { hand: start.hand } : {});
} catch {
  // Progress this build cannot read: start again from the hand, and say so.
  fresh = true;
  handle = mount(start.hand ? { hand: start.hand } : {});
}

const notes: string[] = [];
if (start.from === "server") notes.push("Your hand is loaded.");
else if (start.from === "device") notes.push("Your hand is loaded from this device.");
else notes.push("Start by writing each letter a few times in the box.");
if (start.status !== null && start.status !== 200 && start.status !== 404) notes.push(handFailure(start.status, start.body, "load"));
if (start.status === 404) notes.push("This server does not keep a hand yet, so it is kept on this device.");
if (start.status === null) notes.push("The server cannot be reached; changes are kept on this device until it can.");
if (fresh) notes.push("Your saved progress could not be read, so the trainer starts again from your hand.");
note.textContent = notes.join(" ");
if (start.resend) saver.change(handle.state().hand, handle.save());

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
});
