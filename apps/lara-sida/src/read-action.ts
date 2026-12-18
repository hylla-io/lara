/**
 * Reading strokes: draw them at twice the page scale on a white ground with linje's outlines,
 * export a PNG, and send it to POST /api/read. Every failure comes back as a plain sentence.
 */
import { type Stroke, strokePath } from "linje";
import { readBody, readFailure, type ReadingRecord, recordFromReply, API_READ } from "./api.ts";
import { ok, postJson } from "./dom.ts";
import { pngBase64, rasterPlan } from "./raster.ts";

export type ReadOutcome = { readonly ok: true; readonly record: ReadingRecord } | { readonly ok: false; readonly message: string };

/** The strokes as PNG base64 and the region drawn, or undefined when nothing can be drawn. */
function rasterise(strokes: readonly Stroke[]): { png: string; box: { x: number; y: number; w: number; h: number } } | undefined {
  const plan = rasterPlan(strokes);
  if (!plan) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, plan.width, plan.height);
  ctx.setTransform(plan.scale, 0, 0, plan.scale, -plan.box.x * plan.scale, -plan.box.y * plan.scale);
  // The page's ink follows the theme; the reader always gets dark ink on white.
  ctx.fillStyle = "#000000";
  for (const stroke of strokes) {
    const out = strokePath(stroke);
    if (out.d === "") continue;
    ctx.globalAlpha = Math.max(0.35, out.opacity);
    ctx.fill(new Path2D(out.d), "nonzero");
  }
  const png = pngBase64(canvas.toDataURL("image/png"));
  return png === undefined ? undefined : { png, box: plan.box };
}

export async function readStrokes(options: { readonly page: string; readonly strokes: readonly Stroke[] }): Promise<ReadOutcome> {
  const picture = rasterise(options.strokes);
  if (!picture) return { ok: false, message: "There is no ink here to read." };
  const strokeIds = options.strokes.map((s) => s.meta.id);
  const answer = await postJson(API_READ, readBody({ page: options.page, strokeIds, png: picture.png, box: picture.box }));
  if (!ok(answer)) return { ok: false, message: readFailure(answer.status) };
  const record = recordFromReply(answer.body, { page: options.page, strokeIds, box: picture.box, time: new Date().toISOString() });
  return record ? { ok: true, record } : { ok: false, message: "The server's answer could not be read. Your ink is safe." };
}
