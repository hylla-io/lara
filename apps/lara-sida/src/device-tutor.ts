/**
 * The tutor and "Explain this to me" with the Mac off, on this device: lara-larare's own tutor and
 * explainer maker (the same system prompts, context builders, hint rules, spoiler guard and repair
 * rounds as the Mac's), over the device's model. What the device holds is little, and the tutor is
 * told so in plain lines (context.ts "unavailable") instead of guessing it:
 *
 * - available: the question, the place's kind and id (and its name when the page knows it), the
 *   earlier turns asked here on this device;
 * - not available: the course map and its concepts' texts, the books and their sections, the
 *   problems' statements, hints and solutions, his progress, and the notes the tutor keeps about him.
 *
 * The answer streams in (the page shows it is being written), and is shown only once it has passed
 * the same checks as on the Mac, since the hint rules and the spoiler guard judge the whole reply.
 * The conversation is kept in the host's kv, apart from the Mac's, and never sent to the Mac.
 */
import { emptyGraph } from "karta";
import { askForExplainer, createTutor, type MakeOutcome, parseTutorState, type TutorReply, type TutorState, type Where } from "lara-larare/core";
import type { Model } from "uttag/core";
import { modelWords } from "./settings-data.ts";

export const DEVICE_TUTOR_KEY = "lara.device.tutor";
export const DEVICE_LEARNER = "me";
/** kv keeps at most 64 KB a value; the conversation is cut to fit under this. */
export const MAX_STATE_BYTES = 60_000;
export const TURNS_KEPT = 30;

/** A place the tutor is asked at, as the tutor page names it. */
export type DevicePlace = { readonly kind: "concept" | "problem" | "unit"; readonly id: string; readonly title?: string | null } | null;

/** What the tutor is told it cannot see, in plain lines. */
export function unavailableLines(place: DevicePlace): string[] {
  const lines = [
    "The Mac is off, so the tutor runs on this device with what it holds.",
    "Not here: the course map and its concepts' texts, his books and their sections, the problems' statements, hints and solutions, his progress, and notes about him.",
  ];
  if (place !== null) {
    const name = place.title !== undefined && place.title !== null && place.title !== "" ? '"' + place.title + '" (id ' + place.id + ")" : "id " + place.id;
    lines.push("He asked at the " + place.kind + " " + name + " of his course; its text is on the Mac and not here.");
  }
  return lines;
}

/** What the page says above the tutor with the Mac off: one line. */
export const OFFLINE_TUTOR_LEDE = "The Mac is off. Answers can't use your notes.";

/** A connection as a person knows it: the service it reaches ("OpenRouter"), else the name it was given in ro. */
export function connectionWords(name: string, host: string | undefined): string {
  const h = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (h === "openrouter.ai" || h.endsWith(".openrouter.ai")) return "OpenRouter";
  if (h === "api.openai.com") return "OpenAI";
  return name;
}

/**
 * The plain line under the box with the Mac off, said once: the model by its name (never its id), the service, and
 * the one daily limit, in the unit Settings uses. "Qwen 3.8 27B answers on this device, through OpenRouter. Up to
 * 150,000 tokens a day."
 */
export function deviceTutorFooter(o: { readonly model: string; readonly connection: string; readonly host?: string | undefined; readonly capTokens: number }): string {
  return modelWords(o.model) + " answers on this device, through " + connectionWords(o.connection, o.host) + ". Up to " + Math.round(o.capTokens).toLocaleString("en-US") + " tokens a day.";
}

/** With the Mac off and no connection to ask through: one line, ending in what to do. */
export function macOffAdvice(kind: "no-connections" | "not-chosen"): string {
  // The path stays on one line: "Settings › Applets" is one place.
  return kind === "no-connections" ? "The Mac is off. To ask from this device, add a connection in ro's Settings\u00a0›\u00a0Applets." : "The Mac is off. To ask from this device, choose a connection in Settings.";
}

/** A daily cap reached on this device (Lära's or ro's), said once, with no unit and with when to ask again. */
export function capReachedWords(failure: string): string {
  return /for today; the cap resets at midnight/i.test(failure) ? "Today's limit is reached. Ask again after midnight." : failure;
}
export const OFFLINE_EXPLAIN_LINE = "The Mac is off. This explainer is made on this device from your question and the place's name alone, and kept on this device only.";

/** The place as the tutor's where: a concept, problem or unit the empty map does not hold. */
export function whereOf(place: DevicePlace): Where | undefined {
  if (place === null) return undefined;
  if (place.kind === "concept") return { kind: "concept", conceptId: place.id };
  if (place.kind === "problem") return { kind: "problem", problemId: place.id };
  return { kind: "unit", unitId: place.id, title: place.title ?? place.id, conceptIds: [] };
}

/** The conversation as kept, cut from its oldest turns until it fits kv. */
export function fitState(state: TutorState, maxBytes = MAX_STATE_BYTES): TutorState {
  let s: TutorState = { ...state, turns: state.turns.slice(-TURNS_KEPT) };
  while (s.turns.length > 0 && new TextEncoder().encode(JSON.stringify(s)).length > maxBytes) s = { ...s, turns: s.turns.slice(1) };
  return s;
}

export interface DeviceTutorDeps {
  readonly model: Model;
  readonly kv: { get(key: string): Promise<unknown>; set(key: string, value: never): Promise<void> };
  readonly now?: () => number;
}

/** The kept conversation, or none when it does not read. */
export async function keptState(kv: DeviceTutorDeps["kv"]): Promise<TutorState | undefined> {
  const saved = await kv.get(DEVICE_TUTOR_KEY).catch(() => null);
  if (saved === null || saved === undefined) return undefined;
  const read = parseTutorState(saved, DEVICE_LEARNER);
  return read.ok ? read.state : undefined;
}

/** One question, answered on this device; the conversation is kept after. Model errors are thrown. */
export async function askOnDevice(deps: DeviceTutorDeps, input: { question: string; place: DevicePlace; onDelta?: (text: string) => void; signal?: AbortSignal }): Promise<TutorReply> {
  const tutor = createTutor({ model: deps.model, graph: emptyGraph(), learner: DEVICE_LEARNER, now: deps.now ?? (() => Date.now()), turnsKept: TURNS_KEPT }, await keptState(deps.kv));
  const where = whereOf(input.place);
  const reply = await tutor.ask(input.question, {
    ...(where !== undefined ? { where } : {}),
    unavailable: unavailableLines(input.place),
    ...(input.onDelta !== undefined ? { onDelta: input.onDelta } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });
  await deps.kv.set(DEVICE_TUTOR_KEY, fitState(tutor.state()) as never);
  return reply;
}

/** The kept turns asked at one place, oldest first, as the page draws them. */
export async function keptTurnsAt(kv: DeviceTutorDeps["kv"], place: DevicePlace): Promise<{ question: string; blocks: TutorReply["blocks"]; hintLevel: number; gaveAnswer: boolean }[]> {
  const s = await keptState(kv);
  if (s === undefined) return [];
  const key = place === null ? "" : place.kind + ":" + place.id;
  const keyOf = (w: Where | undefined): string => (w === undefined ? "" : w.kind === "concept" ? "concept:" + w.conceptId : w.kind === "problem" ? "problem:" + w.problemId : w.kind === "unit" ? "unit:" + w.unitId : "other");
  return s.turns.filter((t) => keyOf(t.where) === key).map((t) => ({ question: t.question, blocks: t.blocks, hintLevel: t.hintLevel, gaveAnswer: t.gaveAnswer }));
}

/** "Explain this to me" on this device: the Mac's maker with an empty map and the plain lines of what is not here. */
export function explainOnDevice(model: Model, input: { place: DevicePlace; question: string | null; onDelta?: (text: string) => void; signal?: AbortSignal }): Promise<MakeOutcome> {
  return askForExplainer(model, emptyGraph(), whereOf(input.place), input.question, {
    unavailable: unavailableLines(input.place),
    ...(input.onDelta !== undefined ? { onDelta: input.onDelta } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });
}

/** Where explainers made on this device are kept (newest first, a few, to fit kv). */
export const DEVICE_EXPLAINERS_KEY = "lara.device.explainers";
export const DEVICE_EXPLAINER_PREFIX = "device-";
