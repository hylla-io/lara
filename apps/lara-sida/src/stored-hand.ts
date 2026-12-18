/**
 * The person's own hand for reading back: what the server keeps at GET /api/hand, or the copy on
 * this device when the server has none or cannot be reached. Null means the built-in hand is used.
 */
import type { Hand } from "handstil";
import { loadTrainer } from "handstil/trainer";
import { getJson, ok } from "./dom.ts";
import { API_HAND, parseStoredHand, type StoredHand } from "./hand-api.ts";
import { LOCAL_KEY, type LocalCopy, parseLocalCopy, type StartingHand, startingHand } from "./hand-save.ts";

/** The hand inside what was stored: the hand itself, or the one the trainer's progress holds. */
export function handInside(stored: StoredHand): Hand | null {
  if (stored.hand) return stored.hand;
  if (!stored.progress) return null;
  try {
    return loadTrainer(stored.progress).hand;
  } catch {
    return null;
  }
}

export function readLocalCopy(): LocalCopy | null {
  try {
    return parseLocalCopy(localStorage.getItem(LOCAL_KEY));
  } catch {
    return null;
  }
}

/** The server's answer and the device copy, joined; `status` is the server's answer to GET. */
export async function fetchStoredHand(): Promise<StartingHand & { readonly status: number | null; readonly body: unknown }> {
  const answer = await getJson(API_HAND);
  const server = ok(answer) ? parseStoredHand(answer.body) : null;
  return { ...startingHand(server, readLocalCopy()), status: answer.status, body: answer.body };
}

let mine: Promise<Hand | null> | null = null;

/** The person's hand, asked for once per page. */
export function myHand(): Promise<Hand | null> {
  mine ??= fetchStoredHand().then(handInside, () => null);
  return mine;
}
