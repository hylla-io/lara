/** How the trainer's pad captures ink. */

/**
 * Options for linje's pen capture on the pad. Hold-to-clean-up is off: a training sample must be
 * the letter as written, slow strokes and pauses included, never a shape the recogniser chose.
 */
export const TRAINER_PEN = { snap: false } as const;
