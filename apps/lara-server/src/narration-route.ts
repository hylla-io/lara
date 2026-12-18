/**
 * Narration for Explainers under this server's own origin. CONTRACT.md, "Narration".
 *
 * lara-rost's narration API is mounted as it is (GET /api/voices, POST /api/narration/plan, sample and make,
 * GET /api/narration/<id>, GET /api/narration/clip/<file> with one byte range honoured), over the folder
 * <data>/rost: the chosen voice, the clip cache, the ledger and the day's cap are the ones lara-rost's own pages use.
 * Three requests are added for the Explainers page:
 *   POST /api/explainer-voice         { sentences } -> the chosen voice; its narration of these sentences when one is
 *                                     made, else its price for them and where the captions go
 *   POST /api/explainer-voice/voices  { sentences } -> the voices that can be used now, each priced for these
 *                                     sentences and for a short sample, with the chips that sort them
 *   POST /api/explainer-voice/choose  { voice } -> keeps the choice in <data>/rost/voice.json
 * The key is read from the environment at each call, never kept. Without it the first answers setUp false with a
 * plain line, and nothing is run or sent. The engine is made at the first request that needs it.
 * Host and Origin are checked by the server before a request reaches here.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type Clock,
  cleanSentences,
  clipKeyFor,
  createNarrationApi,
  type EnvReader,
  FILTERS,
  filterKeys,
  KEY_VARS,
  MAX_API_BODY_BYTES,
  type NarrationPlan,
  parseVoiceId,
  type PlanRow,
  type ProviderId,
  readChoice,
  recommendedVoices,
  SAMPLE_TEXT,
  spokenText,
  type VoiceEngine,
  writeChoice,
} from "lara-rost";

export const API_EXPLAINER_VOICE = "/api/explainer-voice";
export const API_EXPLAINER_VOICES = "/api/explainer-voice/voices";
export const API_EXPLAINER_CHOOSE = "/api/explainer-voice/choose";
/** Where the joined scene files and clips are served; a narration's file names are joined to it. */
export const CLIP_BASE = "/api/narration/clip/";
/** The developer's voice, used until another is chosen. */
export const DEFAULT_VOICE = "openrouter:hexgrad/kokoro-82m:af_heart";
export const NOT_SET_UP = "Voice is not set up on this computer yet.";
/** The recommended voices the chooser shows on open. */
export const RECOMMENDED_SHOWN = 5;

/** Where a voice sends the captions, in plain words. */
export const CAPTIONS_GO: Readonly<Record<ProviderId, string>> = {
  mac: "Nothing leaves this Mac: its own voice reads the captions.",
  openai: "The captions are sent to OpenAI.",
  openrouter: "The captions are sent to OpenRouter, which passes them only to Together.",
};

const LANGUAGE_WORDS: Readonly<Record<string, string>> = { en: "English", en_US: "American English", en_GB: "British English", en_AU: "Australian English", en_IE: "Irish English" };
const languageWords = (code: string): string => LANGUAGE_WORDS[code.replace("-", "_")] ?? code;

export const isNarrationPath = (path: string): boolean =>
  path === API_EXPLAINER_VOICE || path.startsWith(API_EXPLAINER_VOICE + "/") || path.startsWith("/api/voices") || path.startsWith("/api/narration") || path.startsWith("/api/prices");

/** A made narration as the page plays it: paj's withNarration reads audio and clips. */
export interface NarrationWire {
  readonly id: string;
  readonly audio: { readonly src: string; readonly marks: readonly unknown[]; readonly duration: number };
  readonly clips: readonly { readonly sentence: number; readonly text: string; readonly file: string; readonly seconds: number }[];
}

export interface VoiceName {
  readonly id: string;
  readonly name: string;
}

export type ExplainerVoice =
  | { readonly setUp: false; readonly voice: VoiceName; readonly message: string }
  | { readonly setUp: true; readonly voice: VoiceName; readonly narration: NarrationWire | null; readonly estimateUsd: number; readonly where: string };

export interface VoiceRow {
  readonly voice: string;
  readonly name: string;
  /** One plain line: the price for these sentences, the accent and where it runs. */
  readonly about: string;
  /** The chips it answers to besides All, space-separated. */
  readonly filter: string;
  readonly sceneUsd: number;
  readonly sampleUsd: number;
}

export interface VoiceList {
  readonly chosen: string;
  readonly sampleText: string;
  /** The chosen voice first (when it can be used now), then the rest in the catalogue's order. */
  readonly rows: readonly VoiceRow[];
  /** The chips with at least one voice besides the chosen one; the first is on when the chooser opens. */
  readonly chips: readonly { readonly key: string; readonly label: string; readonly count: number }[];
}

export interface NarrationRouteDeps {
  /** <data>/rost: voice.json, cache/, narrations/ and ledger.jsonl. */
  readonly dir: string;
  /** Made once, at the first request that needs it. */
  readonly engine: () => Promise<VoiceEngine>;
  /** Read at each call. */
  readonly env: EnvReader;
  readonly clock: Clock;
  readonly log: (line: string) => void;
  /** A new narration's id; random unless a test gives one. */
  readonly newId?: () => string;
}

const HEADERS = { "Cache-Control": "no-store", "Content-Type": "application/json" };
const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: HEADERS });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

const NARRATION_ID = /^[a-z0-9][a-z0-9-]{7,63}$/;

/** "free", or dollars with no trailing zeros, as the page writes prices ("$0.0012", "$0.001"). */
export function priceWords(usd: number): string {
  if (!(usd > 0)) return "free";
  const fixed = Math.max(usd, 0.0001).toFixed(4).replace(/0+$/, "");
  return "$" + (fixed.endsWith(".") ? fixed + "00" : fixed);
}

const nameOf = (voice: string): string => parseVoiceId(voice)?.voice ?? voice;

/** The handler: a Response for every path isNarrationPath names. */
export function createNarrationRoute(deps: NarrationRouteDeps): (request: Request) => Promise<Response> {
  const settingsPath = join(deps.dir, "voice.json");
  const narrationsDir = join(deps.dir, "narrations");
  const cacheDir = join(deps.dir, "cache");
  let made: Promise<{ engine: VoiceEngine; api: (request: Request) => Promise<Response | null> }> | null = null;

  const ready = () => {
    made ??= deps.engine().then((engine) => ({
      engine,
      api: createNarrationApi({
        engine,
        dataDir: deps.dir,
        // The server checked Host and, for writes, Origin before this handler.
        check: { host: () => true, origin: () => true },
        clock: deps.clock,
        chosenVoice: async () => (await readChoice(settingsPath))?.voice ?? DEFAULT_VOICE,
        ...(deps.newId === undefined ? {} : { newId: deps.newId }),
      }),
    }));
    made.catch(() => (made = null));
    return made;
  };

  const choice = async (): Promise<{ voice: string; speed: number }> => {
    const kept = await readChoice(settingsPath);
    return { voice: kept?.voice ?? DEFAULT_VOICE, speed: kept?.speed ?? 1 };
  };

  /** True when the voice needs no key, or its key is in the environment now. */
  const keyPresent = (voice: string): boolean => {
    const parsed = parseVoiceId(voice);
    if (parsed === null) return false;
    if (parsed.provider === "mac") return true;
    return (deps.env(KEY_VARS[parsed.provider]) ?? "") !== "";
  };

  /** Every voice priced for these sentences, through the mounted API, so the price is the one make checks. */
  const planFor = async (sentences: readonly string[], speed: number): Promise<NarrationPlan> => {
    const { api } = await ready();
    const response = await api(
      new Request("http://lara.local/api/narration/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sentences, speed }) }),
    );
    if (response === null || !response.ok) throw new Error("the plan failed: " + (response === null ? "no answer" : response.status));
    return (await response.json()) as NarrationPlan;
  };

  /** The newest made narration of these sentences in this voice and speed whose joined file is still kept. */
  const findNarration = async (voice: string, sentences: readonly string[], speed: number): Promise<NarrationWire | null> => {
    let names: string[];
    try {
      names = await readdir(narrationsDir);
    } catch {
      return null;
    }
    // A narration is reused only when it said these sentences' spoken words: one made from a caption's dollar signs, or
    // from other wording, is not.
    const spoken = sentences.map(spokenText);
    const keys = sentences.map((s) => clipKeyFor(voice, s, speed));
    for (const id of names.filter((n) => NARRATION_ID.test(n)).sort().reverse()) {
      let n: { voice?: unknown; audio?: { src?: unknown; marks?: unknown; duration?: unknown }; clips?: unknown };
      try {
        n = JSON.parse(await readFile(join(narrationsDir, id, "narration.json"), "utf8")) as typeof n;
      } catch {
        continue;
      }
      if (n.voice !== voice || !Array.isArray(n.clips) || n.clips.length !== sentences.length) continue;
      const clips = n.clips as { sentence?: unknown; text?: unknown; file?: unknown; seconds?: unknown }[];
      const fits = clips.every(
        (c, i) => c.sentence === i && c.text === spoken[i] && typeof c.file === "string" && keys[i] !== null && c.file.startsWith(keys[i] + ".") && typeof c.seconds === "number",
      );
      const audio = n.audio;
      if (!fits || audio === undefined || typeof audio.src !== "string" || !/^[0-9a-f]{64}\.\w+$/.test(audio.src) || !Array.isArray(audio.marks) || typeof audio.duration !== "number") continue;
      if (!(await Bun.file(join(cacheDir, audio.src)).exists())) continue;
      return {
        id,
        audio: { src: audio.src, marks: audio.marks as unknown[], duration: audio.duration },
        clips: clips.map((c) => ({ sentence: c.sentence as number, text: c.text as string, file: c.file as string, seconds: c.seconds as number })),
      };
    }
    return null;
  };

  const status = async (sentences: string[]): Promise<Response> => {
    const { voice: id, speed } = await choice();
    const voice = { id, name: nameOf(id) };
    const parsed = parseVoiceId(id);
    const found = parsed === null ? null : await findNarration(id, sentences, speed);
    // A narration already made plays from this Mac: it needs no key and sends nothing.
    if (found !== null) return json(200, { setUp: true, voice, narration: found, estimateUsd: 0, where: CAPTIONS_GO[parsed!.provider] } satisfies ExplainerVoice);
    if (parsed === null || !keyPresent(id)) return json(200, { setUp: false, voice, message: NOT_SET_UP } satisfies ExplainerVoice);
    let row: PlanRow | undefined;
    try {
      row = (await planFor(sentences, speed)).rows.find((r) => r.voice === id);
    } catch (e) {
      deps.log("lara-server: the voices could not be listed: " + (e as Error).message);
      row = undefined;
    }
    if (row === undefined || !row.available) return json(200, { setUp: false, voice, message: NOT_SET_UP } satisfies ExplainerVoice);
    return json(200, { setUp: true, voice, narration: null, estimateUsd: row.estimateUsd, where: CAPTIONS_GO[row.provider] } satisfies ExplainerVoice);
  };

  const voices = async (sentences: string[]): Promise<Response> => {
    const { voice: chosen, speed } = await choice();
    const { engine } = await ready();
    const [scene, sample, groups] = await Promise.all([planFor(sentences, speed), planFor([SAMPLE_TEXT], speed), engine.catalog()]);
    const recommended = new Set(
      recommendedVoices(groups)
        .slice(0, RECOMMENDED_SHOWN)
        .map((r) => r.voice.id),
    );
    const sampleUsd = new Map(sample.rows.map((r) => [r.voice, r.estimateUsd]));
    const usable = scene.rows.filter((r) => r.available && keyPresent(r.voice));
    const rows: VoiceRow[] = [...usable.filter((r) => r.voice === chosen), ...usable.filter((r) => r.voice !== chosen)].map((r) => ({
      voice: r.voice,
      name: r.voiceName,
      // The price first, so a narrow screen never cuts it.
      about: priceWords(r.estimateUsd) + " · " + languageWords(r.language) + " · " + (r.provider === "mac" ? "this Mac" : r.modelLabel.split(",")[0]!),
      filter: filterKeys(r.provider, r.language, recommended.has(r.voice)),
      sceneUsd: r.estimateUsd,
      sampleUsd: sampleUsd.get(r.voice) ?? 0,
    }));
    const others = rows.filter((r) => r.voice !== chosen);
    const chips = FILTERS.map((f) => ({
      key: f.key,
      label: f.label,
      count: others.filter((r) => f.key === "all" || (" " + r.filter + " ").includes(" " + f.key + " ")).length,
    })).filter((c) => c.count > 0);
    return json(200, { chosen, sampleText: SAMPLE_TEXT, rows, chips } satisfies VoiceList);
  };

  const choose = async (body: Record<string, unknown>): Promise<Response> => {
    const voice = body.voice;
    if (typeof voice !== "string" || voice.length > 200 || parseVoiceId(voice) === null) return refuse(400, "bad-request", "voice must be a voice id");
    if (!keyPresent(voice)) return refuse(409, "not-set-up", NOT_SET_UP);
    const { engine } = await ready();
    const known = (await engine.catalog()).some((g) => g.voices.some((v) => v.id === voice));
    if (!known) return refuse(404, "not-found", "no such voice");
    const kept = await readChoice(settingsPath);
    await writeChoice(settingsPath, { voice, speed: kept?.speed ?? 1, chosenAt: deps.clock().toISOString() });
    return json(200, { voice: { id: voice, name: nameOf(voice) } });
  };

  const readBody = async (request: Request): Promise<Record<string, unknown> | Response> => {
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return refuse(415, "content-type", "send application/json");
    const text = await request.text();
    if (text.length > MAX_API_BODY_BYTES) return refuse(413, "too-large", "the request is larger than " + MAX_API_BODY_BYTES + " bytes");
    try {
      const value: unknown = JSON.parse(text);
      if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse(400, "bad-request", "send a JSON object");
      return value as Record<string, unknown>;
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
  };

  return async (request) => {
    const path = new URL(request.url).pathname;
    if (path === API_EXPLAINER_VOICE || path.startsWith(API_EXPLAINER_VOICE + "/")) {
      if (request.method !== "POST") return refuse(405, "method", "POST only");
      const body = await readBody(request);
      if (body instanceof Response) return body;
      if (path === API_EXPLAINER_CHOOSE) return choose(body);
      if (path !== API_EXPLAINER_VOICE && path !== API_EXPLAINER_VOICES) return refuse(404, "not-found", "not found");
      let sentences: string[];
      try {
        sentences = cleanSentences(body.sentences);
      } catch (e) {
        return refuse(400, "bad-request", (e as Error).message);
      }
      return path === API_EXPLAINER_VOICE ? status(sentences) : voices(sentences);
    }
    // Clips and kept narrations are read from the folder; making and sampling need the key.
    const { api } = await ready();
    return (await api(request)) ?? refuse(404, "not-found", "not found");
  };
}
