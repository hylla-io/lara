/**
 * Where each read block sits beside the ink: at the height of the ink it came from, pushed down
 * only as far as needed so blocks never overlap.
 */
import type { Block, Box } from "blicka";

export interface Placed {
  /** The reading the block belongs to. */
  readonly reading: string;
  /** The block's index in that reading. */
  readonly index: number;
  /** The top of its ink, in page units. */
  readonly inkTop: number;
}

/**
 * The page height of a block's ink. The block's box is a fraction of the picture that was read,
 * and the picture covered `readBox` exactly. A block without a box sits after the one before it.
 */
export function inkTops(options: { readonly reading: string; readonly readBox: Box; readonly blocks: readonly Block[] }): Placed[] {
  const { readBox, blocks, reading } = options;
  let last = readBox.y;
  return blocks.map((block, index) => {
    const top = block.box ? readBox.y + Math.min(1, Math.max(0, block.box.y)) * readBox.h : last;
    last = top;
    return { reading, index, inkTop: top };
  });
}

/**
 * Final tops for blocks of the given heights, in ink order: each at its ink, or just below the
 * block above it with `gap` between. Returns tops in the order given.
 */
export function stackTops(options: { readonly tops: readonly number[]; readonly heights: readonly number[]; readonly gap: number }): number[] {
  const order = options.tops.map((top, i) => ({ top, i })).sort((a, b) => a.top - b.top || a.i - b.i);
  const out = new Array<number>(options.tops.length).fill(0);
  let floor = -Infinity;
  for (const { top, i } of order) {
    const at = Math.max(top, floor);
    out[i] = at;
    floor = at + (options.heights[i] ?? 0) + options.gap;
  }
  return out;
}
