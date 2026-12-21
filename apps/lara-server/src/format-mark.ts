/** The mark the Mac puts in the log just before the first entry only this form of the notes has (lara-delat format.ts). */
import { type Entry, formatPayload, KIND_LOG_FORMAT, LARA_FORMAT } from "lara-delat";
import type { LocalTurn } from "./changelog.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

/** The mark, for the same write as that entry and before it; none when the log carries it already. */
export function formatMark(turn: LocalTurn, o: { readonly newId: () => string; readonly now: () => number }): Entry[] {
  if (turn.format >= LARA_FORMAT) return [];
  return [{ id: o.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: o.now(), kind: KIND_LOG_FORMAT, payload: formatPayload() }];
}
