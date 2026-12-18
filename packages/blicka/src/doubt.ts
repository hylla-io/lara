/** A block's doubt agrees with its marks: doubt above 0 needs a mark or a reason, and marks need doubt. */
import type { Block } from "./reading.ts";

/** A block with marks has at least this doubt, whatever the model said. */
export const MARKED_DOUBT_FLOOR = 0.1;

export const NOTE_RAISED = "doubt raised: the block has marked spans";
export const NOTE_LOWERED = "doubt lowered to 0: no span is marked and no reason is given";

/**
 * The block with its doubt made to agree with its marks and reason, each change noted. Pure.
 * The rules, in order:
 * 1. A block with marks has at least MARKED_DOUBT_FLOOR; a lower doubt is raised to it.
 * 2. A block with no marks and no reason (a blank `why` is none) has doubt 0; a higher doubt
 *    is lowered to 0, since a reader that cannot say where or why it is unsure has said nothing.
 * 3. Otherwise the doubt is kept as given: marks with doubt at or above the floor, a reason with
 *    any doubt, or neither with doubt 0. A reason with doubt 0 is kept too.
 * The doubt is assumed already in 0..1 (the reply check clamps it).
 */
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
