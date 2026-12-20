/**
 * Getting the audio. Three ways are planned:
 * - mediaRecorderCapture: the page records with getUserMedia and MediaRecorder, built here against
 *   small injected interfaces so it runs on a fake in tests.
 * - a host bridge (HostAudioBridge): the native host records and hands the bytes over. Interface only.
 * - system dictation (Apple's): no capture at all; the keyboard's microphone key types the text into a
 *   focused field and tal only runs the fixing step on it (the mic machine's "dictate" phase).
 */
import type { AudioClip } from "./request.ts";
import { audioFormat } from "./request.ts";

export type CaptureErrorKind = "permission-denied" | "no-microphone" | "not-available" | "capture-failed";

export interface CaptureError {
  readonly kind: CaptureErrorKind;
  readonly words: string;
}

export type Started = { readonly ok: true } | { readonly ok: false; readonly error: CaptureError };
export type Stopped = { readonly ok: true; readonly clip: AudioClip } | { readonly ok: false; readonly error: CaptureError };

/** One way of recording. The app polls sample() on each animation frame and sends a tick. */
export interface Capture {
  readonly kind: "media-recorder" | "host-bridge";
  /** Asks for the microphone when needed, then records. */
  start(): Promise<Started>;
  sample(): { readonly elapsedMs: number; readonly level: number };
  stop(): Promise<Stopped>;
  /** Stops and throws the recording away. */
  cancel(): void;
}

/** The parts of a MediaStream used. */
export interface StreamLike {
  getTracks(): readonly { stop(): void }[];
}

/** The parts of a Blob used. */
export interface BlobLike {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The parts of a MediaRecorder used. */
export interface RecorderLike {
  readonly mimeType: string;
  readonly state: string;
  start(timesliceMs?: number): void;
  stop(): void;
  ondataavailable: ((event: { readonly data: BlobLike }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface LevelMeter {
  /** 0 to 1. */
  level(): number;
  close(): void;
}

export interface MediaDeps {
  /** Absent when the page has none: an insecure context, or a web view that does not offer it. */
  readonly getUserMedia?: (constraints: { readonly audio: true }) => Promise<StreamLike>;
  isTypeSupported(type: string): boolean;
  createRecorder(stream: StreamLike, options: { readonly mimeType?: string }): RecorderLike;
  now(): number;
  meter?(stream: StreamLike): LevelMeter;
}

/** Tried in order; Safari and iOS record audio/mp4 (AAC), others WebM or Ogg with Opus. */
export const PREFERRED_TYPES: readonly string[] = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];

export function pickMediaType(isTypeSupported: (type: string) => boolean): string | null {
  for (const t of PREFERRED_TYPES) {
    try {
      if (isTypeSupported(t)) return t;
    } catch {
      // A browser that throws here simply does not support it.
    }
  }
  return null;
}

/** getUserMedia's rejection as a plain reason. */
export function captureErrorOf(e: unknown): CaptureError {
  const name = typeof e === "object" && e !== null ? (e as { name?: unknown }).name : undefined;
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return { kind: "permission-denied", words: "The microphone was not allowed. Allow it in Settings, or use the keyboard's dictation." };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") {
    return { kind: "no-microphone", words: "No microphone was found." };
  }
  if (name === "NotReadableError") return { kind: "capture-failed", words: "The microphone is in use by something else." };
  return { kind: "capture-failed", words: "The microphone could not start." };
}

export const NOT_AVAILABLE: CaptureError = {
  kind: "not-available",
  words: "Lära cannot record audio here. Use the microphone key on the keyboard (Apple dictation).",
};

export function mediaRecorderCapture(deps: MediaDeps): Capture {
  let stream: StreamLike | null = null;
  let recorder: RecorderLike | null = null;
  let meter: LevelMeter | null = null;
  let startedAt = 0;
  let chunks: BlobLike[] = [];
  let failed: CaptureError | null = null;

  const release = (): void => {
    meter?.close();
    meter = null;
    for (const t of stream?.getTracks() ?? []) t.stop();
    stream = null;
  };

  return {
    kind: "media-recorder",
    async start() {
      if (deps.getUserMedia === undefined) return { ok: false, error: NOT_AVAILABLE };
      try {
        stream = await deps.getUserMedia({ audio: true });
      } catch (e) {
        return { ok: false, error: captureErrorOf(e) };
      }
      const type = pickMediaType((t) => deps.isTypeSupported(t));
      try {
        recorder = deps.createRecorder(stream, type === null ? {} : { mimeType: type });
      } catch {
        release();
        return { ok: false, error: { kind: "capture-failed", words: "This browser cannot record audio." } };
      }
      chunks = [];
      failed = null;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        failed = { kind: "capture-failed", words: "The recording stopped with an error." };
      };
      meter = deps.meter?.(stream) ?? null;
      startedAt = deps.now();
      recorder.start(1000);
      return { ok: true };
    },
    sample() {
      return { elapsedMs: recorder === null ? 0 : deps.now() - startedAt, level: meter?.level() ?? 0 };
    },
    async stop() {
      const r = recorder;
      if (r === null) return { ok: false, error: { kind: "capture-failed", words: "Nothing was being recorded." } };
      const seconds = (deps.now() - startedAt) / 1000;
      await new Promise<void>((resolve) => {
        if (r.state === "inactive") return resolve();
        r.onstop = () => resolve();
        r.stop();
      });
      recorder = null;
      release();
      if (failed !== null) return { ok: false, error: failed };
      const parts = await Promise.all(chunks.map(async (c) => new Uint8Array(await c.arrayBuffer())));
      const chunkType = chunks[0]?.type ?? "";
      chunks = [];
      let n = 0;
      for (const p of parts) n += p.length;
      if (n === 0) return { ok: false, error: { kind: "capture-failed", words: "Nothing was recorded." } };
      const bytes = new Uint8Array(n);
      let at = 0;
      for (const p of parts) {
        bytes.set(p, at);
        at += p.length;
      }
      const mediaType = r.mimeType !== "" ? r.mimeType : chunkType;
      if (audioFormat(mediaType) === null) return { ok: false, error: { kind: "capture-failed", words: "This browser records in a format no listener takes." } };
      return { ok: true, clip: { bytes, mediaType, seconds } };
    },
    cancel() {
      const r = recorder;
      recorder = null;
      chunks = [];
      if (r !== null && r.state !== "inactive") {
        r.ondataavailable = null;
        r.onstop = null;
        r.stop();
      }
      release();
    },
  };
}

/**
 * What a native host would offer to record for the page (not built; ask the host's builder).
 * The bytes come back as base64, as the host's bridge carries text.
 */
export interface HostAudioBridge {
  start(options: { readonly maxSeconds: number }): Promise<{ readonly ok: true } | { readonly ok: false; readonly kind: CaptureErrorKind; readonly words: string }>;
  /** Elapsed and level, for the meter. */
  sample(): Promise<{ readonly elapsedMs: number; readonly level: number }>;
  stop(): Promise<{ readonly bodyBase64: string; readonly mediaType: string; readonly seconds: number }>;
  cancel(): Promise<void>;
}
