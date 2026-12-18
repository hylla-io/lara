/** A block's doubt agrees with its marks: doubt above 0 needs a mark or a reason, and marks need doubt. */
import type { Block } from "./reading.ts";

/** A block with marks has at least this doubt, whatever the model said. */
export const MARKED_DOUBT_FLOOR = 0.1;

export const NOTE_RAISED = "doubt raised: the block has marked spans";
export const NOTE_LOWERED = "doubt lowered to 0: no span is marked and no reason is given";

/** The block with its doubt made to agree with its marks and reason, each change noted. Pure. */
export function settleDoubt<B extends Block>(block: B): B {
  const reason = block.why !== undefined && block.why.trim().length > 0;
  let note: string | undefined;
  let doubt = block.doubt;
  if (block.doubts.length > 0 && doubt < MARKED_DOUBT_FLOOR) {
    doubt = MARKED_DOUBT_FLOOR;
    note = NOTE_RAISED;
  } else if (block.doubts.length === 0 && !reason && doubt > 0) {
    doubt = 0;
    note = NOTE_LOWERED;
  }
  if (note === undefined) return block;
  return { ...block, doubt, notes: [...(block.notes ?? []), note] };
}
