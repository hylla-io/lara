/**
 * "Tell the agent" about a hand: the person says what looks wrong in plain words ("the a is too
 * round, more space between words"), and an agent answers only in handstil's closed vocabulary of
 * tweaks (TWEAK_SCHEMA: a letter or the whole hand, a named direction, -3 to 3 small steps). The
 * reply is checked against the hand by handstil's own checkTweaks, with one repair round; nothing
 * is applied here: the page shows a before and after and applies what the person keeps, with undo.
 * The answer says what the call cost, counted from the model's own usage.
 *
 * Mounted by one line in the hand routes (see the report of this change): POST /api/hand/tweak.
 */
import type { Model } from "blicka";
import { checkTweaks, describeHand, glyphsFor, type Hand, HAND_TWEAKS, GLYPH_TWEAKS, type Tweak, TWEAK_SCHEMA, TWEAK_WORDS } from "handstil";
import { isRecord } from "lara-delat";
import { isModelError } from "uttag";
import { AgentReplyError, askChecked, type Checked } from "./agent-call.ts";
import { checkedHand, HandInputError, HandTooLargeError } from "./hand.ts";

export const API_HAND_TWEAK = "/api/hand/tweak";
export const TWEAK_TAG = "lara-hand-tweak";
export const MAX_TWEAK_SAY = 1000;
export const MAX_TWEAK_EXPLAIN = 600;

export interface TweakCost {
  readonly usd: number | null;
  readonly calls: number;
  readonly unknownCalls: number;
  readonly kind: "reported" | "list-price-subscription";
}

export interface TweakAnswer {
  readonly tweaks: readonly Tweak[];
  readonly explain: string;
  readonly cost: TweakCost;
}

export const TWEAK_SYSTEM = [
  "You help a person tune a handwriting font made from their own writing.",
  "They say in plain words what looks wrong. You answer only with tweaks from a fixed list, each a small step, in the given JSON schema.",
  "Use the fewest tweaks that do what they ask. Never invent a letter the hand does not have.",
].join(" ");

const list = (names: readonly string[]): string => names.map((n) => "- " + n + ": " + TWEAK_WORDS[n as keyof typeof TWEAK_WORDS].about + " (positive: " + TWEAK_WORDS[n as keyof typeof TWEAK_WORDS].up + "; negative: " + TWEAK_WORDS[n as keyof typeof TWEAK_WORDS].down + ")").join("\n");

/** The task: the hand in brief, the tweak list, the letter in view if any, and the person's words. */
export function tweakTask(hand: Hand, say: string, glyph: string | null): string {
  const d = describeHand(hand);
  const brief = { settings: { slant: hand.settings.slant, size: hand.settings.size, letterGap: hand.settings.letterGap, wordGap: hand.settings.wordGap, baselineWander: hand.settings.baselineWander, jitterScale: hand.settings.jitterScale }, letters: d.glyphs.map((g) => g.key).slice(0, 400) };
  return [
    "The hand, in brief (lengths in em):",
    JSON.stringify(brief),
    "",
    "Tweaks for one letter (give its key in glyph, exactly as listed in letters):",
    list(GLYPH_TWEAKS),
    "Tweaks for the whole hand (give glyph null):",
    list(HAND_TWEAKS),
    "steps is a whole number from -3 to 3, never 0: 1 is a small step, 3 a big one. At most 8 tweaks.",
    glyph !== null ? "The person is looking at the letter " + JSON.stringify(glyph) + "; a tweak without a named letter most likely means this one." : "",
    "",
    "What the person said:",
    JSON.stringify(say),
    "",
    "explain: one or two short, plain sentences saying what you changed.",
  ].join("\n");
}

/** The reply as tweaks this hand takes, or its problems for the repair round. */
export function checkTweakReply(reply: unknown, hand: Hand): Checked<{ tweaks: Tweak[]; explain: string }> {
  if (!isRecord(reply) || !Array.isArray(reply.tweaks) || typeof reply.explain !== "string") return { ok: false, problems: ["the reply must be an object with a tweaks list and an explain text"] };
  const problems = checkTweaks(hand, reply.tweaks);
  if (problems.length > 0) return { ok: false, problems };
  const tweaks = (reply.tweaks as Record<string, unknown>[]).map((t): Tweak => ({ glyph: typeof t.glyph === "string" ? glyphsFor(hand, t.glyph)!.key : null, tweak: t.tweak as Tweak["tweak"], steps: t.steps as number }));
  return { ok: true, value: { tweaks, explain: reply.explain.replace(/\s+/g, " ").trim().slice(0, MAX_TWEAK_EXPLAIN) } };
}

/** Asks the model, counting what its calls cost from their reported usage. */
export async function tweakHand(model: Model, input: { hand: Hand; say: string; glyph: string | null; kind?: TweakCost["kind"] }): Promise<TweakAnswer> {
  let calls = 0;
  let unknown = 0;
  let usd = 0;
  const counted: Model = {
    async complete(request) {
      const reply = await model.complete(request);
      calls++;
      if (typeof reply.usage.costUsd === "number" && Number.isFinite(reply.usage.costUsd)) usd += reply.usage.costUsd;
      else unknown++;
      return reply;
    },
  };
  const value = await askChecked({
    model: counted,
    system: TWEAK_SYSTEM,
    first: { role: "user", parts: [{ type: "text", text: tweakTask(input.hand, input.say, input.glyph) }] },
    schema: TWEAK_SCHEMA,
    name: "handstil_tweaks",
    tag: TWEAK_TAG,
    maxOutputTokens: 1200,
    check: (reply) => checkTweakReply(reply, input.hand),
  });
  return { ...value, cost: { usd: unknown === calls ? null : usd, calls, unknownCalls: unknown, kind: input.kind ?? "reported" } };
}

export interface HandTweakDeps {
  /** The agent harness: ready with a model, or not, with why. */
  readonly agent: () => { readonly ready: true; readonly model: Model; readonly kind?: TweakCost["kind"] } | { readonly ready: false; readonly why: string };
  readonly log: (line: string) => void;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

/** POST /api/hand/tweak: { say, hand, glyph? } → { tweaks, explain, cost }. Null for any other path. */
export function createHandTweakApi(deps: HandTweakDeps): { post(path: string, raw: string): Promise<Response | null> } {
  return {
    async post(path, raw) {
      if (path !== API_HAND_TWEAK) return null;
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return problem(400, "bad-request", "the body is not JSON");
      }
      if (!isRecord(body) || typeof body.say !== "string" || body.say.trim() === "" || body.say.length > MAX_TWEAK_SAY) return problem(400, "bad-request", "say must be text of 1 to " + MAX_TWEAK_SAY + " characters");
      if (body.glyph !== undefined && body.glyph !== null && (typeof body.glyph !== "string" || body.glyph.length > 32)) return problem(400, "bad-request", "glyph must be a letter's key");
      let hand: Hand;
      try {
        hand = checkedHand(body.hand).hand;
      } catch (e) {
        if (e instanceof HandInputError) return problem(422, "bad-hand", e.message);
        if (e instanceof HandTooLargeError) return problem(413, "too-large", e.message);
        throw e;
      }
      const a = deps.agent();
      if (!a.ready) return problem(503, "no-agent", "the agent is not set up: " + a.why);
      const glyph = typeof body.glyph === "string" && glyphsFor(hand, body.glyph) ? body.glyph : null;
      try {
        return json(200, await tweakHand(a.model, { hand, say: body.say, glyph, ...(a.kind ? { kind: a.kind } : {}) }));
      } catch (e) {
        if (isModelError(e, "refused-by-limits")) return problem(402, "limit", "this would pass the spending cap for today");
        if (e instanceof AgentReplyError || isModelError(e)) {
          deps.log("lara-server: a hand tweak failed (" + (isModelError(e) ? e.kind : "malformed") + ")");
          return problem(502, "reader-failed", "the agent could not do this; try again");
        }
        throw e;
      }
    },
  };
}
