/**
 * lara-rost: voices for narration. A Speaker turns text into audio; narrate makes one clip per
 * sentence with the marks paj plays against; the chooser lets a person hear voices and pick one.
 */
export type { AudioFormat, PaidSpeaker, SpeakRequest, Speaker, SpeechClip, WordTiming } from "./types.ts";
export { isPaid, MEDIA_TYPES } from "./types.ts";
export type { Clock, EnvReader, FetchLike, RunResult, Runner } from "./edges.ts";
export { bunFetch, bunRunner, processEnv, systemClock } from "./edges.ts";
export { afinfoProbe, parseAfinfoDuration } from "./probe.ts";
export type { Probe } from "./probe.ts";
export { createSaySpeaker, listMacVoices, parseSayVoices, SAY_BASE_WPM } from "./say.ts";
export type { MacVoice, SaySpeakerOptions } from "./say.ts";
export { createOpenAiSpeaker, MissingKeyError, OPENAI_KEY_VAR, OPENAI_SPEECH_URL } from "./openai.ts";
export type { OpenAiSpeakerOptions } from "./openai.ts";
export { ALLOWED_PROVIDERS, createOpenRouterSpeaker, OPENROUTER_KEY_VAR, OPENROUTER_SPEECH_URL, parseTimedSpeech } from "./openrouter.ts";
export type { OpenRouterSpeakerOptions } from "./openrouter.ts";
export { CapError, createSpendingCap, dayOf, DEFAULT_CAP_USD, LEDGER_LOCK_STALE_MS, ledgerLockPath, readLedger } from "./budget.ts";
export type { LedgerEntry, SpendingCap, SpendingCapOptions } from "./budget.ts";
export { cacheKey, CLIP_LOCK_STALE_MS, createClipCache } from "./cache.ts";
export type { CachedClip, ClipCache, ClipCacheOptions } from "./cache.ts";
export { acquireLock, withLock } from "./lock.ts";
export type { LockOptions } from "./lock.ts";
export { buildCatalog, EXPLAINER_CHARS, OPENAI_SHUTDOWN_NOTE, PAID_MODELS, parseVoiceId, recommendedVoices, voiceId } from "./catalog.ts";
export type { ProviderId, Recommended, VoiceGroup, VoiceInfo } from "./catalog.ts";
export { createVoiceEngine, UnknownVoiceError } from "./engine.ts";
export type { EngineOptions, SpeakOptions, VoiceEngine } from "./engine.ts";
export { marksFromDurations, marksFromParts, narrate, sentencesFromScene } from "./narrate.ts";
export { narrateScenes, slug } from "./demo.ts";
export type { DemoIndex, DemoScene, NarrateScenesOptions, SceneText } from "./demo.ts";
export { allowHostValid, hostHeaderFor, hostOk, originOk, takeAccessFlags } from "./access.ts";
export type { Access, AccessFlags } from "./access.ts";
export { refuseTrackedPath, TrackedPathError } from "./tracked.ts";
export type { AudioMark, NarrateOptions, Narration, NarratedClip, SceneAudio, SpeakFn } from "./narrate.ts";
export { buildWav, concatWav, createJoiner, parseWav } from "./join.ts";
export type { JoinedAudio, Joiner, Wav, WavFormat } from "./join.ts";
export { createChooser } from "./chooser.ts";
export type { ChooserOptions } from "./chooser.ts";
export { readChoice, writeChoice } from "./settings.ts";
export type { VoiceChoice } from "./settings.ts";
export { SAMPLE_TEXT } from "./page.ts";
export { DEFAULT_PRICES, estimateUsd, OPENROUTER_MODELS_URL, priceFor, priceKey, PRICES_REPORTED, refreshOpenRouterPrices, usdText } from "./prices.ts";
export type { GetFn, PriceBasis, PriceRefresh, PriceTable } from "./prices.ts";
export { buildReceipt, checkMake, cleanSentences, clipKeyFor, makeNarration, plan, WHERE, writeReceipt } from "./making.ts";
export type { ClipOutcome, Confirm, Made, MakeCheck, MakeDeps, MakeRefusal, NarrationPlan, PlanInput, PlanRow, Receipt } from "./making.ts";
export { accessCheck, createNarrationApi, MAX_API_BODY_BYTES } from "./narration-api.ts";
export type { NarrationApiOptions, NarrationJob, RequestCheck, SceneChoice } from "./narration-api.ts";
export { buildMakeScript, createMakePage, MAKE_PATH, renderMakePage } from "./make-page.ts";
export type { MakePageOptions } from "./make-page.ts";
