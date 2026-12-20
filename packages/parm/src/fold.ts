/**
 * The fold: entries in, the projects out. Pure, and it depends on the SET of entries only, never on
 * their order: two devices that hold the same entries see the same projects, whatever order sync
 * brought them in. A repeated entry (the same id) counts once. Entries of other kinds are passed
 * over; a pärm entry that does not read is skipped and counted.
 *
 * Each thing a write can change is a field: a project's name, colour, icon, order, archived and
 * life (live or removed); an item's place; a pin. Every write to a field is a version. A version
 * stops being a head when a later write to the same field names it in its base, or when its own
 * device wrote that field again (a device has always seen its own writes). The heads that are
 * left are what no one has replaced. One head: that is the value. Two or more with different
 * values: a conflict, kept, nothing lost; the value shown meanwhile is the latest head (by time,
 * then device, seq and id, so every device shows the same one). A write that resolves the conflict
 * names every head in its base.
 *
 * Removing a project touches no item. While a project is removed, its items show in the default
 * project; a restore (a set with restore, naming the remove) brings back every one not moved since.
 * The log itself is the record of where they were, so undo is exact even for moves made on another
 * device at the same time.
 */
import {
  type LogEntry, KIND_ITEM_MOVE, KIND_PIN_SET, KIND_PROJECT_REMOVE, KIND_PROJECT_SET, isParmKind, itemTarget, type ParmChange, pinTarget, type ProjectField, projectTarget,
  readParm,
} from "./entries.ts";
import { type Colour, DEFAULT_NAME, DEFAULT_ORDER, DEFAULT_PROJECT, FALLBACK_NAME, type Icon, type ItemRef, itemKey, MAX_PROJECTS, type OwnedItem, type Project } from "./model.ts";

type Value = string | boolean | null;

/** One write to one field. */
export interface Version {
  readonly id: string;
  readonly device: string;
  readonly seq: number;
  readonly time: number;
  readonly value: Value;
}

interface Write extends Version {
  readonly base: readonly string[];
}

/** A field two or more devices changed apart, each without seeing the other: every version kept. */
export interface ParmConflict {
  /** The field, as a target (entries.ts projectTarget, itemTarget, pinTarget). */
  readonly target: string;
  /** The heads, oldest first; the last is the one shown. */
  readonly versions: readonly Version[];
}

/** A removed project, kept so it can be restored. */
export interface RemovedProject extends Project {
  /** Epoch ms of the remove shown. */
  readonly removed: number;
}

export interface ParmView {
  /** Live projects (archived ones too, flagged), by order key then id. The default project is always here. */
  readonly projects: readonly Project[];
  /** The same live projects by id. */
  readonly byId: ReadonlyMap<string, Project>;
  /** Removed projects, the latest removed first. */
  readonly removed: readonly RemovedProject[];
  /** Where each moved item was put, by itemKey: as its moves say, the project perhaps removed or not yet known. */
  readonly placed: ReadonlyMap<string, string>;
  /** Tracks pinned to each project, by project id, sorted; removed projects too. */
  readonly pins: ReadonlyMap<string, readonly string[]>;
  /** The head entry ids of every field written, by target: the base a write to that field names. */
  readonly heads: ReadonlyMap<string, readonly string[]>;
  readonly conflicts: readonly ParmConflict[];
  /** More live projects than MAX_PROJECTS (devices made them apart); admit refuses another until some go. */
  readonly overLimit: boolean;
  /** Pärm entries that did not read. */
  readonly skipped: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Total order of versions: time, device, seq, id. */
export const versionOrder = (a: Version, b: Version): number => a.time - b.time || cmp(a.device, b.device) || a.seq - b.seq || cmp(a.id, b.id);

/** The heads of one field's writes, oldest first. Depends on the set of writes only. */
export function headsOf(writes: readonly Write[]): Write[] {
  const named = new Set<string>();
  for (const w of writes) for (const b of w.base) if (b !== w.id) named.add(b);
  const top = new Map<string, number>();
  for (const w of writes) top.set(w.device, Math.max(top.get(w.device) ?? 0, w.seq));
  let heads = writes.filter((w) => !named.has(w.id) && top.get(w.device) === w.seq);
  // Bases that name each other in a ring leave none: keep every write rather than lose all.
  if (heads.length === 0) heads = [...writes];
  return heads.sort(versionOrder);
}

/** Every field a change writes, with its value. */
function fieldsOf(change: ParmChange): [target: string, value: Value][] {
  switch (change.kind) {
    case KIND_PROJECT_SET: {
      const out: [string, Value][] = [];
      const f = (field: ProjectField, v: Value | undefined): void => {
        if (v !== undefined) out.push([projectTarget(change.project, field), v]);
      };
      f("name", change.name);
      f("colour", change.colour);
      f("icon", change.icon);
      f("order", change.order);
      f("archived", change.archived);
      f("life", change.restore === true ? "live" : undefined);
      return out;
    }
    case KIND_PROJECT_REMOVE:
      return [[projectTarget(change.project, "life"), "removed"]];
    case KIND_ITEM_MOVE:
      return [[itemTarget(change.item), change.to]];
    case KIND_PIN_SET:
      return [[pinTarget(change.project, change.track), change.pinned]];
  }
}

/** Folds the log's entries into projects. Pure; the order of entries does not matter. */
export function fold(entries: Iterable<LogEntry>): ParmView {
  const seen = new Set<string>();
  const writes = new Map<string, Write[]>();
  const projectIds = new Set<string>([DEFAULT_PROJECT]);
  const created = new Map<string, number>();
  const active = new Map<string, number>();
  const items = new Map<string, OwnedItem>();
  const pinTargets = new Map<string, { project: string; track: string }>();
  let skipped = 0;
  const touch = (project: string, time: number): void => {
    active.set(project, Math.max(active.get(project) ?? 0, time));
  };
  for (const entry of entries) {
    if (!isParmKind(entry.kind) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    let change: ParmChange;
    try {
      change = readParm(entry.kind, entry.payload);
    } catch {
      skipped += 1;
      continue;
    }
    if (change.kind === KIND_PROJECT_SET) {
      projectIds.add(change.project);
      created.set(change.project, Math.min(created.get(change.project) ?? Infinity, entry.time));
      touch(change.project, entry.time);
    } else if (change.kind === KIND_PROJECT_REMOVE) touch(change.project, entry.time);
    else if (change.kind === KIND_ITEM_MOVE) {
      items.set(itemTarget(change.item), change.item);
      touch(change.to, entry.time);
    } else {
      pinTargets.set(pinTarget(change.project, change.track), { project: change.project, track: change.track });
      touch(change.project, entry.time);
    }
    for (const [target, value] of fieldsOf(change)) {
      const w: Write = { id: entry.id, device: entry.device, seq: entry.seq, time: entry.time, value, base: change.base };
      const list = writes.get(target);
      if (list) list.push(w);
      else writes.set(target, [w]);
    }
  }

  const heads = new Map<string, readonly string[]>();
  const shown = new Map<string, Write>();
  const conflicts: ParmConflict[] = [];
  for (const [target, list] of writes) {
    const h = headsOf(list);
    heads.set(target, h.map((w) => w.id));
    shown.set(target, h[h.length - 1]!);
    if (new Set(h.map((w) => JSON.stringify(w.value))).size > 1) conflicts.push({ target, versions: h.map(({ base: _base, ...v }) => v) });
  }
  conflicts.sort((a, b) => cmp(a.target, b.target));
  const value = (target: string): Value | undefined => shown.get(target)?.value;

  const live: Project[] = [];
  const removed: RemovedProject[] = [];
  for (const id of projectIds) {
    const isDefault = id === DEFAULT_PROJECT;
    const name = value(projectTarget(id, "name"));
    const colour = value(projectTarget(id, "colour"));
    const icon = value(projectTarget(id, "icon"));
    const order = value(projectTarget(id, "order"));
    const p: Project = {
      id,
      name: typeof name === "string" ? name : isDefault ? DEFAULT_NAME : FALLBACK_NAME,
      ...(typeof colour === "string" ? { colour: colour as Colour } : {}),
      ...(typeof icon === "string" ? { icon: icon as Icon } : {}),
      order: typeof order === "string" ? order : isDefault ? DEFAULT_ORDER : "z",
      ...(value(projectTarget(id, "archived")) === true && !isDefault ? { archived: true as const } : {}),
      ...(isDefault ? { default: true as const } : {}),
      created: created.get(id) ?? 0,
      active: active.get(id) ?? 0,
    };
    const life = shown.get(projectTarget(id, "life"));
    if (!isDefault && life?.value === "removed") removed.push({ ...p, removed: life.time });
    else live.push(p);
  }
  live.sort((a, b) => cmp(a.order, b.order) || cmp(a.id, b.id));
  removed.sort((a, b) => b.removed - a.removed || cmp(a.id, b.id));

  const placed = new Map<string, string>();
  for (const [target, item] of items) placed.set(itemKey(item), value(target) as string);
  const pinLists = new Map<string, string[]>();
  for (const [target, { project, track }] of pinTargets) {
    if (value(target) !== true) continue;
    const list = pinLists.get(project);
    if (list) list.push(track);
    else pinLists.set(project, [track]);
  }
  for (const list of pinLists.values()) list.sort(cmp);

  return {
    projects: live,
    byId: new Map(live.map((p) => [p.id, p])),
    removed,
    placed,
    pins: pinLists,
    heads,
    conflicts,
    overLimit: live.length > MAX_PROJECTS,
    skipped,
  };
}

/** An item the caller knows of, and for an explainer or tutor talk the page it was made from. */
export interface KnownItem extends OwnedItem {
  readonly from?: string;
}

/**
 * Where an item's moves put it, or for an explainer or tutor talk never moved, where its page was
 * put; null when nothing has moved it (it is in the default project). The project may be removed.
 */
export function placeOf(view: ParmView, item: OwnedItem, from?: string): string | null {
  const own = view.placed.get(itemKey(item));
  if (own !== undefined) return own;
  if (item.kind !== "page" && from !== undefined) return view.placed.get(itemKey({ kind: "page", id: from })) ?? null;
  return null;
}

/** The project an item shows in: where it was put, or the default project when that is removed, unknown or nothing moved it. */
export function projectOf(view: ParmView, item: OwnedItem, from?: string): string {
  const place = placeOf(view, item, from);
  return place !== null && view.byId.has(place) ? place : DEFAULT_PROJECT;
}

/** The known items that show in a project, in the order given. */
export function itemsOf(view: ParmView, project: string, known: readonly KnownItem[]): KnownItem[] {
  return known.filter((k) => projectOf(view, k, k.from) === project);
}

/** The known items a removed project held: what a restore brings back (the ones not moved since). */
export function heldBy(view: ParmView, project: string, known: readonly KnownItem[]): KnownItem[] {
  return known.filter((k) => placeOf(view, k, k.from) === project);
}

/** The tracks pinned to a live project. */
export function pinsOf(view: ParmView, project: string): readonly string[] {
  return view.byId.has(project) ? (view.pins.get(project) ?? []) : [];
}

/** The live projects a track is pinned to, in project order. */
export function projectsPinning(view: ParmView, track: string): Project[] {
  return view.projects.filter((p) => view.pins.get(p.id)?.includes(track) === true);
}

/** The head entry ids of the fields given: what a write to them names as its base. */
export function baseFor(view: ParmView, targets: readonly string[]): string[] {
  const out = new Set<string>();
  for (const t of targets) for (const id of view.heads.get(t) ?? []) out.add(id);
  return [...out].sort(cmp);
}

/** An item as a reference, for callers holding a key. */
export function itemOfKey(key: string): ItemRef | null {
  const i = key.indexOf(":");
  if (i <= 0) return null;
  const kind = key.slice(0, i);
  const id = key.slice(i + 1);
  return kind === "page" || kind === "explainer" || kind === "tutor-talk" || kind === "course-track" ? { kind, id } : null;
}
