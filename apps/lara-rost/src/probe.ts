/** Measures audio duration with afinfo, which ships with macOS. */
import { join } from "node:path";
import { mustSucceed, withScratch, writePrivate, type Runner } from "./edges.ts";
import type { AudioFormat } from "./types.ts";

/** Seconds of audio in a file. */
export type Probe = (path: string) => Promise<number>;

/** Reads "estimated duration: 2.028481 sec" from afinfo's report. */
export function parseAfinfoDuration(report: string): number {
  const m = /estimated duration:\s*([0-9]+(?:\.[0-9]+)?)\s*sec/.exec(report);
  if (m === null || m[1] === undefined) throw new Error("lara-rost: afinfo gave no duration");
  const seconds = Number(m[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("lara-rost: afinfo gave an empty duration");
  return seconds;
}

export function afinfoProbe(run: Runner): Probe {
  return async (path) => {
    const result = await run(["/usr/bin/afinfo", path]);
    mustSucceed(result, "afinfo");
    return parseAfinfoDuration(result.stdout);
  };
}

/** Measures audio held in memory by writing it to a private scratch file first. */
export async function probeBytes(probe: Probe, audio: Uint8Array, format: AudioFormat): Promise<number> {
  return withScratch(async (dir) => {
    const path = join(dir, `clip.${format}`);
    await writePrivate(path, audio);
    return probe(path);
  });
}
