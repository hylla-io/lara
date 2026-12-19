/**
 * The "applet-pencil" event that Zephium or Hylla sends into the page for Apple Pencil taps
 * and squeezes. The detail is checked field by field, since it comes from outside the page.
 */

export const PENCIL_EVENT = "applet-pencil";

export interface PencilHover {
  readonly x: number;
  readonly y: number;
  readonly altitude: number;
  readonly azimuth: number;
}

export interface PencilDetail {
  readonly v: number;
  readonly kind: "tap" | "squeeze";
  readonly phase: string;
  readonly preferred: string;
  readonly hover: PencilHover | null;
  readonly time: number;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function short(value: unknown): string | null {
  return typeof value === "string" && value.length <= 64 ? value : null;
}

/** The detail as typed data, or null when it is not one this page understands. */
export function parsePencilDetail(detail: unknown): PencilDetail | null {
  if (typeof detail !== "object" || detail === null) return null;
  const d = detail as Record<string, unknown>;
  const v = num(d.v);
  const kind = d.kind === "tap" || d.kind === "squeeze" ? d.kind : null;
  const phase = d.phase === undefined ? "" : short(d.phase);
  const preferred = d.preferred === undefined ? "" : short(d.preferred);
  const time = d.time === undefined ? 0 : num(d.time);
  if (v === null || kind === null || phase === null || preferred === null || time === null) return null;
  let hover: PencilHover | null = null;
  if (typeof d.hover === "object" && d.hover !== null) {
    const h = d.hover as Record<string, unknown>;
    const [x, y, altitude, azimuth] = [num(h.x), num(h.y), num(h.altitude), num(h.azimuth)];
    if (x !== null && y !== null && altitude !== null && azimuth !== null) hover = { x, y, altitude, azimuth };
  }
  return { v, kind, phase, preferred, hover, time };
}

export function describePencil(d: PencilDetail): string {
  const hover = d.hover
    ? ` hover (${d.hover.x.toFixed(0)}, ${d.hover.y.toFixed(0)}) alt ${d.hover.altitude.toFixed(2)} az ${d.hover.azimuth.toFixed(2)}`
    : " no hover";
  return `v${d.v} ${d.kind} ${d.phase || "-"} preferred ${d.preferred || "-"}${hover} t ${d.time.toFixed(0)}`;
}

/** What a Pencil tap or squeeze does on the canvas; null for nothing. */
export type PencilAction = "eraser" | "previous" | "palette";

/**
 * The action for one applet-pencil event, as Zephium sends them (zephium-mobile pencil_event.rs):
 * the system's preferred action names it. A tap counts once, at its end (an older host sent no
 * phase); a squeeze (Pencil Pro) counts only at "ended", so one squeeze is one action. The palette
 * actions open the menu, where the tools and colours are. Hover and samples are not read here.
 */
export function pencilAction(d: PencilDetail): PencilAction | null {
  if (d.kind === "tap" ? d.phase !== "" && d.phase !== "ended" : d.phase !== "ended") return null;
  switch (d.preferred) {
    case "switch-eraser":
      return "eraser";
    case "switch-previous":
      return "previous";
    case "show-color-palette":
    case "show-ink-attributes":
    case "show-contextual-palette":
      return "palette";
    default:
      return null;
  }
}
