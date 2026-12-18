/**
 * How long stroke data lives once it is written. The developer has not chosen the default yet,
 * so all three are plain data and a setting picks one. In every mode the strokes stay in memory
 * while the page is open, so undo and redo work; the mode says only what is stored.
 */
import type { Section } from "./sections.ts";

export const RETENTION_MODES = ["keep", "drop-after-convert", "never-store"] as const;
export type RetentionMode = (typeof RETENTION_MODES)[number];

export const RETENTION_HELP: Readonly<Record<RetentionMode, string>> = {
  keep: "Strokes are stored, also after their section is converted.",
  "drop-after-convert": "Strokes are stored until their section is converted; then only the PNG and the result are kept.",
  "never-store": "Strokes are never stored; only a converted section's PNG and result are kept.",
};

export function isRetentionMode(v: unknown): v is RetentionMode {
  return typeof v === "string" && (RETENTION_MODES as readonly string[]).includes(v);
}

/** The ids, of those given, whose stroke data is to be stored under the mode. */
export function strokesToStore(mode: RetentionMode, strokeIds: Iterable<string>, sections: Iterable<Section>): Set<string> {
  if (mode === "never-store") return new Set();
  const all = new Set(strokeIds);
  if (mode === "keep") return all;
  for (const s of sections) {
    if (s.status.state !== "converted") continue;
    for (const id of s.strokeIds) all.delete(id);
  }
  return all;
}
