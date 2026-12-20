/**
 * The real narration: lara-rost's own engine, so its catalog (only its voices are spoken), its daily spending cap and its
 * clip cache all hold. Made only when a person asks for a voice on the command line; never in a test.
 */
import { KEY_VARS, PAID_MODELS, parseVoiceId } from "../apps/lara-rost/src/catalog.ts";
import { bunFetch, bunRunner, processEnv, systemClock } from "../apps/lara-rost/src/edges.ts";
import { createVoiceEngine } from "../apps/lara-rost/src/engine.ts";
import { estimateUsd } from "../apps/lara-rost/src/prices.ts";
import { spokenText } from "../apps/lara-rost/src/spoken.ts";
import type { AudioExt, Narrator } from "./narration.ts";

/** The owner's voice. */
export const OWNER_VOICE = "openrouter:hexgrad/kokoro-82m:af_heart";

/** Dollars per million characters for a voice, from lara-rost's own catalog; null for a voice with no known price. */
export function pricePerMillion(voiceId: string): number | null {
  const parsed = parseVoiceId(voiceId);
  if (parsed === null || parsed.provider === "mac") return null;
  return PAID_MODELS.find((m) => m.provider === parsed.provider && m.model === parsed.model)?.usdPerMillionChars ?? null;
}

/** What a voice is sent for these sentences: their spoken words (lara-rost's spokenText), counted. */
export function charactersSent(sentences: readonly string[]): number {
  return sentences.reduce((n, s) => n + spokenText(s).length, 0);
}

export function expectedUsd(sentences: readonly string[], voiceId: string): number | null {
  const per = pricePerMillion(voiceId);
  return per === null ? null : estimateUsd(charactersSent(sentences), per);
}

/** The environment variable a voice's provider needs, or null for a voice that needs none (or one lara-rost does not know). */
export function keyVariableOf(voiceId: string): string | null {
  const parsed = parseVoiceId(voiceId);
  return parsed === null || parsed.provider === "mac" ? null : KEY_VARS[parsed.provider];
}

/** Whether that variable is set in the environment now; the value is never read out. */
export function keyIsSet(variable: string | null): boolean {
  return variable === null || processEnv(variable) !== undefined;
}

export async function rostNarrator(voiceId: string, dir: string, capUsd: number): Promise<Narrator> {
  const engine = await createVoiceEngine({ run: bunRunner, fetch: bunFetch, env: processEnv, clock: systemClock, dir, runId: "tutorials-" + systemClock().toISOString(), capUsd, onLedgerFault: (e) => console.error(e.message) });
  return {
    voice: voiceId,
    async speak(sentence) {
      const made = await engine.speak(voiceId, sentence);
      return { audio: made.clip.audio, ms: Math.round(made.clip.seconds * 1000), ext: made.format as AudioExt };
    },
    async join(clips) {
      const ext = clips[0]?.ext ?? "mp3";
      const j = await engine.join(clips.map((c) => c.audio), ext);
      return { audio: j.audio, ext, ms: Math.round(j.seconds * 1000), partMs: j.partSeconds.map((s) => Math.round(s * 1000)) };
    },
  };
}
