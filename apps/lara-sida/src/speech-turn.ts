/**
 * One mic button's turns, with no DOM: tal's step and view run here, and each effect is carried out through small
 * injected parts (the recorder, the listener, the fixer, the text box), so the wiring is tested with fakes
 * (speech-turn.test.ts) and the button (speech-button.ts) only draws.
 *
 * - ask-permission and start-capture start the recorder once: the first start asks for the microphone.
 * - While listening, each frame samples the recorder for the time and level, as tal's tick.
 * - stop-and-send stops the recorder and sends the clip; fix sends the words to the fixer; cancel stops both.
 * - Apple dictation: the box is focused and its text kept; when the person is done (taps the button again or
 *   leaves the box), the part dictation typed is fixed, and the fix replaces only that part.
 */
import { type AudioClip, type Capture, type FixOutcome, type Mic, type MicConfig, type MicEffect, type MicEvent, type MicView, START, step, type TranscribeResult, view } from "tal";
import { dictatedPart } from "./speech-data.ts";

/** The text box the words go into. */
export interface TurnField {
  /** Its text now. */
  value(): string;
  /** Puts the words at the caret (or over [start, end) when given). */
  insert(text: string, range?: { readonly start: number; readonly end: number }): void;
  focus(): void;
}

export interface TurnDeps {
  /** The plan's config, read at each start (settings and routes may change between turns). */
  readonly config: () => MicConfig;
  /** The recorder; null when nothing can be recorded here (Apple dictation only). */
  readonly capture: () => Capture | null;
  readonly transcribe: (clip: AudioClip, signal: AbortSignal) => Promise<TranscribeResult>;
  /** Fixes the words; called only when the config says it is fixing. */
  readonly fix: (raw: string, signal: AbortSignal) => Promise<FixOutcome>;
  readonly field: TurnField;
  /** Draws the button and its line. */
  readonly render: (view: MicView, mic: Mic) => void;
  /** Calls fn on the next frame; returns a function that cancels it. */
  readonly frame: (fn: () => void) => () => void;
  /** Told when a turn ends, for the ledger on a device: what it cost and how it ended. */
  readonly onTurn?: (mic: Mic) => void;
}

export interface Turns {
  send(event: MicEvent): void;
  /** Starts a turn as the button would (tap, or press for hold to talk). */
  start(): void;
  /** The box lost focus to elsewhere: dictation is done. */
  left(): void;
  readonly mic: Mic;
  readonly config: MicConfig;
  dispose(): void;
}

export function createTurns(deps: TurnDeps): Turns {
  let mic: Mic = START;
  let config = deps.config();
  let capture: Capture | null = null;
  let started = false;
  let work: AbortController | null = null;
  let stopFrames: (() => void) | null = null;
  /** The box's text when dictation began, and the range dictation typed once done. */
  let dictateFrom: string | null = null;
  let dictated: { start: number; end: number } | null = null;
  let disposed = false;

  const draw = (): void => deps.render(view(mic, config), mic);

  const frames = (): void => {
    stopFrames?.();
    stopFrames = null;
    if (mic.phase.at !== "listening" || capture === null) return;
    stopFrames = deps.frame(() => {
      stopFrames = null;
      if (mic.phase.at !== "listening" || capture === null) return;
      const s = capture.sample();
      send({ type: "tick", elapsedMs: s.elapsedMs, level: s.level });
      frames();
    });
  };

  const startCapture = async (): Promise<void> => {
    if (started) return;
    capture = deps.capture();
    if (capture === null) {
      send(mic.phase.at === "asking-permission" ? { type: "permission", granted: false } : { type: "capture-failed", reason: "The microphone is not available here yet." });
      return;
    }
    started = true;
    const asked = mic.phase.at === "asking-permission";
    const r = await capture.start();
    if (disposed) return capture.cancel();
    if (!r.ok) {
      started = false;
      send(asked && mic.phase.at === "asking-permission" ? { type: "permission", granted: false, reason: r.error.words } : { type: "capture-failed", reason: r.error.words });
      return;
    }
    if (mic.phase.at === "asking-permission") send({ type: "permission", granted: true });
    // Released early, or cancelled while asking: nothing is recorded.
    if (mic.phase.at !== "listening") {
      started = false;
      capture.cancel();
    }
  };

  const stopAndSend = async (): Promise<void> => {
    const c = capture;
    started = false;
    if (c === null) return send({ type: "transcribe-failed", reason: "Nothing was being recorded." });
    const controller = new AbortController();
    work = controller;
    const stopped = await c.stop();
    if (controller.signal.aborted) return;
    if (!stopped.ok) return send({ type: "transcribe-failed", reason: stopped.error.words });
    const r = await deps.transcribe(stopped.clip, controller.signal);
    if (controller.signal.aborted) return;
    work = null;
    if (r.ok) send({ type: "transcribed", text: r.text, seconds: r.seconds, cost: r.cost });
    else send({ type: "transcribe-failed", reason: r.error.words, ...(r.error.retryAfterMs !== undefined ? { retryAfterMs: r.error.retryAfterMs } : {}) });
  };

  const fix = async (raw: string): Promise<void> => {
    const controller = new AbortController();
    work = controller;
    const o = await deps.fix(raw, controller.signal);
    if (controller.signal.aborted) return;
    work = null;
    if (o.result === "failed") send({ type: "fix-failed", cost: o.cost });
    else send({ type: "fixed", text: o.text, changes: o.changes, cost: o.cost, ...(o.result === "kept" ? { kept: o.reason ?? "kept" } : {}) });
  };

  const run = (e: MicEffect): void => {
    switch (e.do) {
      case "ask-permission":
      case "start-capture":
        void startCapture();
        return;
      case "stop-and-send":
        void stopAndSend();
        return;
      case "cancel-capture":
        started = false;
        capture?.cancel();
        return;
      case "cancel-work":
        work?.abort();
        work = null;
        started = false;
        capture?.cancel();
        return;
      case "focus-text-field":
        dictateFrom = deps.field.value();
        dictated = null;
        deps.field.focus();
        return;
      case "fix":
        void fix(e.raw);
        return;
      case "insert":
        // Dictation's own words are already in the box: the fix replaces only that part.
        if (dictated !== null) deps.field.insert(e.text, dictated);
        else deps.field.insert(e.text);
        dictated = null;
        return;
    }
  };

  function send(event: MicEvent): void {
    if (disposed) return;
    const before = mic.phase.at;
    const next = step(mic, event, config);
    mic = next.mic;
    for (const e of next.effects) run(e);
    if (mic.phase.at !== "listening") {
      stopFrames?.();
      stopFrames = null;
    } else if (before !== "listening") frames();
    if ((mic.phase.at === "done" || mic.phase.at === "failed") && before !== mic.phase.at) deps.onTurn?.(mic);
    draw();
  }

  /** Dictation is done: with a fixer, the typed part goes to it; else the turn just ends. */
  const doneDictating = (): void => {
    if (mic.phase.at !== "dictate") return;
    const part = dictateFrom === null ? null : dictatedPart(dictateFrom, deps.field.value());
    dictateFrom = null;
    if (config.fixing && part !== null && part.text.trim() !== "") {
      dictated = { start: part.start, end: part.end };
      send({ type: "dictated", text: part.text });
    } else send({ type: "toggle" });
  };

  draw();
  return {
    send(event) {
      if (event.type === "toggle" || event.type === "press") {
        if (mic.phase.at === "dictate") return doneDictating();
        // A new turn reads the plan again: the Mac may have come or gone.
        if (mic.phase.at === "idle" || mic.phase.at === "done" || mic.phase.at === "failed") config = deps.config();
      }
      send(event);
    },
    start() {
      this.send({ type: config.mode === "push-to-talk" && !config.system ? "press" : "toggle" });
    },
    left: doneDictating,
    get mic() {
      return mic;
    },
    get config() {
      return config;
    },
    dispose() {
      if (mic.phase.at !== "idle") send({ type: "cancel" });
      disposed = true;
      stopFrames?.();
      work?.abort();
      capture?.cancel();
    },
  };
}
