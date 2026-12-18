/** The entry of an exported script: its packed hand made whole once, and drawText over it. */
import { drawText, type ScriptOptions, type ScriptResult } from "./draw.ts";
import { type PackedHand, unpackHand } from "./pack.ts";

export function createScript(packed: PackedHand): { write(text: string, options: ScriptOptions): ScriptResult; readonly characters: readonly string[] } {
  const hand = unpackHand(packed);
  return {
    write: (text, options) => drawText(text, hand, options),
    characters: Object.keys(hand.glyphs),
  };
}
