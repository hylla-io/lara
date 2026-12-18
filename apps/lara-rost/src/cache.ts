/**
 * Clips on disk, named by a hash of everything that shapes the sound, so no clip is made or paid for twice:
 * not later, not by two identical requests at the same time in one process, which share one call, and not
 * by two programs at once, which take turns by a lock file per key: the second waits, then reads the
 * first one's clip. Every file is written aside and renamed into place, so no reader sees half a clip.
 */
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Clock, systemClock } from "./edges.ts";
import { type LockOptions, systemLockEdges, withLock } from "./lock.ts";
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

/**
 * A clip lock is held while its clip is made, a paid call included, so its stale bound is long: a holder
 * this old has died, and the next program makes the clip itself.
 */
export const CLIP_LOCK_STALE_MS = 180_000;

export interface ClipCacheOptions {
  readonly clock?: Clock;
  /** Waits between tries while another program makes the same clip. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly pid?: number;
}

interface Meta {
  readonly mediaType: string;
  readonly seconds: number;
  readonly words?: readonly WordTiming[];
}

/** Writes a file aside, then renames it into place: readers see the old state or the whole new file. */
async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${path}.${crypto.randomUUID()}.part`;
  try {
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

export function createClipCache(dir: string, options: ClipCacheOptions = {}): ClipCache {
  const edges = systemLockEdges();
  const lock: LockOptions = {
    clock: options.clock ?? systemClock,
    sleep: options.sleep ?? edges.sleep,
    pid: options.pid ?? edges.pid,
    staleMs: CLIP_LOCK_STALE_MS,
    pollMs: 100,
  };
  // One promise per key while a clip is being made, so a second identical request waits for the first.
  const inFlight = new Map<string, Promise<CachedClip>>();

  const read = async (key: string, fileName: string): Promise<CachedClip | undefined> => {
    try {
      const [audio, metaText] = await Promise.all([readFile(join(dir, fileName)), readFile(join(dir, `${key}.json`), "utf8")]);
      const meta = JSON.parse(metaText) as Meta;
      const clip: SpeechClip = {
        audio: new Uint8Array(audio),
        mediaType: meta.mediaType,
        seconds: meta.seconds,
        ...(meta.words === undefined ? {} : { words: meta.words }),
      };
      return { clip, key, fileName, fromCache: true };
    } catch {
      // Not cached yet: make it.
      return undefined;
    }
  };

  const make = async (speaker: Speaker, request: SpeakRequest, key: string): Promise<CachedClip> => {
    const fileName = `${key}.${request.format satisfies AudioFormat}`;
    const hit = await read(key, fileName);
    if (hit !== undefined) return hit;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return withLock(join(dir, `${key}.lock`), lock, async () => {
      // Another program may have made it while this one waited for the lock.
      const made = await read(key, fileName);
      if (made !== undefined) return made;
      const clip = await speaker.speak(request);
      // Audio first, metadata last: a clip counts as cached only once its metadata is in place.
      await writeAtomic(join(dir, fileName), clip.audio);
      const meta: Meta = { mediaType: clip.mediaType, seconds: clip.seconds, ...(clip.words === undefined ? {} : { words: clip.words }) };
      await writeAtomic(join(dir, `${key}.json`), JSON.stringify(meta));
      return { clip, key, fileName, fromCache: false };
    });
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
