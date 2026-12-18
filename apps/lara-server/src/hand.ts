/**
 * The person's hand (handstil's Hand JSON) and their trainer progress, kept for the page. Each is
 * one file under the data folder replaced whole and atomically (files.ts), and every save is also
 * a "hand.save" entry in the change log, naming the bytes it saved by sha256, the bytes themselves
 * kept in the blob store so a paired device can fetch them.
 *
 * handstil is not a dependency of this server, so a hand is checked here only by its outline: a
 * JSON object with format "handstil.hand" and a version number, at most MAX_HAND_BYTES. The page
 * runs handstil's own validator before it sends one.
 */
import { cursorAt, isRecord, sha256Hex } from "lara-delat";
import type { BlobStore } from "./blobs.ts";
import type { ChangeLog } from "./changelog.ts";
import type { TextFile } from "./files.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export const HAND_FORMAT = "handstil.hand";
export const TRAINER_FORMAT = "handstil.trainer";
export const MAX_HAND_BYTES = 4 * 1024 * 1024;
export const KIND_HAND_SAVE = "hand.save";
export const HAND_SAVE_VERSION = 1;

/** A hand or progress that is not of the outline; the server answers 422 bad-hand. */
export class HandInputError extends Error {
  override name = "HandInputError";
}

/** A stored file that does not read; the server answers 500 store and leaves it as it is. */
export class HandStoreError extends Error {
  override name = "HandStoreError";
}

const encoder = new TextEncoder();

/** The JSON text of a value of the given format, refused when it is not of the outline or too large. */
export function outlineText(value: unknown, format: string, what: string): string {
  if (!isRecord(value)) throw new HandInputError(what + " must be a JSON object");
  if (value.format !== format) throw new HandInputError(what + '.format must be "' + format + '"');
  if (typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version < 1) {
    throw new HandInputError(what + ".version must be a whole number from 1");
  }
  const text = JSON.stringify(value);
  if (encoder.encode(text).length > MAX_HAND_BYTES) throw new HandInputError(what + " is larger than " + MAX_HAND_BYTES + " bytes");
  return text;
}

export interface StoredHand {
  readonly hand: Record<string, unknown> | null;
  readonly progress: Record<string, unknown> | null;
}

export interface HandStore {
  get(): Promise<StoredHand>;
  /** Saves the hand, and the progress when given; without it the stored progress stays. */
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
      return { hand, progress };
    },
    async put(hand, progress) {
      const handText = outlineText(hand, HAND_FORMAT, "hand");
      const progressText = progress === undefined ? null : outlineText(progress, TRAINER_FORMAT, "progress");
      const run = turn.then(async () => {
        const h = await keep(handText);
        const p = progressText === null ? null : await keep(progressText);
        await deps.log.appendLocal((t) => [
          {
            id: deps.newId(),
            device: MAC_PAGE_DEVICE,
            seq: t.nextSeq(MAC_PAGE_DEVICE),
            time: deps.now(),
            kind: KIND_HAND_SAVE,
            payload: {
              v: HAND_SAVE_VERSION,
              hand: h.hash,
              handBytes: h.bytes,
              ...(p !== null ? { progress: p.hash, progressBytes: p.bytes } : {}),
              meta: { seen: cursorAt(t.head) },
            },
          },
        ]);
        await deps.handFile.write(handText + "\n");
        if (progressText !== null) await deps.progressFile.write(progressText + "\n");
      });
      turn = run.catch(() => undefined);
      return run;
    },
  };
}
