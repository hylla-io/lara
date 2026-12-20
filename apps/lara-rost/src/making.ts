/**
 * Making a scene's narration with a voice model, in the open: plan prices every voice for these sentences and says
 * where the text goes; checkMake lets a make go ahead only with the estimate the person saw, a key and room under the
 * day's cap; makeNarration makes the clips (reusing cached ones), joins them, and writes a receipt to the ledger.
 * plan, checkMake and buildReceipt are pure; makeNarration takes its edges as arguments.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ledgerLockPath } from "./budget.ts";
import { cacheKey, type CachedClip } from "./cache.ts";
import { accentName, DEFAULT_FORMAT, EXPLAINER_CHARS, KEY_VARS, keyNeed, modelName, parseVoiceId, type ProviderId, type VoiceGroup, voiceLabel } from "./catalog.ts";
import type { Clock } from "./edges.ts";
import type { SpeakOptions } from "./engine.ts";
import type { Joiner } from "./join.ts";
import { systemLockEdges, withLock } from "./lock.ts";
import { marksFromParts, type Narration, type NarratedClip } from "./narrate.ts";
import { estimateUsd, priceFor, type PriceBasis, type PriceTable } from "./prices.ts";
import { spokenText } from "./spoken.ts";
import type { AudioFormat } from "./types.ts";

export const MAX_SENTENCES = 60;
export const MAX_SENTENCE_CHARS = 600;
export const MAX_TOTAL_CHARS = 8000;

/** Where a provider's voice sends the text, in plain words. */
export const WHERE: Readonly<Record<ProviderId, string>> = {
  mac: "Nothing leaves this Mac: its own say program makes the sound.",
  openai: "The text is sent to OpenAI (api.openai.com).",
  openrouter: "The text is sent to OpenRouter (openrouter.ai), which passes it only to Together.",
};

export interface PlanRow {
  readonly voice: string;
  readonly provider: ProviderId;
  /** null for the Mac's own voices. */
  readonly model: string | null;
  readonly modelLabel: string;
  /** The model as a person reads it: "Kokoro", "Qwen3 TTS", "OpenAI", "Mac voice". */
  readonly modelName: string;
  readonly voiceName: string;
  readonly language: string;
  /** The accent in words: "US English", "UK English". */
  readonly accent: string;
  readonly where: string;
  /** Characters this narration would send; 0 for the Mac, which sends nothing. */
  readonly characters: number;
  readonly price: PriceBasis | null;
  /** The cost of this narration, rounded up to four decimals; 0 when free or all cached. */
  readonly estimateUsd: number;
  readonly cachedSentences: number;
  readonly cachedCharacters: number;
  /** The NAME of the environment variable this voice needs, or null for the Mac. */
  readonly keyVariable: string | null;
  readonly keySet: boolean;
  /** True when it can be made now: the Mac, or a paid voice whose key is set. */
  readonly available: boolean;
  readonly free: boolean;
}

export interface NarrationPlan {
  /** The captions, as given. */
  readonly sentences: readonly string[];
  /** What a voice is sent for each caption (spokenText): the characters, the price and the cache keys are for these. */
  readonly spoken: readonly string[];
  readonly characters: number;
  readonly speed: number;
  readonly rows: readonly PlanRow[];
}

export interface PlanInput {
  readonly sentences: readonly string[];
  readonly groups: readonly VoiceGroup[];
  readonly prices: PriceTable;
  /** Cache keys that already have a clip. */
  readonly cachedKeys: ReadonlySet<string>;
  readonly speed?: number;
}

/** Trimmed sentences, or an error that says what is wrong with them. */
export function cleanSentences(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("give at least one sentence");
  if (value.length > MAX_SENTENCES) throw new Error(`at most ${MAX_SENTENCES} sentences`);
  const out = value.map((s) => (typeof s === "string" ? s.trim() : ""));
  if (out.some((s) => s === "")) throw new Error("every sentence needs words");
  if (out.some((s) => s.length > MAX_SENTENCE_CHARS)) throw new Error(`a sentence may have at most ${MAX_SENTENCE_CHARS} characters`);
  if (out.reduce((n, s) => n + s.length, 0) > MAX_TOTAL_CHARS) throw new Error(`at most ${MAX_TOTAL_CHARS} characters in all`);
  return out;
}

/** The cache key a caption's clip has for a voice: the key of its spoken words, the same one the engine and its cache use. */
export function clipKeyFor(voice: string, caption: string, speed = 1): string | null {
  const parsed = parseVoiceId(voice);
  if (parsed === null) return null;
  const speakerId = parsed.provider === "mac" ? "mac" : `${parsed.provider}:${parsed.model}`;
  const format: AudioFormat = DEFAULT_FORMAT[parsed.provider];
  return cacheKey(speakerId, { text: spokenText(caption), voice: parsed.voice, format, ...(speed === 1 ? {} : { speed }) });
}

/** Every voice in the catalogue, priced for these sentences. */
export function plan(input: PlanInput): NarrationPlan {
  const sentences = cleanSentences(input.sentences);
  const speed = input.speed ?? 1;
  const spoken = sentences.map(spokenText);
  const characters = spoken.reduce((n, s) => n + s.length, 0);
  const rows: PlanRow[] = [];
  for (const g of input.groups) {
    for (const v of g.voices) {
      let cachedSentences = 0;
      let cachedCharacters = 0;
      for (const s of spoken) {
        const key = clipKeyFor(v.id, s, speed);
        if (key !== null && input.cachedKeys.has(key)) {
          cachedSentences += 1;
          cachedCharacters += s.length;
        }
      }
      const free = v.provider === "mac";
      const price = priceFor(input.prices, v.provider, v.model);
      const toSend = characters - cachedCharacters;
      const keyVariable = v.provider === "mac" ? null : KEY_VARS[v.provider];
      rows.push({
        voice: v.id,
        provider: v.provider,
        model: v.model,
        modelLabel: v.modelLabel,
        modelName: modelName(v.provider, v.model),
        // The name a person reads ("Heart"); the id stays in voice.
        voiceName: voiceLabel(v.id),
        language: v.language,
        accent: accentName(v.language),
        where: WHERE[v.provider],
        characters: free ? 0 : toSend,
        price,
        // A paid voice with no price on record is priced at no less than its catalogue's cautious figure.
        estimateUsd: free ? 0 : estimateUsd(toSend, price?.usdPerMillionChars ?? (v.usdPerExplainer * 1_000_000) / EXPLAINER_CHARS),
        cachedSentences,
        cachedCharacters,
        keyVariable,
        keySet: keyVariable === null || g.available,
        available: free || g.available,
        free,
      });
    }
  }
  return { sentences, spoken, characters, speed, rows };
}

export interface Confirm {
  /** The estimate the person saw on the button they pressed, in dollars. */
  readonly estimateUsd: number;
}

export type MakeRefusal =
  | { readonly ok: false; readonly reason: "unknown-voice"; readonly message: string }
  | { readonly ok: false; readonly reason: "missing-key"; readonly message: string; readonly variable: string }
  | { readonly ok: false; readonly reason: "needs-confirm" | "estimate-changed"; readonly message: string; readonly estimateUsd: number }
  | { readonly ok: false; readonly reason: "cap"; readonly message: string; readonly estimateUsd: number; readonly spentUsd: number; readonly capUsd: number };

export type MakeCheck = { readonly ok: true; readonly row: PlanRow } | MakeRefusal;

/**
 * Whether a make may go ahead, judged against a plan made just now. The Mac's voices are free and need no confirm.
 * A paid voice needs its key, a confirm carrying exactly the estimate the plan gives now, and room under the cap.
 */
export function checkMake(fresh: NarrationPlan, voice: string, confirm: Confirm | undefined, spentUsd: number, capUsd: number): MakeCheck {
  const row = fresh.rows.find((r) => r.voice === voice);
  if (row === undefined) return { ok: false, reason: "unknown-voice", message: `no voice ${JSON.stringify(voice)}` };
  if (row.free) return { ok: true, row };
  if (!row.keySet && row.keyVariable !== null) {
    return { ok: false, reason: "missing-key", variable: row.keyVariable, message: keyNeed(row.provider as Exclude<ProviderId, "mac">).replace("Needs", "this voice needs") };
  }
  const now = row.estimateUsd.toFixed(4);
  if (confirm === undefined || !Number.isFinite(confirm.estimateUsd)) {
    return { ok: false, reason: "needs-confirm", estimateUsd: row.estimateUsd, message: `this voice costs about $${now}: confirm with that estimate` };
  }
  if (confirm.estimateUsd.toFixed(4) !== now) {
    return {
      ok: false,
      reason: "estimate-changed",
      estimateUsd: row.estimateUsd,
      message: `the estimate changed from $${confirm.estimateUsd.toFixed(4)} to $${now}; nothing was made: look again and confirm the new figure`,
    };
  }
  if (spentUsd + row.estimateUsd > capUsd) {
    return {
      ok: false,
      reason: "cap",
      estimateUsd: row.estimateUsd,
      spentUsd,
      capUsd,
      message: `refused: today's spending is $${spentUsd.toFixed(4)} of the $${capUsd.toFixed(2)} daily cap and this needs about $${now}`,
    };
  }
  return { ok: true, row };
}

/** One sentence's outcome while making. */
export interface ClipOutcome {
  readonly sentence: number;
  readonly characters: number;
  readonly fromCache: boolean;
  readonly seconds: number;
}

export interface Receipt {
  readonly id: string;
  readonly at: string;
  readonly voice: string;
  readonly provider: ProviderId;
  readonly model: string | null;
  readonly where: string;
  readonly sentences: number;
  /** Characters really sent to the provider: those of the clips made, not reused; 0 for the Mac. */
  readonly charactersSent: number;
  readonly clipsMade: number;
  readonly clipsReused: number;
  readonly secondsOfAudio: number;
  /** The estimate the person confirmed. */
  readonly estimateShownUsd: number;
  readonly chargedUsd: number;
  /** "provider" when the provider reported the charge; "estimate" when it did not, and chargedUsd is the estimate. */
  readonly chargedBasis: "provider" | "estimate" | "free";
  readonly price: PriceBasis | null;
  readonly note: string;
}

export function buildReceipt(input: {
  readonly id: string;
  readonly at: string;
  readonly row: PlanRow;
  readonly outcomes: readonly ClipOutcome[];
  readonly secondsOfAudio: number;
  /** The charge the provider reported, in dollars; null when it reported none (OpenAI and OpenRouter speech do not). */
  readonly reportedUsd: number | null;
}): Receipt {
  const { row } = input;
  const made = input.outcomes.filter((o) => !o.fromCache);
  const sent = row.free ? 0 : made.reduce((n, o) => n + o.characters, 0);
  const estimate = row.free ? 0 : estimateUsd(sent, row.price?.usdPerMillionChars ?? 0);
  const chargedBasis = row.free ? "free" : input.reportedUsd === null ? "estimate" : "provider";
  const note = row.free
    ? "Free: made on this Mac; nothing left it."
    : input.reportedUsd === null
      ? "The provider reports no charge for speech, so this is the estimate for the clips made, at the price shown."
      : "As reported by the provider.";
  return {
    id: input.id,
    at: input.at,
    voice: row.voice,
    provider: row.provider,
    model: row.model,
    where: row.where,
    sentences: input.outcomes.length,
    charactersSent: sent,
    clipsMade: made.length,
    clipsReused: input.outcomes.length - made.length,
    secondsOfAudio: Math.round(input.secondsOfAudio * 1000) / 1000,
    estimateShownUsd: row.estimateUsd,
    chargedUsd: row.free ? 0 : (input.reportedUsd ?? estimate),
    chargedBasis,
    price: row.price,
    note,
  };
}

/** What makeNarration needs from the world. */
export interface MakeDeps {
  /** The voice engine's speak: cached, capped. */
  readonly speak: (voice: string, text: string, options?: SpeakOptions) => Promise<CachedClip & { readonly format: AudioFormat }>;
  readonly join: Joiner;
  /** The clip cache folder; the joined scene file is written here too, named by its hash. */
  readonly cacheDir: string;
  /** This narration's own folder: narration.json and receipt.json. */
  readonly outDir: string;
  readonly ledgerPath: string;
  readonly clock: Clock;
  readonly onProgress?: (outcome: ClipOutcome, of: number) => void;
}

export interface Made {
  readonly narration: Narration;
  readonly receipt: Receipt;
}

function sha256(bytes: Uint8Array): string {
  const h = new Bun.CryptoHasher("sha256");
  h.update(bytes);
  return h.digest("hex");
}

/** Appends the receipt to the ledger under its lock, as a line the cap's reader skips: it adds no spending. */
export async function writeReceipt(ledgerPath: string, receipt: Receipt, clock: Clock): Promise<void> {
  const edges = systemLockEdges();
  await mkdir(dirname(ledgerPath), { recursive: true, mode: 0o700 });
  await withLock(ledgerLockPath(ledgerPath), { clock, sleep: edges.sleep, pid: edges.pid, staleMs: 15_000 }, async () => {
    await writeFile(ledgerPath, JSON.stringify({ receipt }) + "\n", { flag: "a", mode: 0o600 });
  });
}

/**
 * Makes one clip per sentence, in order, from its spoken words (spokenText), joins them into one scene file, and writes
 * narration, receipt and ledger line. Each clip's text is the words the voice said.
 */
export async function makeNarration(input: { readonly id: string; readonly row: PlanRow; readonly sentences: readonly string[]; readonly speed: number }, deps: MakeDeps): Promise<Made> {
  const outcomes: ClipOutcome[] = [];
  const clips: NarratedClip[] = [];
  const audio: Uint8Array[] = [];
  let format: AudioFormat | undefined;
  for (const [i, text] of input.sentences.map(spokenText).entries()) {
    const made = await deps.speak(input.row.voice, text, input.speed === 1 ? {} : { speed: input.speed });
    format = made.format;
    audio.push(made.clip.audio);
    clips.push({
      sentence: i,
      text,
      file: made.fileName,
      mediaType: made.clip.mediaType,
      seconds: made.clip.seconds,
      bytes: made.clip.audio.length,
      ...(made.clip.words === undefined || made.clip.words.length === 0 ? {} : { words: made.clip.words }),
    });
    const outcome: ClipOutcome = { sentence: i, characters: text.length, fromCache: made.fromCache, seconds: made.clip.seconds };
    outcomes.push(outcome);
    deps.onProgress?.(outcome, input.sentences.length);
  }
  if (format === undefined) throw new Error("lara-rost: no sentences to make");
  const joined = await deps.join(audio, format);
  const src = `${sha256(joined.audio)}.${format}`;
  await mkdir(deps.cacheDir, { recursive: true, mode: 0o700 });
  await writeFile(join(deps.cacheDir, src), joined.audio, { mode: 0o600 });
  const marks = marksFromParts(joined.partSeconds, clips.map((c) => c.words));
  const narration: Narration = { voice: input.row.voice, audio: { src, marks, duration: joined.seconds }, clips, marks, seconds: joined.seconds };
  const receipt = buildReceipt({ id: input.id, at: deps.clock().toISOString(), row: input.row, outcomes, secondsOfAudio: joined.seconds, reportedUsd: null });
  await mkdir(deps.outDir, { recursive: true, mode: 0o700 });
  await writeFile(join(deps.outDir, "narration.json"), JSON.stringify(narration, null, 2) + "\n", { mode: 0o600 });
  await writeFile(join(deps.outDir, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
  await writeReceipt(deps.ledgerPath, receipt, deps.clock);
  return { narration, receipt };
}
