/**
 * The person's hand (handstil's Hand JSON) and their trainer progress, kept for the page. Each is
 * one file under the data folder replaced whole and atomically (files.ts), and every save is also
 * a "hand.save" entry in the change log (lara-delat), naming the bytes it saved by sha256, the
 * bytes themselves kept in the blob store so a paired device can fetch them.
 *
 * The progress is kept apart from the hand (handstil's splitProgress form: the trainer progress
 * with no "hand" inside), as the page sends it, so the hand is stored once. A save is checked by
 * handstil itself: the hand by validateHand, and the progress joined with that hand by
 * joinProgress and then read by loadTrainer, so the server keeps nothing the trainer could not
 * load again. The text kept is the text sent.
 */
import { type Hand, HandError, validateHand } from "handstil";
import { joinProgress, loadTrainer, splitProgress } from "handstil/trainer";
import { cursorAt, isRecord, type Json, KIND_HAND_SAVE, readChange, sha256Hex } from "lara-delat";
import type { BlobStore } from "./blobs.ts";
import type { ChangeLog } from "./changelog.ts";
import type { TextFile } from "./files.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export { KIND_HAND_SAVE } from "lara-delat";
export const HAND_FORMAT = "handstil.hand";
export const TRAINER_FORMAT = "handstil.trainer";
export const MAX_HAND_BYTES = 4 * 1024 * 1024;
/** The progress holds every sample, so it may be twice the hand's cap. */
export const MAX_PROGRESS_BYTES = 8 * 1024 * 1024;
export const HAND_SAVE_VERSION = 1;

/** A hand or progress handstil refuses; the server answers 422 bad-hand with handstil's message. */
export class HandInputError extends Error {
  override name = "HandInputError";
}

/** A hand or progress over its cap; the server answers 413 too-large. */
export class HandTooLargeError extends Error {
  override name = "HandTooLargeError";
}

/** A stored file that does not read; the server answers 500 store and leaves it as it is. */
export class HandStoreError extends Error {
  override name = "HandStoreError";
}

const encoder = new TextEncoder();

/** The JSON text of a value, refused when it is over the cap; the cap is checked before handstil reads it. */
function cappedText(value: unknown, max: number, what: string): string {
  if (!isRecord(value)) throw new HandInputError(what + " must be a JSON object");
  const text = JSON.stringify(value);
  if (encoder.encode(text).length > max) throw new HandTooLargeError("the " + what + " is larger than " + max / (1024 * 1024) + " MiB");
  return text;
}

/** Runs handstil's check, turning its refusal into HandInputError with handstil's own message. */
function byHandstil<T>(check: () => T): T {
  try {
    return check();
  } catch (e) {
    if (e instanceof HandError) throw new HandInputError(e.message);
    throw e;
  }
}

/** A hand handstil accepts, as it reads it, and the text it was sent as. */
export function checkedHand(hand: unknown): { text: string; hand: Hand } {
  const text = cappedText(hand, MAX_HAND_BYTES, "hand");
  return { text, hand: byHandstil(() => validateHand(hand)) };
}

/**
 * The text of trainer progress, apart from the hand, that handstil accepts once joined with the
 * hand given (its JSON text). Progress sent whole, with a hand inside, is split first and that
 * inner hand dropped: the hand saved beside it is the one that counts.
 */
export function checkedProgressText(progress: unknown, handText: string): string {
  let text = cappedText(progress, MAX_PROGRESS_BYTES, "progress");
  if (isRecord(progress) && Object.hasOwn(progress, "hand")) text = byHandstil(() => splitProgress(text)).progress;
  byHandstil(() => loadTrainer(joinProgress({ hand: handText, progress: text })));
  return text;
}

/** A stored progress document in the split form: one kept whole by an earlier build loses its inner hand. */
function apart(doc: Record<string, unknown>): Record<string, unknown> {
  if (!Object.hasOwn(doc, "hand")) return doc;
  const { hand: _inner, ...rest } = doc;
  return rest;
}

export interface StoredHand {
  readonly hand: Record<string, unknown> | null;
  /** The trainer progress without the hand inside (handstil's splitProgress form). */
  readonly progress: Record<string, unknown> | null;
}

export interface HandStore {
  get(): Promise<StoredHand>;
  /** Saves the hand, and the progress (whole or apart from the hand) when given; without it the stored progress stays. */
  put(hand: unknown, progress?: unknown): Promise<void>;
}

export interface HandStoreDeps {
  readonly handFile: TextFile;
  readonly progressFile: TextFile;
  readonly blobs: Pick<BlobStore, "put">;
  readonly log: Pick<ChangeLog, "appendLocal">;
  readonly now: () => number;
  readonly newId: () => string;
}

async function readDoc(file: TextFile, format: string, name: string): Promise<Record<string, unknown> | null> {
  const text = await file.read();
  if (text === null) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new HandStoreError(name + " is not JSON");
  }
  if (!isRecord(doc) || doc.format !== format) throw new HandStoreError(name + " is not of the format " + format);
  return doc;
}

export function createHandStore(deps: HandStoreDeps): HandStore {
  // Saves go one at a time, so the files and the log agree on which save came last.
  let turn: Promise<unknown> = Promise.resolve();
  const keep = async (text: string): Promise<{ hash: string; bytes: number }> => {
    const bytes = encoder.encode(text);
    const hash = await sha256Hex(bytes);
    await deps.blobs.put(hash, bytes);
    return { hash, bytes: bytes.length };
  };
  return {
    async get() {
      const [hand, progress] = await Promise.all([readDoc(deps.handFile, HAND_FORMAT, "hand.json"), readDoc(deps.progressFile, TRAINER_FORMAT, "hand-progress.json")]);
      return { hand, progress: progress === null ? null : apart(progress) };
    },
    async put(hand, progress) {
      const handText = checkedHand(hand).text;
      const progressText = progress === undefined ? null : checkedProgressText(progress, handText);
      const run = turn.then(async () => {
        const h = await keep(handText);
        const p = progressText === null ? null : await keep(progressText);
        await deps.log.appendLocal((t) => {
          const payload: Json = {
            v: HAND_SAVE_VERSION,
            hand: h.hash,
            handBytes: h.bytes,
            ...(p !== null ? { progress: p.hash, progressBytes: p.bytes } : {}),
            meta: { seen: cursorAt(t.head) },
          };
          // The entry is read back by lara-delat's own reader, so it is one a device can read.
          readChange(KIND_HAND_SAVE, payload);
          return [{ id: deps.newId(), device: MAC_PAGE_DEVICE, seq: t.nextSeq(MAC_PAGE_DEVICE), time: deps.now(), kind: KIND_HAND_SAVE, payload }];
        });
        await deps.handFile.write(handText + "\n");
        if (progressText !== null) await deps.progressFile.write(progressText + "\n");
      });
      turn = run.catch(() => undefined);
      return run;
    },
  };
}
