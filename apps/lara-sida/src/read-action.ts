/**
 * Reading strokes: draw them at twice the page scale on a white ground with linje's outlines,
 * export a PNG, and send it to POST /api/read. A request over the body budget is drawn again
 * smaller before it is sent. Every failure comes back as a plain sentence.
 */
import { type Stroke, strokePath } from "linje";
import { API_READ, readBody, readFailure, type ReadingRecord, recordFromReply } from "./api.ts";
import { ok, postJson } from "./dom.ts";
import { pngBase64, type RasterPlan, rasterPlan, READ_BODY_MAX, shrinkPlan } from "./raster.ts";

export type ReadOutcome = { readonly ok: true; readonly record: ReadingRecord } | { readonly ok: false; readonly message: string };

/** The strokes drawn to plan, as PNG base64, or undefined when the page cannot draw. */
function draw(strokes: readonly Stroke[], plan: RasterPlan): string | undefined {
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
  return pngBase64(canvas.toDataURL("image/png"));
}

export async function readStrokes(options: { readonly page: string; readonly strokes: readonly Stroke[] }): Promise<ReadOutcome> {
  let plan = rasterPlan(options.strokes);
  if (!plan) return { ok: false, message: "There is no ink here to read." };
  const strokeIds = options.strokes.map((s) => s.meta.id);
  let body: string | undefined;
  for (;;) {
    const png = draw(options.strokes, plan);
    if (png === undefined) return { ok: false, message: "This page cannot draw the ink as a picture to read." };
    body = readBody({ page: options.page, strokeIds, png, box: plan.box });
    if (body.length <= READ_BODY_MAX) break;
    const next = shrinkPlan(plan, body.length);
    if (!next) return { ok: false, message: readFailure(413) };
    plan = next;
  }
  const answer = await postJson(API_READ, body);
  if (!ok(answer)) return { ok: false, message: readFailure(answer.status) };
  const record = recordFromReply(answer.body, { page: options.page, strokeIds, box: plan.box, time: Date.now() });
  return record ? { ok: true, record } : { ok: false, message: "The server's answer could not be read. Your ink is safe." };
}
