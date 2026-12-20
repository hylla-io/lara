/**
 * The mic button as a pure state machine: step(mic, event, config) gives the next state and the
 * effects the app must carry out (ask for the microphone, start or stop capture, send, fix, cancel).
 * view(mic, config) gives the button's name and the status line, in plain words. No clock, no DOM.
 */
import type { FixChange } from "./fix.ts";
import type { CostPart } from "./request.ts";

export interface MicConfig {
  readonly mode: "push-to-talk" | "tap-to-toggle";
  /** Apple dictation: no recording; the keyboard types the text into a focused field. */
  readonly system: boolean;
  /** A fixer other than none (or key terms only, which need no second step: false). */
  readonly fixing: boolean;
  readonly maxSeconds: number;
  /** Said once, the first time: where the voice and text go, such as "Your recording goes to OpenRouter…". */
  readonly disclosure: string;
  /** Said once with it, such as "About $0.0009 for 2 minutes." */
  readonly estimate: string;
}

export type Phase =
  | { readonly at: "idle"; readonly note?: string }
  | { readonly at: "dictate" }
  | { readonly at: "asking-permission"; readonly releasedEarly: boolean }
  | { readonly at: "listening"; readonly elapsedMs: number; readonly level: number }
  | { readonly at: "transcribing"; readonly seconds: number; readonly stoppedAtLimit: boolean }
  | { readonly at: "fixing"; readonly raw: string; readonly seconds: number }
  | { readonly at: "done"; readonly text: string; readonly raw: string; readonly changes: readonly FixChange[]; readonly note?: string }
  | { readonly at: "failed"; readonly reason: string; readonly retryAfterMs?: number };

export interface Mic {
  readonly phase: Phase;
  /** The microphone was allowed in this page before. */
  readonly granted: boolean;
  /** The disclosure was said; it is said once. */
  readonly told: boolean;
  /** Whether the disclosure shows in this turn's status. */
  readonly disclosing: boolean;
  /** The parts of this turn's cost so far. */
  readonly costs: readonly CostPart[];
}

export type MicEvent =
  | { readonly type: "press" }
  | { readonly type: "release" }
  | { readonly type: "toggle" }
  | { readonly type: "permission"; readonly granted: boolean; readonly reason?: string }
  | { readonly type: "tick"; readonly elapsedMs: number; readonly level: number }
  | { readonly type: "capture-failed"; readonly reason: string }
  | { readonly type: "transcribed"; readonly text: string; readonly seconds?: number; readonly cost?: CostPart }
  | { readonly type: "transcribe-failed"; readonly reason: string; readonly retryAfterMs?: number }
  | { readonly type: "dictated"; readonly text: string }
  | { readonly type: "fixed"; readonly text: string; readonly changes: readonly FixChange[]; readonly kept?: string; readonly cost?: CostPart }
  | { readonly type: "fix-failed"; readonly cost?: CostPart }
  | { readonly type: "cancel" }
  | { readonly type: "dismiss" };

export type MicEffect =
  | { readonly do: "ask-permission" }
  | { readonly do: "start-capture" }
  | { readonly do: "stop-and-send" }
  | { readonly do: "cancel-capture" }
  | { readonly do: "focus-text-field" }
  | { readonly do: "fix"; readonly raw: string }
  | { readonly do: "cancel-work" }
  | { readonly do: "insert"; readonly text: string };

export const START: Mic = { phase: { at: "idle" }, granted: false, told: false, disclosing: false, costs: [] };

/** Shorter than this is a slip of the finger, not speech. */
export const MIN_SPEECH_MS = 500;

const at = (mic: Mic, phase: Phase, more: Partial<Mic> = {}): Mic => ({ ...mic, ...more, phase });

function begin(mic: Mic, config: MicConfig): { mic: Mic; effects: MicEffect[] } {
  const fresh: Mic = { ...mic, costs: [], disclosing: !mic.told, told: true };
  if (config.system) return { mic: at(fresh, { at: "dictate" }), effects: [{ do: "focus-text-field" }] };
  if (mic.granted) return { mic: at(fresh, { at: "listening", elapsedMs: 0, level: 0 }), effects: [{ do: "start-capture" }] };
  return { mic: at({ ...fresh, told: mic.told, disclosing: false }, { at: "asking-permission", releasedEarly: false }), effects: [{ do: "ask-permission" }] };
}

function stop(mic: Mic, elapsedMs: number, config: MicConfig, atLimit: boolean): { mic: Mic; effects: MicEffect[] } {
  if (elapsedMs < MIN_SPEECH_MS && !atLimit) {
    const note = config.mode === "push-to-talk" ? "Too short. Hold the button while you talk." : "Too short. Tap again when you are done talking.";
    return { mic: at(mic, { at: "idle", note }), effects: [{ do: "cancel-capture" }] };
  }
  return { mic: at(mic, { at: "transcribing", seconds: elapsedMs / 1000, stoppedAtLimit: atLimit }), effects: [{ do: "stop-and-send" }] };
}

function heard(mic: Mic, raw: string, seconds: number, config: MicConfig, cost: CostPart | undefined): { mic: Mic; effects: MicEffect[] } {
  const costs = cost === undefined ? mic.costs : [...mic.costs, cost];
  const text = raw.trim();
  if (text === "") return { mic: at({ ...mic, costs }, { at: "failed", reason: "Nothing was heard. Try again a little closer to the microphone." }), effects: [] };
  if (config.fixing) return { mic: at({ ...mic, costs }, { at: "fixing", raw: text, seconds }), effects: [{ do: "fix", raw: text }] };
  return { mic: at({ ...mic, costs }, { at: "done", text, raw: text, changes: [] }), effects: [{ do: "insert", text }] };
}

/** The next state and what the app must do. An event that does not fit the state changes nothing. */
export function step(mic: Mic, event: MicEvent, config: MicConfig): { readonly mic: Mic; readonly effects: readonly MicEffect[] } {
  const p = mic.phase;
  const none = { mic, effects: [] as MicEffect[] };
  if (event.type === "cancel") {
    switch (p.at) {
      case "idle":
      case "done":
      case "failed":
        return { mic: at(mic, { at: "idle" }), effects: [] };
      case "listening":
        return { mic: at(mic, { at: "idle", note: "Stopped. Nothing was sent." }), effects: [{ do: "cancel-capture" }] };
      case "asking-permission":
      case "dictate":
        return { mic: at(mic, { at: "idle" }), effects: [] };
      case "transcribing":
      case "fixing":
        return { mic: at(mic, { at: "idle", note: "Stopped." }), effects: [{ do: "cancel-work" }] };
    }
  }
  const starts = (config.mode === "push-to-talk" && event.type === "press") || (config.mode === "tap-to-toggle" && event.type === "toggle") || (config.system && (event.type === "press" || event.type === "toggle"));
  switch (p.at) {
    case "idle":
    case "done":
    case "failed":
      if (starts) return begin(mic, config);
      if (event.type === "dismiss" && p.at !== "idle") return { mic: at(mic, { at: "idle" }), effects: [] };
      if (event.type === "dictated" && config.system) return heard(begin(mic, config).mic, event.text, 0, config, undefined);
      return none;
    case "dictate":
      if (event.type === "dictated") return heard(mic, event.text, 0, config, undefined);
      if (event.type === "toggle" || event.type === "dismiss") return { mic: at(mic, { at: "idle" }), effects: [] };
      return none;
    case "asking-permission":
      if (event.type === "release" && config.mode === "push-to-talk") return { mic: at(mic, { at: "asking-permission", releasedEarly: true }), effects: [] };
      if (event.type === "permission") {
        if (!event.granted) {
          return { mic: at(mic, { at: "failed", reason: event.reason ?? "The microphone was not allowed. Allow it in Settings, or use the keyboard's dictation." }), effects: [] };
        }
        const allowed: Mic = { ...mic, granted: true };
        if (p.releasedEarly) return { mic: at(allowed, { at: "idle", note: "The microphone is allowed. Hold the button while you talk." }), effects: [] };
        return { mic: at({ ...allowed, disclosing: !mic.told, told: true }, { at: "listening", elapsedMs: 0, level: 0 }), effects: [{ do: "start-capture" }] };
      }
      return none;
    case "listening":
      if (event.type === "tick") {
        const level = Math.min(1, Math.max(0, event.level));
        if (event.elapsedMs >= config.maxSeconds * 1000) return stop(mic, config.maxSeconds * 1000, config, true);
        return { mic: at(mic, { at: "listening", elapsedMs: event.elapsedMs, level }), effects: [] };
      }
      if ((config.mode === "push-to-talk" && event.type === "release") || (config.mode === "tap-to-toggle" && event.type === "toggle")) return stop(mic, p.elapsedMs, config, false);
      if (event.type === "capture-failed") return { mic: at(mic, { at: "failed", reason: event.reason }), effects: [{ do: "cancel-capture" }] };
      return none;
    case "transcribing":
      if (event.type === "transcribed") return heard(mic, event.text, event.seconds ?? p.seconds, config, event.cost);
      if (event.type === "transcribe-failed") {
        return { mic: at(mic, { at: "failed", reason: event.reason, ...(event.retryAfterMs !== undefined ? { retryAfterMs: event.retryAfterMs } : {}) }), effects: [] };
      }
      return none;
    case "fixing":
      if (event.type === "fixed") {
        const costs = event.cost === undefined ? mic.costs : [...mic.costs, event.cost];
        const text = event.kept !== undefined ? p.raw : event.text;
        const note = event.kept !== undefined ? "The fix changed too much, so the text is as heard." : undefined;
        return { mic: at({ ...mic, costs }, { at: "done", text, raw: p.raw, changes: event.kept !== undefined ? [] : event.changes, ...(note !== undefined ? { note } : {}) }), effects: [{ do: "insert", text }] };
      }
      if (event.type === "fix-failed") {
        const costs = event.cost === undefined ? mic.costs : [...mic.costs, event.cost];
        return { mic: at({ ...mic, costs }, { at: "done", text: p.raw, raw: p.raw, changes: [], note: "Fixing failed, so the text is as heard." }), effects: [{ do: "insert", text: p.raw }] };
      }
      return none;
  }
}

/** The parts of a turn's cost as one line, or "" when nothing was charged or known. */
export function costLine(parts: readonly CostPart[]): string {
  if (parts.length === 0) return "";
  if (parts.some((c) => c.usd === null)) return "Cost: not known.";
  const usd = parts.reduce((n, c) => n + (c.usd ?? 0), 0);
  if (usd === 0) return parts.some((c) => c.kind === "subscription") ? "No charge (subscription)." : "Free.";
  const estimated = parts.some((c) => c.kind === "estimated");
  if (usd < 0.000001) return "Cost: under $0.000001.";
  const money = "$" + (usd < 0.01 ? String(Number(usd.toPrecision(2))) : usd.toFixed(3));
  return estimated ? "Cost: about " + money + " (estimate)." : "Cost: " + money + ".";
}

const clock = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

export interface MicView {
  /** The button's accessible name. */
  readonly label: string;
  /** aria-pressed for tap-to-toggle while listening. */
  readonly pressed: boolean;
  /** aria-busy while sending or fixing. */
  readonly busy: boolean;
  /** The polite live region's text. */
  readonly status: string;
  /** 0 to 1, while listening. */
  readonly level?: number;
  /** The cancel control shows. */
  readonly canCancel: boolean;
}

export function view(mic: Mic, config: MicConfig): MicView {
  const p = mic.phase;
  const start = config.system ? "Dictate" : config.mode === "push-to-talk" ? "Hold to talk" : "Start talking";
  const tell = mic.disclosing ? " " + config.disclosure + (config.estimate !== "" ? " " + config.estimate : "") : "";
  switch (p.at) {
    case "idle":
      return { label: start, pressed: false, busy: false, status: p.note ?? "", canCancel: false };
    case "dictate":
      return { label: "Stop dictating", pressed: true, busy: false, status: "Tap the microphone key on the keyboard and speak." + tell, canCancel: true };
    case "asking-permission":
      return { label: start, pressed: false, busy: true, status: "Asking to use the microphone…", canCancel: true };
    case "listening":
      return {
        label: config.mode === "push-to-talk" ? "Release to stop" : "Stop talking",
        pressed: config.mode === "tap-to-toggle",
        busy: false,
        status: "Listening " + clock(p.elapsedMs) + " of " + clock(config.maxSeconds * 1000) + "." + tell,
        level: p.level,
        canCancel: true,
      };
    case "transcribing":
      return { label: start, pressed: false, busy: true, status: (p.stoppedAtLimit ? "Stopped at the " + clock(config.maxSeconds * 1000) + " limit. " : "") + "Writing out what you said…", canCancel: true };
    case "fixing":
      return { label: start, pressed: false, busy: true, status: "Fixing names and spelling…", canCancel: true };
    case "done": {
      const parts = ["Done."];
      if (p.changes.length > 0) parts.push(p.changes.length === 1 ? "1 fix." : p.changes.length + " fixes.");
      if (p.note !== undefined) parts.push(p.note);
      const cost = costLine(mic.costs);
      if (cost !== "") parts.push(cost);
      return { label: start, pressed: false, busy: false, status: parts.join(" "), canCancel: false };
    }
    case "failed":
      return { label: start, pressed: false, busy: false, status: p.reason, canCancel: false };
  }
}
