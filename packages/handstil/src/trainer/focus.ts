/**
 * Where keyboard focus goes after the trainer re-renders. Controls carry a stable key; when the
 * focused control is rebuilt, hidden or disabled, focus moves to the control with the same key,
 * else to a sensible neighbour, so a keyboard or screen reader user never lands on the page body.
 */

/** Neighbours to try, in order, when a control can no longer hold focus. */
export function focusFallbacks(key: string): readonly string[] {
  if (key.startsWith("remove-")) return ["pad"];
  switch (key) {
    case "accept":
    case "redo":
    case "keep":
    case "drop":
    case "add":
      return ["pad"];
    case "blend":
      return ["add", "pad"];
    case "undo":
      return ["redo", "accept", "pad"];
    default:
      return ["pad"];
  }
}

/**
 * The key to focus after a render, or null to leave focus alone. `was` is the key focused before
 * the render; `kept` says whether that same element still holds focus and can take input;
 * `available` holds the keys that can take focus now. Removing sample 2 of 3 keeps the key
 * "remove-1", which now belongs to the next sample; removing the last one finds no such key and
 * goes to the writing box.
 */
export function focusTarget(options: { was: string | null; kept: boolean; available: ReadonlySet<string> }): string | null {
  const { was, kept, available } = options;
  if (was === null || kept) return null;
  if (available.has(was)) return was;
  return focusFallbacks(was).find((k) => available.has(k)) ?? null;
}
