/**
 * Converting in two taps, as plain data: the Select bar's primary converts straight to the kind the person last
 * chose ("Convert to text", "Convert to LaTeX"…), its chevron opens the sheet for another kind, and the first time
 * ever (no kind chosen yet) the primary opens the sheet. The kind is kept with the other writing settings
 * (writing-settings.ts convertKind), so every device and every section starts on it.
 *
 * Also: where the tool goes after an action taken in Select (back to the tool before Select, unless Select was
 * picked twice to stay), and the price of one read said before converting.
 */
import type { Want } from "./canvas-api.ts";
import type { CanvasTool } from "./canvas-input.ts";
import { CONVERT_CHOICES } from "./canvas-regions.ts";
import { aboutCost } from "lara-delat";

export const WANTS: readonly Want[] = CONVERT_CHOICES.map((c) => c.want);

/** A kept kind, or null for none (or one this page does not know). */
export function parseConvertKind(v: unknown): Want | null {
  return typeof v === "string" && (WANTS as readonly string[]).includes(v) ? (v as Want) : null;
}

/** The Select bar's primary for ink: converting straight to the kept kind, or (none kept yet) the sheet. */
export interface ConvertPrimary {
  readonly label: string;
  /** The kind it converts to at once; null when it opens the sheet. */
  readonly direct: Want | null;
}

/** "Let Lära choose" said as an action that names what happens. */
const AUTO_ACTION = "Convert: Lära chooses";

export function convertPrimary(kept: Want | null): ConvertPrimary {
  if (kept === null) return { label: "Convert…", direct: null };
  const c = CONVERT_CHOICES.find((x) => x.want === kept);
  if (c === undefined) return { label: "Convert…", direct: null };
  return { label: kept === "auto" ? AUTO_ACTION : c.action, direct: kept };
}

/**
 * The tool once an action taken in Select is done (Convert, Type here, Guides, Delete, Duplicate): the one in hand
 * before Select, unless Select was picked twice to stay ("stay"), or the tool is no longer Select.
 */
export function toolAfterAction(o: { readonly tool: CanvasTool; readonly stay: boolean; readonly before: CanvasTool }): CanvasTool {
  if (o.tool !== "select" || o.stay) return o.tool;
  return o.before === "select" ? "pen" : o.before;
}

/** What one read costs, as the Mac said (GET /api/config reader.perRead). */
export type PerRead = { readonly kind: "list"; readonly usd: number } | { readonly kind: "subscription" } | { readonly kind: "unknown" };

export function parsePerRead(v: unknown): PerRead {
  if (typeof v !== "object" || v === null) return { kind: "unknown" };
  const o = v as Record<string, unknown>;
  if (o.kind === "subscription") return { kind: "subscription" };
  if (o.kind === "list" && typeof o.usd === "number" && Number.isFinite(o.usd) && o.usd >= 0) return { kind: "list", usd: o.usd };
  return { kind: "unknown" };
}

/**
 * The price line under the convert button, before converting: the model and what one read costs, from the price
 * table and the size of a typical read: "Qwen 3.8 27B · price not known", "Claude Haiku 5.5 · under a cent per read",
 * "Claude Opus 5.5 · about $0.02 per read", "Claude Sonnet 5.5 · on your Claude plan". A price is never made up.
 */
export function perReadWords(model: string, p: PerRead): string {
  const price = p.kind === "subscription" ? "on your Claude plan" : p.kind === "unknown" ? "price not known" : aboutCost(p.usd) + " per read";
  return model + " · " + price;
}

/**
 * Under the convert button, with a reader that is ready: its price line (the model, named once) and then what goes,
 * which points at that line rather than naming the model again. A picture is read by no model: no price line.
 */
export function sheetLines(want: Want, reader: { readonly model: string; readonly perRead: PerRead } | null): { readonly price: string; readonly goes: string } | null {
  if (want === "image" || reader === null) return null;
  return { price: perReadWords(reader.model, reader.perRead), goes: "Only a picture of this section goes there, nothing else on the page. Your ink stays." };
}

/**
 * Where the pill's Text opens its box: just under the last ink written here when that is in view (the place the pen
 * was), else the middle of the view. Page units throughout.
 */
export function typeSpot(
  last: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
  seen: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
  centre: { readonly x: number; readonly y: number },
  gap: number,
): { x: number; y: number } {
  if (last === null) return { x: centre.x, y: centre.y };
  const at = { x: last.x, y: last.y + last.h + gap };
  const inView = at.x >= seen.minX && at.x <= seen.maxX && at.y >= seen.minY && at.y <= seen.maxY;
  return inView ? at : { x: centre.x, y: centre.y };
}
