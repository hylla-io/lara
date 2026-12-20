/**
 * Projects (pärm) on the page, as plain data: the answer of GET /api/projects read back into pärm's
 * view, the writes the menu makes (pärm's builders, which fill in each base from the view), and the
 * words the menu says. The server (or, inside Zephium, applet-projects.ts) folds; the page only reads
 * the view and posts one entry at a time to POST /api/projects/entry.
 */
import {
  cleanName, COLOURS, type Colour, DEFAULT_PROJECT, type Icon, ICONS, isColour, isIcon, isProjectId, type ItemMove, itemKey, moveItem, newProject, type OwnedItem, type ParmConflict, type ParmView,
  type ParmWrite, type Project, recentProjects, removeProject, type RemovedProject, restoreProject, searchProjects, setProject, shownProjects, sortProjects, undoMove,
} from "parm";

export const API_PROJECTS = "/api/projects";
export const API_PROJECTS_ENTRY = "/api/projects/entry";
/** How long a deleted project stays under More, "Recently deleted". */
export const RECENTLY_DELETED_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Counts {
  readonly page: number;
  readonly explainer: number;
  readonly "tutor-talk": number;
  readonly "course-track": number;
}

/** What the page holds of the projects: pärm's view, and the server's word on every known item. */
export interface ProjectsState {
  readonly view: ParmView;
  /** Every known item's project, by "kind:id". */
  readonly items: ReadonlyMap<string, string>;
  /** The page an explainer or tutor talk was made from, by "kind:id". */
  readonly from: ReadonlyMap<string, string>;
  readonly counts: ReadonlyMap<string, Counts>;
  readonly cursor: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const stringMap = (v: unknown): Map<string, string> => new Map(isObj(v) ? Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string") : []);

function projectOfJson(v: unknown): Project | null {
  if (!isObj(v) || !isProjectId(v.id) || typeof v.name !== "string" || typeof v.order !== "string") return null;
  return {
    id: v.id,
    name: v.name,
    order: v.order,
    ...(isColour(v.colour) ? { colour: v.colour } : {}),
    ...(isIcon(v.icon) ? { icon: v.icon } : {}),
    ...(v.archived === true ? { archived: true as const } : {}),
    ...(v.default === true ? { default: true as const } : {}),
    created: num(v.created),
    active: num(v.active),
  };
}

/** GET /api/projects (or a write's view): pärm's view again; null when the answer is not one. */
export function parseProjects(value: unknown): ProjectsState | null {
  if (!isObj(value) || value.v !== 1 || !Array.isArray(value.projects)) return null;
  const projects = value.projects.map(projectOfJson).filter((p): p is Project => p !== null);
  if (!projects.some((p) => p.id === DEFAULT_PROJECT)) return null;
  const removed = (Array.isArray(value.removed) ? value.removed : []).flatMap((r): RemovedProject[] => {
    const p = projectOfJson(r);
    return p === null || !isObj(r) ? [] : [{ ...p, removed: num(r.removed) }];
  });
  const pins = new Map<string, readonly string[]>(isObj(value.pins) ? Object.entries(value.pins).map(([k, v]) => [k, strings(v)] as const) : []);
  const heads = new Map<string, readonly string[]>(isObj(value.heads) ? Object.entries(value.heads).map(([k, v]) => [k, strings(v)] as const) : []);
  const counts = new Map<string, Counts>(
    isObj(value.counts)
      ? Object.entries(value.counts).flatMap(([k, c]) => (isObj(c) ? [[k, { page: num(c.page), explainer: num(c.explainer), "tutor-talk": num(c["tutor-talk"]), "course-track": num(c["course-track"]) }] as const] : []))
      : [],
  );
  const view: ParmView = {
    projects,
    byId: new Map(projects.map((p) => [p.id, p])),
    removed,
    placed: stringMap(value.placed),
    pins,
    heads,
    conflicts: (Array.isArray(value.conflicts) ? value.conflicts : []) as ParmConflict[],
    overLimit: value.overLimit === true,
    skipped: 0,
  };
  return { view, items: stringMap(value.items), from: stringMap(value.from), counts, cursor: typeof value.cursor === "string" ? value.cursor : "" };
}

/** A write's answer: { v, id, view }. */
export function parseEntryReply(value: unknown): { id: string; state: ProjectsState } | null {
  if (!isObj(value) || typeof value.id !== "string") return null;
  const state = parseProjects(value.view);
  return state === null ? null : { id: value.id, state };
}

/** The body of POST /api/projects/entry. */
export const entryBody = (w: ParmWrite): string => JSON.stringify({ v: 1, kind: w.kind, payload: w.payload });

/** A new project's id: ten random letters a-z, made here so it can be made offline; never "notes". */
export function newProjectId(random: () => number = Math.random): string {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  let id = "";
  while (id.length < 10) id += letters[Math.min(25, Math.floor(random() * 26))]!;
  return id === DEFAULT_PROJECT ? newProjectId(random) : id;
}

/** The project an item shows in, as the server counted it; Notes when it does not know the item. */
export const projectOfKey = (s: ProjectsState, kind: OwnedItem["kind"], id: string): string => {
  // An item the server does not count yet (a page opened but not written on) is where its moves put it.
  const at = s.items.get(itemKey({ kind, id })) ?? s.view.placed.get(itemKey({ kind, id }));
  return at !== undefined && s.view.byId.has(at) ? at : DEFAULT_PROJECT;
};

/** A project by id; Notes when it is not live. */
export const projectById = (s: ProjectsState, id: string): Project => s.view.byId.get(id) ?? s.view.byId.get(DEFAULT_PROJECT)!;

/**
 * The projects the list shows: with no query, the ones used lately first, then the rest in order
 * (archived ones only when asked); with a query, the names that match, best first.
 */
export function listedProjects(s: ProjectsState, query: string, archived = false): Project[] {
  if (query.trim() !== "") return searchProjects(s.view, query, { archived });
  const live = archived ? s.view.projects.filter((p) => p.archived === true) : shownProjects(s.view);
  const recent = archived ? [] : recentProjects(s.view, live.length);
  const seen = new Set(recent.map((p) => p.id));
  return [...recent, ...sortProjects(live.filter((p) => !seen.has(p.id)), "order")];
}

export const archivedCount = (s: ProjectsState): number => s.view.projects.filter((p) => p.archived === true).length;

/** A project's count in words: its pages, and its explainers and tutor talks when it has some. */
export function countWords(c: Counts | undefined): string {
  const n = (k: number, one: string, many: string): string => k + " " + (k === 1 ? one : many);
  if (c === undefined) return "No pages";
  const parts = [c.page === 0 ? "No pages" : n(c.page, "page", "pages")];
  if (c.explainer > 0) parts.push(n(c.explainer, "explainer", "explainers"));
  if (c["tutor-talk"] > 0) parts.push(n(c["tutor-talk"], "tutor talk", "tutor talks"));
  return parts.join(", ");
}

/** Deleted projects still kept for a restore: removed within the last 30 days, latest first. */
export function recentlyDeleted(s: ProjectsState, now: number): RemovedProject[] {
  return s.view.removed.filter((p) => now - p.removed <= RECENTLY_DELETED_DAYS * DAY_MS);
}

/** "Deleted 3 days ago", "Deleted today": when, and how long a restore stays. */
export function deletedWords(p: RemovedProject, now: number): string {
  const days = Math.floor((now - p.removed) / DAY_MS);
  const left = RECENTLY_DELETED_DAYS - days;
  return (days <= 0 ? "Deleted today" : days === 1 ? "Deleted yesterday" : "Deleted " + days + " days ago") + "; kept " + left + (left === 1 ? " more day" : " more days");
}

/** Whether to name projects at all: only once there is more than the one, Notes. */
export const usesProjects = (s: ProjectsState | null): boolean => s !== null && s.view.projects.length > 1;

/** The project names by page id, for search rows; empty while only Notes exists. */
export function pageProjectNames(s: ProjectsState | null): Map<string, string> {
  const out = new Map<string, string>();
  if (s === null || !usesProjects(s)) return out;
  for (const [key, project] of s.items) if (key.startsWith("page:")) out.set(key.slice(5), projectById(s, project).name);
  return out;
}

export const COLOUR_WORDS: Readonly<Record<Colour, string>> = {
  grey: "Grey", red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", teal: "Teal", blue: "Blue", purple: "Purple", pink: "Pink",
};
export const ICON_WORDS: Readonly<Record<Icon, string>> = {
  book: "Book", calculator: "Calculator", flask: "Flask", globe: "Globe", music: "Music", heart: "Heart", home: "Home", briefcase: "Briefcase", pencil: "Pencil", star: "Star", leaf: "Leaf", code: "Code",
};
export { COLOURS, ICONS };

// ---- the writes, each one entry ------------------------------------------------------------------

/** A new project named as typed (cleaned: one line, trimmed, at most 80 characters); null when nothing is left of the name. */
export function makeProject(s: ProjectsState, typed: string, random?: () => number): ParmWrite | null {
  const name = cleanName(typed);
  return name === "" ? null : newProject(s.view, newProjectId(random), { name });
}
/** A new name for a project; null when nothing is left of it. */
export function renameProject(s: ProjectsState, id: string, typed: string): ParmWrite | null {
  const name = cleanName(typed);
  return name === "" ? null : setProject(s.view, id, { name });
}
export const colourProject = (s: ProjectsState, id: string, colour: Colour | null): ParmWrite => setProject(s.view, id, { colour });
export const iconProject = (s: ProjectsState, id: string, icon: Icon | null): ParmWrite => setProject(s.view, id, { icon });
export const archiveProject = (s: ProjectsState, id: string, archived: boolean): ParmWrite => setProject(s.view, id, { archived });
export const deleteProject = (s: ProjectsState, id: string): ParmWrite => removeProject(s.view, id);
export const bringBack = (s: ProjectsState, id: string): ParmWrite => restoreProject(s.view, id);
/** Moves a page: from is where the server counted it, so its undo goes back there. */
export function movePage(s: ProjectsState, page: string, to: string): ParmWrite {
  const w = moveItem(s.view, { kind: "page", id: page }, to);
  return { kind: w.kind, payload: { ...w.payload, from: projectOfKey(s, "page", page) } } as ParmWrite;
}
export const undoPageMove = (s: ProjectsState, move: ParmWrite): ParmWrite => undoMove(s.view, { kind: "parm.item.move", ...(move.payload as Omit<ItemMove, "kind">) });
