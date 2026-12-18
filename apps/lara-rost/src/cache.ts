/**
 * Clips on disk, named by a hash of everything that shapes the sound, so no clip is made or paid for twice:
 * not later, and not by two identical requests at the same time, which share one call.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AudioFormat, SpeakRequest, Speaker, SpeechClip, WordTiming } from "./types.ts";

/** Change when the key's inputs change meaning, so old clips are not mistaken for new ones. */
const KEY_VERSION = 2;

export function cacheKey(speakerId: string, request: SpeakRequest): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(
    JSON.stringify({
      v: KEY_VERSION,
      speaker: speakerId,
      voice: request.voice,
      format: request.format,
      speed: request.speed ?? 1,
      instructions: request.instructions ?? "",
      text: request.text,
    }),
  );
  return hasher.digest("hex");
}

/** Cache file names: a 64-digit hex key and a known audio extension, nothing else. */
export const CACHE_FILE = /^[0-9a-f]{64}\.(m4a|mp3|wav)$/;

export interface CachedClip {
  readonly clip: SpeechClip;
  readonly key: string;
  /** The audio file's name inside the cache folder. */
  readonly fileName: string;
  readonly fromCache: boolean;
}

export interface ClipCache {
  readonly dir: string;
  speak(speaker: Speaker, request: SpeakRequest): Promise<CachedClip>;
}

interface Meta {
  readonly mediaType: string;
  readonly seconds: number;
  readonly words?: readonly WordTiming[];
}

export function createClipCache(dir: string): ClipCache {
  // One promise per key while a clip is being made, so a second identical request waits for the first.
  const inFlight = new Map<string, Promise<CachedClip>>();

  const make = async (speaker: Speaker, request: SpeakRequest, key: string): Promise<CachedClip> => {
    const fileName = `${key}.${request.format satisfies AudioFormat}`;
    const audioPath = join(dir, fileName);
    const metaPath = join(dir, `${key}.json`);
    try {
      const [audio, metaText] = await Promise.all([readFile(audioPath), readFile(metaPath, "utf8")]);
      const meta = JSON.parse(metaText) as Meta;
      const clip: SpeechClip = {
        audio: new Uint8Array(audio),
        mediaType: meta.mediaType,
        seconds: meta.seconds,
        ...(meta.words === undefined ? {} : { words: meta.words }),
      };
      return { clip, key, fileName, fromCache: true };
    } catch {
      // Not cached yet, or half written: make it.
    }
    const clip = await speaker.speak(request);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // Audio first, metadata last: a clip counts as cached only once its metadata is in place.
    const tmp = `${audioPath}.${crypto.randomUUID()}.part`;
    await writeFile(tmp, clip.audio, { mode: 0o600 });
    await rename(tmp, audioPath);
    const meta: Meta = { mediaType: clip.mediaType, seconds: clip.seconds, ...(clip.words === undefined ? {} : { words: clip.words }) };
    await writeFile(metaPath, JSON.stringify(meta), { mode: 0o600 });
    return { clip, key, fileName, fromCache: false };
  };

  return {
    dir,
    speak(speaker, request) {
      const key = cacheKey(speaker.id, request);
      const pending = inFlight.get(key);
      if (pending !== undefined) return pending;
      const made = make(speaker, request, key).finally(() => inFlight.delete(key));
      inFlight.set(key, made);
      return made;
    },
  };
}
