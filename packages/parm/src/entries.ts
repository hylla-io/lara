/**
 * The entries of pärm, as they go into the log: kind and payload, each payload versioned by "v".
 * Every write names its base: the ids of the entries it replaces, as the writing device saw them
 * (the heads of what it changes; see fold.ts). An empty base says it saw none: a first write.
 * A payload may carry meta.seen, the device's pull cursor, which lara-delat's conflicts() reads.
 *
 * readParm checks a payload and returns the typed change, or throws ParmError with a plain reason.
 * It checks one entry alone; admit (rules.ts) checks it against the view, such as the 200 projects.
 */
import {
  type Colour, DEFAULT_PROJECT, type Icon, isColour, isIcon, isItemId, isOwnedKind, isProjectId, isProjectName, MAX_BASE, type OwnedItem,
} from "./model.ts";
import { isOrderKey } from "./order.ts";

export const PARM_PREFIX = "parm.";
/** A project made, or changed: each field given replaces the one before. With restore, a removed project comes back. */
export const KIND_PROJECT_SET = "parm.project.set";
/** A project removed. Its items are not touched: while it is removed they show in the default project; a restore brings them back. */
export const KIND_PROJECT_REMOVE = "parm.project.remove";
/** A page, explainer or tutor talk moved to a project. */
export const KIND_ITEM_MOVE = "parm.item.move";
/** A course track pinned to a project, or unpinned. */
export const KIND_PIN_SET = "parm.pin.set";

export const PARM_KINDS = [KIND_PROJECT_SET, KIND_PROJECT_REMOVE, KIND_ITEM_MOVE, KIND_PIN_SET] as const;
export type ParmKind = (typeof PARM_KINDS)[number];
export const isParmKind = (v: unknown): v is ParmKind => typeof v === "string" && (PARM_KINDS as readonly string[]).includes(v);

export interface Meta {
  readonly seen?: string;
}

export interface ProjectSet {
  readonly kind: "parm.project.set";
  readonly v: 1;
  readonly project: string;
  readonly name?: string;
  /** null takes the colour away. */
  readonly colour?: Colour | null;
  /** null takes the icon away. */
  readonly icon?: Icon | null;
  readonly order?: string;
  readonly archived?: boolean;
  /** Brings a removed project back: its base names the remove. */
  readonly restore?: true;
  readonly base: readonly string[];
  readonly meta?: Meta;
}

export interface ProjectRemove {
  readonly kind: "parm.project.remove";
  readonly v: 1;
  readonly project: string;
  readonly base: readonly string[];
  readonly meta?: Meta;
}

export interface ItemMove {
  readonly kind: "parm.item.move";
  readonly v: 1;
  readonly item: OwnedItem;
  readonly to: string;
  /** The project it was in as the writer saw it: what an undo moves it back to. */
  readonly from?: string;
  readonly base: readonly string[];
  readonly meta?: Meta;
}

export interface PinSet {
  readonly kind: "parm.pin.set";
  readonly v: 1;
  readonly project: string;
  readonly track: string;
  readonly pinned: boolean;
  readonly base: readonly string[];
  readonly meta?: Meta;
}

export type ParmChange = ProjectSet | ProjectRemove | ItemMove | PinSet;
/** A change as a log entry's payload: the change without its kind. */
export type PayloadOf<C extends ParmChange> = Omit<C, "kind">;
/** What a writer hands the log: a kind and its payload. */
export type ParmWrite = { [C in ParmChange as C["kind"]]: { readonly kind: C["kind"]; readonly payload: PayloadOf<C> } }[ParmKind];

/** An entry of the log, as lara-delat's Entry and the host's log.since give it. */
export interface LogEntry {
  readonly id: string;
  readonly device: string;
  readonly seq: number;
  readonly time: number;
  readonly kind: string;
  readonly payload: unknown;
}

export class ParmError extends Error {
  override name = "ParmError";
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function exactKeys(value: unknown, what: string, required: readonly string[], optional: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) throw new ParmError(what + " must be an object");
  for (const k of required) if (!(k in value) || value[k] === undefined) throw new ParmError(what + " lacks " + k);
  for (const k of Object.keys(value)) if (!required.includes(k) && !optional.includes(k)) throw new ParmError(what + " has an unknown key " + k);
  return value;
}

function readBase(value: unknown, kind: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_BASE || !value.every(isItemId)) throw new ParmError(kind + ": base must be a list of at most " + MAX_BASE + " entry ids");
  return [...value] as string[];
}

function readMeta(value: unknown): Meta | undefined {
  if (value === undefined) return undefined;
  const m = exactKeys(value, "meta", [], ["seen"]);
  if (m.seen === undefined) return {};
  if (typeof m.seen !== "string" || m.seen.length > 64) throw new ParmError("meta.seen must be a cursor");
  return { seen: m.seen };
}

function project(value: unknown, kind: string): string {
  if (!isProjectId(value)) throw new ParmError(kind + ": a project id is 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
  return value;
}

const withMeta = <T extends object>(change: T, meta: Meta | undefined): T => (meta === undefined ? change : { ...change, meta });

/** Reads a payload of a pärm kind; throws ParmError on a fault. */
export function readParm(kind: string, payload: unknown): ParmChange {
  switch (kind) {
    case KIND_PROJECT_SET: {
      const p = exactKeys(payload, kind, ["v", "project", "base"], ["name", "colour", "icon", "order", "archived", "restore", "meta"]);
      if (p.v !== 1) throw new ParmError(kind + ": v must be 1");
      const id = project(p.project, kind);
      if (p.name !== undefined && !isProjectName(p.name)) throw new ParmError(kind + ": a name is 1 to 80 characters on one line, trimmed");
      if (p.colour !== undefined && p.colour !== null && !isColour(p.colour)) throw new ParmError(kind + ": colour must be one of the named colours, or null");
      if (p.icon !== undefined && p.icon !== null && !isIcon(p.icon)) throw new ParmError(kind + ": icon must be one of the named icons, or null");
      if (p.order !== undefined && !isOrderKey(p.order)) throw new ParmError(kind + ": order must be an order key");
      if (p.archived !== undefined && typeof p.archived !== "boolean") throw new ParmError(kind + ": archived must be true or false");
      if (p.restore !== undefined && p.restore !== true) throw new ParmError(kind + ": restore can only be true");
      if (id === DEFAULT_PROJECT && p.archived === true) throw new ParmError(kind + ": the default project cannot be archived");
      if (id === DEFAULT_PROJECT && p.restore !== undefined) throw new ParmError(kind + ": the default project is never removed");
      if ([p.name, p.colour, p.icon, p.order, p.archived, p.restore].every((f) => f === undefined)) throw new ParmError(kind + ": a set changes at least one field");
      const base = readBase(p.base, kind);
      return withMeta(
        {
          kind,
          v: 1,
          project: id,
          ...(p.name !== undefined ? { name: p.name as string } : {}),
          ...(p.colour !== undefined ? { colour: p.colour as Colour | null } : {}),
          ...(p.icon !== undefined ? { icon: p.icon as Icon | null } : {}),
          ...(p.order !== undefined ? { order: p.order as string } : {}),
          ...(p.archived !== undefined ? { archived: p.archived as boolean } : {}),
          ...(p.restore !== undefined ? { restore: true as const } : {}),
          base,
        },
        readMeta(p.meta),
      );
    }
    case KIND_PROJECT_REMOVE: {
      const p = exactKeys(payload, kind, ["v", "project", "base"], ["meta"]);
      if (p.v !== 1) throw new ParmError(kind + ": v must be 1");
      const id = project(p.project, kind);
      if (id === DEFAULT_PROJECT) throw new ParmError(kind + ": the default project cannot be removed");
      return withMeta({ kind, v: 1, project: id, base: readBase(p.base, kind) }, readMeta(p.meta));
    }
    case KIND_ITEM_MOVE: {
      const p = exactKeys(payload, kind, ["v", "item", "to", "base"], ["from", "meta"]);
      if (p.v !== 1) throw new ParmError(kind + ": v must be 1");
      const it = exactKeys(p.item, kind + ": item", ["kind", "id"], []);
      if (it.kind === "course-track") throw new ParmError(kind + ": a course track is pinned, not moved");
      if (!isOwnedKind(it.kind)) throw new ParmError(kind + ": item kind must be page, explainer or tutor-talk");
      if (!isItemId(it.id)) throw new ParmError(kind + ": item id must be 1 to 128 characters");
      const to = project(p.to, kind);
      const from = p.from === undefined ? undefined : project(p.from, kind);
      return withMeta({ kind, v: 1, item: { kind: it.kind, id: it.id }, to, ...(from !== undefined ? { from } : {}), base: readBase(p.base, kind) }, readMeta(p.meta));
    }
    case KIND_PIN_SET: {
      const p = exactKeys(payload, kind, ["v", "project", "track", "pinned", "base"], ["meta"]);
      if (p.v !== 1) throw new ParmError(kind + ": v must be 1");
      const id = project(p.project, kind);
      if (!isItemId(p.track)) throw new ParmError(kind + ": track must be 1 to 128 characters");
      if (typeof p.pinned !== "boolean") throw new ParmError(kind + ": pinned must be true or false");
      return withMeta({ kind, v: 1, project: id, track: p.track, pinned: p.pinned, base: readBase(p.base, kind) }, readMeta(p.meta));
    }
    default:
      throw new ParmError("not a pärm kind: " + kind);
  }
}

/** The payload of a change, as it goes into the log. */
export function payloadOf(change: ParmChange): Record<string, unknown> {
  const { kind: _kind, ...payload } = change;
  return payload;
}

/** Reads a whole entry; null when its kind is not a pärm kind. Throws ParmError on a pärm entry that does not read. */
export function changeOf(entry: Pick<LogEntry, "kind" | "payload">): ParmChange | null {
  return isParmKind(entry.kind) ? readParm(entry.kind, entry.payload) : null;
}

/** Fields of a project a set writes, by name: each is its own target, so a rename and a new colour at once do not clash. */
export const PROJECT_FIELDS = ["name", "colour", "icon", "order", "archived", "life"] as const;
export type ProjectField = (typeof PROJECT_FIELDS)[number];

export const projectTarget = (project: string, field: ProjectField): string => "parm.project:" + project + "/" + field;
export const itemTarget = (item: OwnedItem): string => "parm.item:" + item.kind + ":" + item.id;
export const pinTarget = (project: string, track: string): string => "parm.pin:" + project + "/" + track;

/** What a change touches, as conflict targets (lara-delat's conflicts() groups entries by them). */
export function targetsOf(change: ParmChange): string[] {
  switch (change.kind) {
    case KIND_PROJECT_SET: {
      const out: string[] = [];
      if (change.name !== undefined) out.push(projectTarget(change.project, "name"));
      if (change.colour !== undefined) out.push(projectTarget(change.project, "colour"));
      if (change.icon !== undefined) out.push(projectTarget(change.project, "icon"));
      if (change.order !== undefined) out.push(projectTarget(change.project, "order"));
      if (change.archived !== undefined) out.push(projectTarget(change.project, "archived"));
      if (change.restore !== undefined) out.push(projectTarget(change.project, "life"));
      return out;
    }
    case KIND_PROJECT_REMOVE:
      return [projectTarget(change.project, "life")];
    case KIND_ITEM_MOVE:
      return [itemTarget(change.item)];
    case KIND_PIN_SET:
      return [pinTarget(change.project, change.track)];
  }
}
