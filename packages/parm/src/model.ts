/**
 * The model of pärm: projects, the default project, items, and the limits. Plain data; nothing here
 * reads a clock, a file or the network.
 *
 * A project holds what goes together: all the mathematics in one, personal notes in another. Every
 * page lives in exactly one project. Explainers and tutor talks follow the page they were made
 * from until they are moved on their own. Course tracks are pinned: a link, not ownership, so one
 * track can be pinned to many projects.
 *
 * The default project ("Notes", id DEFAULT_PROJECT) always exists, without any entry: everything
 * no entry has filed is in it, so a notebook made before projects needs no migration. It can be
 * renamed, coloured and given an icon; it cannot be removed or archived.
 */

/** The id of the default project. Reserved: no other project may take it. */
export const DEFAULT_PROJECT = "notes";
/** The default project's name until a set renames it. */
export const DEFAULT_NAME = "Notes";
/** The name of a project whose naming entry has not come yet (only seen while devices catch up). */
export const FALLBACK_NAME = "Project";
/** The default project's place in the order: the middle, so projects can go before and after it. */
export const DEFAULT_ORDER = "V";

/** Live projects at most, the default one counted. Archived ones count; removed ones do not. */
export const MAX_PROJECTS = 200;
/** The longest project name, in characters (code points). */
export const MAX_NAME = 80;
/** The most entry ids one write may name as replaced. */
export const MAX_BASE = 16;
/** The longest item id (a page id, an explainer id, a tutor talk id, a track id). */
export const MAX_ITEM_ID = 128;
/** The longest order key. */
export const MAX_ORDER_KEY = 64;
/** The host log's cap on one payload, as UTF-8 JSON (Zephium store.rs MAX_PAYLOAD_BYTES, lara-delat entry.ts). */
export const MAX_PAYLOAD_BYTES = 256 * 1024;

/** The icons a project may carry: names, drawn by the page. */
export const ICONS = ["book", "calculator", "flask", "globe", "music", "heart", "home", "briefcase", "pencil", "star", "leaf", "code"] as const;
export type Icon = (typeof ICONS)[number];

/** The colours a project may carry: names, so the page picks shades that meet contrast in each theme. */
export const COLOURS = ["grey", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type Colour = (typeof COLOURS)[number];

/** What a project can hold. A course track is pinned, never owned. */
export const ITEM_KINDS = ["page", "explainer", "tutor-talk", "course-track"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** The kinds that live in exactly one project. */
export const OWNED_KINDS = ["page", "explainer", "tutor-talk"] as const;
export type OwnedKind = (typeof OWNED_KINDS)[number];

export interface ItemRef<K extends ItemKind = ItemKind> {
  readonly kind: K;
  readonly id: string;
}
export type OwnedItem = ItemRef<OwnedKind>;

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly colour?: Colour;
  readonly icon?: Icon;
  /** Order key: projects sort by it, then by id. */
  readonly order: string;
  /** Archived: kept, with its items, but hidden from the usual lists. */
  readonly archived?: true;
  /** The default project. */
  readonly default?: true;
  /** Epoch ms of its first entry, as the writing device gave it; 0 for the default project with no entry. */
  readonly created: number;
  /** Epoch ms of the last entry that touched it: a set, a move into it, a pin. */
  readonly active: number;
}

const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Control characters and the line and paragraph separators: a name is one line.
const NOT_IN_NAME = /[\p{Cc}\u2028\u2029]/u;

/** A project id: 1 to 64 of a-z, 0-9 and -, starting with a letter or digit (the same form as a page id). */
export const isProjectId = (v: unknown): v is string => typeof v === "string" && PROJECT_ID.test(v);
export const isItemId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= MAX_ITEM_ID;
export const isIcon = (v: unknown): v is Icon => typeof v === "string" && (ICONS as readonly string[]).includes(v);
export const isColour = (v: unknown): v is Colour => typeof v === "string" && (COLOURS as readonly string[]).includes(v);
export const isItemKind = (v: unknown): v is ItemKind => typeof v === "string" && (ITEM_KINDS as readonly string[]).includes(v);
export const isOwnedKind = (v: unknown): v is OwnedKind => typeof v === "string" && (OWNED_KINDS as readonly string[]).includes(v);

/** Characters, as a person counts them: code points. */
export const nameLength = (s: string): number => [...s].length;

/** A name as kept: NFC, trimmed, 1 to MAX_NAME characters, on one line. */
export function isProjectName(v: unknown): v is string {
  return typeof v === "string" && v === v.trim() && v === v.normalize("NFC") && nameLength(v) >= 1 && nameLength(v) <= MAX_NAME && !NOT_IN_NAME.test(v);
}

/** What a person typed, made a name: NFC, runs of white space one space, trimmed, cut to MAX_NAME. Empty when nothing is left. */
export function cleanName(typed: string): string {
  const one = typed.normalize("NFC").replace(/[\p{Cc}\u2028\u2029]/gu, " ").replace(/\s+/gu, " ").trim();
  return [...one].slice(0, MAX_NAME).join("").trim();
}

/** The key an item is known by in a view: kind, a colon, id. */
export const itemKey = (item: ItemRef): string => item.kind + ":" + item.id;

/** The default project before any entry names it. */
export function defaultProject(): Project {
  return { id: DEFAULT_PROJECT, name: DEFAULT_NAME, order: DEFAULT_ORDER, default: true, created: 0, active: 0 };
}
