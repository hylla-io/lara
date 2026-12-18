#!/usr/bin/env bun
/**
 * Measures what each thinning level keeps on a synthetic page of about 300 words written at 230
 * samples a second: bytes per stroke and per page, raw and gzip-sized, and the greatest drawn
 * difference from the original. Run: bun apps/lara-yta/src/measure.ts
 */
import { encodeStroke } from "linje";
import { encodeCompact, stepsOf, toCompactJson } from "./compact.ts";
import { synthPage } from "./synth.ts";
import { drawnDifference, THIN_LEVELS, type ThinLevel, thinStroke } from "./thin.ts";

const enc = new TextEncoder();

function kb(n: number): string {
  return n < 10_000 ? n + " B" : (n / 1024).toFixed(1) + " KiB";
}

const rows: string[] = [
  "| tool | level | samples kept | binary B/stroke | binary page | binary page gzip | delta JSON page | delta JSON gzip | greatest drawn difference |",
  "|---|---|---|---|---|---|---|---|---|",
];

for (const tool of ["pen", "pencil"] as const) {
  const page = synthPage({ words: 300, rate: 230, tool, seed: 7 });
  const samples = page.reduce((a, s) => a + s.samples.length, 0);
  const rawJson = "[" + page.map((s) => encodeStroke(s)).join(",") + "]";
  const raw = enc.encode(rawJson);
  rows.push(`| ${tool} | as written, linje JSON | ${samples} | ${Math.round(raw.length / page.length)} | ${kb(raw.length)} | ${kb(Bun.gzipSync(raw).length)} | | | 0 |`);
  for (const level of ["full", "default", "least"] as ThinLevel[]) {
    const settings = THIN_LEVELS[level];
    const steps = stepsOf(settings);
    let kept = 0;
    let worst = 0;
    const bins: Uint8Array[] = [];
    const jsons: string[] = [];
    for (const s of page) {
      const t = thinStroke(s, settings);
      kept += t.stroke.samples.length;
      worst = Math.max(worst, drawnDifference(s, t));
      bins.push(encodeCompact(t.stroke, steps));
      jsons.push(JSON.stringify(toCompactJson(t.stroke, steps)));
    }
    const bin = new Uint8Array(bins.reduce((a, b) => a + b.length, 0));
    let at = 0;
    for (const b of bins) {
      bin.set(b, at);
      at += b.length;
    }
    const json = enc.encode("[" + jsons.join(",") + "]");
    rows.push(
      `| ${tool} | ${level} | ${kept} | ${Math.round(bin.length / page.length)} | ${kb(bin.length)} | ${kb(Bun.gzipSync(bin).length)} | ${kb(json.length)} | ${kb(Bun.gzipSync(json).length)} | ${worst.toFixed(3)} |`,
    );
  }
  rows.push(`| ${tool} | (page: ${page.length} strokes) | | | | | | | |`);
}
console.log(rows.join("\n"));
