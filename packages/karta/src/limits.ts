/** Length limits, as in the explainer content schema. Passed as data so a caller can tighten them. */
export interface Limits {
  titleWords: number;
  oneLineChars: number;
  shortWords: number;
  labelWords: number;
}

export const DEFAULT_LIMITS: Limits = { titleWords: 6, oneLineChars: 90, shortWords: 45, labelWords: 8 };

export function wordCount(text: string): number {
  const t = text.trim();
  return t === "" ? 0 : t.split(/\s+/u).length;
}
