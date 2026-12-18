/**
 * Keeping the hand: every change is copied to this device at once and sent to PUT /api/hand
 * after a quiet moment, so writing many samples sends one request. The state is shown to the
 * person in words. The clock, the timer, the store and the request come in from outside.
 *
 * When this device's storage is full the server's copy is the truth: the old device copy is
 * removed, so a stale one can never win over the server at the next load, and the person is told.
 */
import type { Hand } from "handstil";
import type { Answer } from "./dom.ts";
import { handFailure, handOf, handPutBody, progressApart, progressJoined, type StoredHand } from "./hand-api.ts";

export const SAVE_DELAY_MS = 1200;
export const LOCAL_KEY = "lara-hand";
export const DEVICE_FULL = "This device's storage is full, so it keeps no copy; the copy on your Mac is the one used.";

export type SaveState =
  | { readonly kind: "idle" }
  | { readonly kind: "waiting" }
  | { readonly kind: "saving" }
  /** `note` says the device keeps no copy because its storage is full. */
  | { readonly kind: "saved"; readonly note?: string }
  /** Kept on this device only: the server does not keep a hand, or could not be reached. */
  | { readonly kind: "device"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

/** What the save line says. */
export function saveStateText(s: SaveState): string {
  switch (s.kind) {
    case "idle":
      return "";
    case "waiting":
      return "Changes not saved yet…";
    case "saving":
      return "Saving…";
    case "saved":
      return s.note === undefined ? "Saved." : "Saved. " + s.note;
    case "device":
    case "failed":
      return s.message;
  }
}

/** The copy on this device: the hand, the progress, and whether the server has it yet. */
export interface LocalCopy extends StoredHand {
  readonly unsaved: boolean;
}

/** The device copy holds the hand once: the progress is kept without the hand inside it. */
export function localCopyText(copy: LocalCopy): string {
  return JSON.stringify({ v: 1, hand: copy.hand, progress: copy.progress === null ? null : progressApart(copy.progress), unsaved: copy.unsaved });
}

export function parseLocalCopy(text: string | null): LocalCopy | null {
  if (text === null) return null;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null || (o as { v?: unknown }).v !== 1) return null;
  const r = o as { hand?: unknown; progress?: unknown; unsaved?: unknown };
  const hand = handOf(r.hand);
  const progress = typeof r.progress === "string" && r.progress !== "" ? progressJoined(r.progress, hand) : null;
  return hand === null && progress === null ? null : { hand, progress, unsaved: r.unsaved === true };
}

export interface StartingHand extends StoredHand {
  readonly from: "server" | "device" | "none";
  /** The device holds changes the server has not got: send them again. */
  readonly resend: boolean;
}

/**
 * Where to start: changes on this device the server never got win; then what the server keeps;
 * then any copy on this device. `server` is null when the server did not answer with a hand.
 */
export function startingHand(server: StoredHand | null, local: LocalCopy | null): StartingHand {
  if (local?.unsaved) return { hand: local.hand, progress: local.progress, from: "device", resend: true };
  if (server && (server.hand !== null || server.progress !== null)) return { ...server, from: "server", resend: false };
  if (local) return { hand: local.hand, progress: local.progress, from: "device", resend: false };
  return { hand: null, progress: null, from: "none", resend: false };
}

export interface SaverDeps {
  readonly put: (body: string) => Promise<Answer>;
  readonly store: { get(): string | null; set(text: string): void; remove(): void };
  readonly setTimer: (fn: () => void, ms: number) => number;
  readonly clearTimer: (id: number) => void;
  readonly onState: (s: SaveState) => void;
  readonly delayMs?: number;
}

export interface HandSaver {
  change(hand: Hand, progress: string | null): void;
  /** Sends a waiting change now. */
  flush(): Promise<void>;
  state(): SaveState;
}

export function createHandSaver(deps: SaverDeps): HandSaver {
  let state: SaveState = { kind: "idle" };
  let latest: { hand: Hand; progress: string | null } | null = null;
  let timer: number | null = null;
  let sending = false;
  let again = false;
  const set = (s: SaveState): void => {
    state = s;
    deps.onState(s);
  };
  let deviceFull = false;
  const keep = (unsaved: boolean): void => {
    if (!latest) return;
    try {
      deps.store.set(localCopyText({ hand: latest.hand, progress: latest.progress, unsaved }));
      deviceFull = false;
    } catch {
      deviceFull = true;
      try {
        deps.store.remove();
      } catch {
        // A store that cannot even remove holds nothing this page can reach.
      }
    }
  };

  async function send(): Promise<void> {
    timer = null;
    if (!latest) return;
    if (sending) {
      again = true;
      return;
    }
    sending = true;
    const sent = latest;
    set({ kind: "saving" });
    const answer = await deps.put(handPutBody(sent.hand, sent.progress));
    sending = false;
    const okay = answer.status !== null && answer.status >= 200 && answer.status < 300;
    if (latest === sent) {
      const say = handFailure(answer.status, answer.body, "save", { deviceFull });
      if (okay) {
        keep(false);
        set(deviceFull ? { kind: "saved", note: DEVICE_FULL } : { kind: "saved" });
      } else if (!deviceFull && (answer.status === null || answer.status === 404 || answer.status === 503)) {
        set({ kind: "device", message: say });
      } else {
        set({ kind: "failed", message: say });
      }
    }
    if (again || latest !== sent) {
      again = false;
      schedule();
    }
  }

  function schedule(): void {
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(() => void send(), deps.delayMs ?? SAVE_DELAY_MS);
  }

  return {
    change(hand, progress) {
      latest = { hand, progress };
      keep(true);
      set({ kind: "waiting" });
      schedule();
    },
    async flush() {
      if (timer === null) return;
      deps.clearTimer(timer);
      await send();
    },
    state: () => state,
  };
}
