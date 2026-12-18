/**
 * Sections and portals as stored entries: plain JSON values, checked on the way in, so a
 * stored or agent-made entry that is malformed is refused with a reason rather than drawn.
 */
import type { Point, Rect } from "./geom.ts";
import { type Anchor, MAX_LABEL, type Portal } from "./portals.ts";
import { CONVERT_KINDS, type ConvertKind, type ConvertResult, type Region, type Section, type SectionState } from "./sections.ts";

export class EntryError extends Error {
  override readonly name = "EntryError";
  constructor(
    readonly path: string,
    readonly problem: string,
  ) {
    super(`${path}: ${problem}`);
  }
}

type Rec = Record<string, unknown>;

function rec(v: unknown, path: string): Rec {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new EntryError(path, "must be an object");
  return v as Rec;
}

function num(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e7) throw new EntryError(path, "must be a finite number within 1e7");
  return v;
}

function str(v: unknown, path: string, max: number, allowEmpty = false): string {
  if (typeof v !== "string" || v.length > max || (!allowEmpty && v.length === 0)) throw new EntryError(path, `must be a string of at most ${max} characters`);
  return v;
}

function kind(v: unknown, path: string): ConvertKind {
  if (!(CONVERT_KINDS as readonly unknown[]).includes(v)) throw new EntryError(path, `must be one of ${CONVERT_KINDS.join(", ")}`);
  return v as ConvertKind;
}

function point(v: unknown, path: string): Point {
  const o = rec(v, path);
  return { x: num(o.x, path + ".x"), y: num(o.y, path + ".y") };
}

function rect(v: unknown, path: string): Rect {
  const o = rec(v, path);
  const r = { minX: num(o.minX, path + ".minX"), minY: num(o.minY, path + ".minY"), maxX: num(o.maxX, path + ".maxX"), maxY: num(o.maxY, path + ".maxY") };
  if (r.minX > r.maxX || r.minY > r.maxY) throw new EntryError(path, "min must not pass max");
  return r;
}

const MAX_LASSO = 5000;
const MAX_MEMBERS = 50_000;
const MAX_TEXT = 200_000;

function region(v: unknown, path: string): Region {
  const o = rec(v, path);
  switch (o.kind) {
    case "rect":
      return { kind: "rect", rect: rect(o.rect, path + ".rect") };
    case "lasso": {
      if (!Array.isArray(o.points) || o.points.length < 3 || o.points.length > MAX_LASSO) throw new EntryError(path + ".points", `must hold 3 to ${MAX_LASSO} points`);
      return { kind: "lasso", points: o.points.map((p, i) => point(p, `${path}.points[${i}]`)) };
    }
    case "open":
      return { kind: "open", anchor: point(o.anchor, path + ".anchor") };
    default:
      throw new EntryError(path + ".kind", "must be rect, lasso or open");
  }
}

function result(v: unknown, path: string): ConvertResult {
  const o = rec(v, path);
  switch (o.kind) {
    case "text":
      return { kind: "text", text: str(o.text, path + ".text", MAX_TEXT, true) };
    case "latex":
      return { kind: "latex", latex: str(o.latex, path + ".latex", MAX_TEXT, true) };
    case "lean":
      return { kind: "lean", lean: str(o.lean, path + ".lean", MAX_TEXT, true) };
    case "image":
      return { kind: "image", alt: str(o.alt, path + ".alt", 2000, true) };
    case "graph": {
      const g = rec(o.graph, path + ".graph");
      if (!Array.isArray(g.nodes) || g.nodes.length > 5000) throw new EntryError(path + ".graph.nodes", "must be an array of at most 5000");
      if (!Array.isArray(g.edges) || g.edges.length > 20000) throw new EntryError(path + ".graph.edges", "must be an array of at most 20000");
      const nodes = g.nodes.map((n, i) => {
        const r = rec(n, `${path}.graph.nodes[${i}]`);
        return { id: str(r.id, `${path}.graph.nodes[${i}].id`, 128), label: str(r.label, `${path}.graph.nodes[${i}].label`, 2000, true) };
      });
      const edges = g.edges.map((e, i) => {
        const r = rec(e, `${path}.graph.edges[${i}]`);
        const at = `${path}.graph.edges[${i}]`;
        return { from: str(r.from, at + ".from", 128), to: str(r.to, at + ".to", 128), ...(r.label === undefined ? {} : { label: str(r.label, at + ".label", 2000, true) }) };
      });
      return { kind: "graph", graph: { nodes, edges } };
    }
    default:
      throw new EntryError(path + ".kind", `must be one of ${CONVERT_KINDS.join(", ")}`);
  }
}

function state(v: unknown, path: string): SectionState {
  const o = rec(v, path);
  switch (o.state) {
    case "ink":
      return { state: "ink" };
    case "converting":
      return { state: "converting", to: kind(o.to, path + ".to"), pngKey: str(o.pngKey, path + ".pngKey", 256) };
    case "converted":
      return { state: "converted", result: result(o.result, path + ".result"), pngKey: str(o.pngKey, path + ".pngKey", 256) };
    case "failed":
      return { state: "failed", to: kind(o.to, path + ".to"), reason: str(o.reason, path + ".reason", 500, true), pngKey: str(o.pngKey, path + ".pngKey", 256) };
    default:
      throw new EntryError(path + ".state", "must be ink, converting, converted or failed");
  }
}

export interface SectionEntry {
  readonly type: "section";
  readonly v: 1;
  readonly section: Section;
}

export function sectionToEntry(section: Section): SectionEntry {
  return { type: "section", v: 1, section };
}

export function sectionFromEntry(value: unknown): Section {
  const o = rec(value, "");
  if (o.type !== "section" || o.v !== 1) throw new EntryError("type", "must be a version 1 section entry");
  const s = rec(o.section, "section");
  if (!Array.isArray(s.strokeIds) || s.strokeIds.length > MAX_MEMBERS) throw new EntryError("section.strokeIds", "must be an array of ids");
  return {
    id: str(s.id, "section.id", 128),
    region: region(s.region, "section.region"),
    strokeIds: s.strokeIds.map((id, i) => str(id, `section.strokeIds[${i}]`, 128)),
    kind: s.kind === null ? null : kind(s.kind, "section.kind"),
    status: state(s.status, "section.status"),
  };
}

function anchor(v: unknown, path: string): Anchor {
  const o = rec(v, path);
  if (o.kind === "place") {
    const scale = num(o.scale, path + ".scale");
    if (scale <= 0) throw new EntryError(path + ".scale", "must be above 0");
    return { kind: "place", x: num(o.x, path + ".x"), y: num(o.y, path + ".y"), scale };
  }
  if (o.kind === "section") return { kind: "section", sectionId: str(o.sectionId, path + ".sectionId", 128) };
  throw new EntryError(path + ".kind", "must be place or section");
}

export interface PortalEntry {
  readonly type: "portal";
  readonly v: 1;
  readonly portal: Portal;
}

export function portalToEntry(portal: Portal): PortalEntry {
  return { type: "portal", v: 1, portal };
}

export function portalFromEntry(value: unknown): Portal {
  const o = rec(value, "");
  if (o.type !== "portal" || o.v !== 1) throw new EntryError("type", "must be a version 1 portal entry");
  const p = rec(o.portal, "portal");
  if (p.by !== "person" && p.by !== "agent") throw new EntryError("portal.by", "must be person or agent");
  const created = p.created;
  if (typeof created !== "number" || !Number.isSafeInteger(created) || created < 0) throw new EntryError("portal.created", "must be milliseconds since 1970");
  return {
    id: str(p.id, "portal.id", 128),
    from: anchor(p.from, "portal.from"),
    to: anchor(p.to, "portal.to"),
    label: str(p.label, "portal.label", MAX_LABEL, true),
    by: p.by,
    created,
  };
}
