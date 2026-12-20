/**
 * One place that turns a voice id and a text into a cached clip: the right speaker, the spending cap
 * on paid ones, and the cache in front of all of them.
 */
import { join } from "node:path";
import { createSpendingCap, type SpendingCap } from "./budget.ts";
import { createClipCache, type CachedClip, type ClipCache } from "./cache.ts";
import { buildCatalog, DEFAULT_FORMAT, findVoice, KEY_VARS, PAID_MODELS, parseVoiceId, type VoiceGroup } from "./catalog.ts";
import type { Clock, EnvReader, FetchLike, Runner } from "./edges.ts";
import { createOpenAiSpeaker, MissingKeyError } from "./openai.ts";
import { createOpenRouterSpeaker } from "./openrouter.ts";
import { createJoiner, type Joiner } from "./join.ts";
import { afinfoProbe } from "./probe.ts";
import { createSaySpeaker, listMacVoices, type MacVoice } from "./say.ts";
import { spokenText } from "./spoken.ts";
import type { AudioFormat, Speaker } from "./types.ts";

export class UnknownVoiceError extends Error {
  constructor(readonly voiceId: string) {
    super(`lara-rost: no voice ${JSON.stringify(voiceId)}`);
  }
}

export interface EngineOptions {
  readonly run: Runner;
  readonly fetch: FetchLike;
  readonly env: EnvReader;
  readonly clock: Clock;
  /** Holds cache/, ledger.jsonl and voice.json. */
  readonly dir: string;
  readonly runId: string;
  /** Dollars per day for paid voices. */
  readonly capUsd?: number;
  /** Told when a paid call was made but its ledger line could not be written. */
  readonly onLedgerFault?: (error: Error) => void;
  /** Waits between tries for a lock another program holds; a timer unless a test gives a fake. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Written into lock files; this process's id unless a test gives one. */
  readonly pid?: number;
  /**
   * Offer the Mac's own "say" voices. Off unless asked for (--mac-voices; voices.macVoices in lara.local.json): voices
   * come through a provider's API, and with it off "say" is never run, not even to list its voices.
   */
  readonly macVoices?: boolean;
}

export interface SpeakOptions {
  readonly speed?: number;
  readonly format?: AudioFormat;
  /** Delivery directions, for a voice that takes them; part of the cache key. */
  readonly instructions?: string;
}

export interface VoiceEngine {
  readonly cache: ClipCache;
  readonly cap: SpendingCap;
  /** Joins clips into one scene file with the same tools the Mac speaker uses. */
  readonly join: Joiner;
  catalog(): Promise<VoiceGroup[]>;
  speak(voiceId: string, text: string, options?: SpeakOptions): Promise<CachedClip & { readonly format: AudioFormat }>;
}

export async function createVoiceEngine(options: EngineOptions): Promise<VoiceEngine> {
  const probe = afinfoProbe(options.run);
  const lockEdges = {
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.pid === undefined ? {} : { pid: options.pid }),
  };
  const cache = createClipCache(join(options.dir, "cache"), { clock: options.clock, ...lockEdges });
  const cap = await createSpendingCap({
    ledgerPath: join(options.dir, "ledger.jsonl"),
    runId: options.runId,
    clock: options.clock,
    ...lockEdges,
    ...(options.capUsd === undefined ? {} : { capUsd: options.capUsd }),
    ...(options.onLedgerFault === undefined ? {} : { onLedgerFault: options.onLedgerFault }),
  });
  const say = createSaySpeaker({ run: options.run, probe });
  const paid = new Map<string, Speaker>();
  let macVoices: Promise<MacVoice[]> | undefined;

  const withMac = options.macVoices === true;

  const catalog = async () => {
    const hasKey = (variable: string) => options.env(variable) !== undefined;
    if (!withMac) return buildCatalog([], hasKey).filter((g) => g.provider !== "mac");
    macVoices ??= listMacVoices(options.run).catch((error: unknown) => {
      macVoices = undefined;
      throw error;
    });
    return buildCatalog(await macVoices, hasKey);
  };

  const speakerFor = (provider: "openai" | "openrouter", model: string): Speaker => {
    const key = `${provider}:${model}`;
    const known = paid.get(key);
    if (known !== undefined) return known;
    const m = PAID_MODELS.find((p) => p.provider === provider && p.model === model);
    if (m === undefined) throw new Error(`lara-rost: unknown model ${model}`);
    const common = { model, usdPerMillionChars: m.usdPerMillionChars, fetch: options.fetch, env: options.env, probe };
    const speaker = cap.guard(provider === "openai" ? createOpenAiSpeaker(common) : createOpenRouterSpeaker({ ...common, wordTimings: m.wordTimings }));
    paid.set(key, speaker);
    return speaker;
  };

  return {
    cache,
    cap,
    join: createJoiner({ run: options.run, probe }),
    catalog,
    async speak(id, text, speakOptions = {}) {
      // Only voices in the catalog are spoken, so no made-up model name reaches a paid service.
      const info = findVoice(await catalog(), id);
      const parsed = parseVoiceId(id);
      if (info === undefined || parsed === null) throw new UnknownVoiceError(id);
      if (!info.available && parsed.provider !== "mac") throw new MissingKeyError(KEY_VARS[parsed.provider]);
      const speaker = parsed.provider === "mac" ? say : speakerFor(parsed.provider, parsed.model);
      const format = speakOptions.format ?? DEFAULT_FORMAT[parsed.provider];
      // The last guard: whatever a caller passed, a speaker gets spoken words, never dollar signs or LaTeX.
      const request = {
        text: spokenText(text),
        voice: parsed.voice,
        format,
        ...(speakOptions.speed === undefined ? {} : { speed: speakOptions.speed }),
        ...(speakOptions.instructions === undefined ? {} : { instructions: speakOptions.instructions }),
      };
      return { ...(await cache.speak(speaker, request)), format };
    },
  };
}
