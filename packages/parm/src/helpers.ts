/**
 * Pure helpers the page needs around the fold: search by name, recent projects, counts, a stable
 * sort, and the project a new page goes to.
 */
import { type KnownItem, type ParmView, pinsOf, projectOf } from "./fold.ts";
import { DEFAULT_PROJECT, type OwnedKind, type Project } from "./model.ts";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// Letters NFD does not take apart.
const LETTERS: Readonly<Record<string, string>> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };

/** A name folded for matching: no diacritics, lower case, one space between words. "Pärm" and "parm" fold the same. */
export function foldForSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[øæœßłđðþı]/g, (c) => LETTERS[c] ?? c)
    .replace(/\s+/gu, " ")
    .trim();
}

/** The projects not archived, in order. */
export function shownProjects(view: ParmView): Project[] {
  return view.projects.filter((p) => p.archived !== true);
}

export type ProjectSort = "order" | "name" | "recent";

/** A stable sort: by order key, by folded name, or by last activity, each with the id last so equal ones never swap. */
export function sortProjects(projects: readonly Project[], by: ProjectSort): Project[] {
  const tie = (a: Project, b: Project): number => cmp(a.id, b.id);
  const compare: Record<ProjectSort, (a: Project, b: Project) => number> = {
    order: (a, b) => cmp(a.order, b.order) || tie(a, b),
    name: (a, b) => cmp(foldForSearch(a.name), foldForSearch(b.name)) || cmp(a.name, b.name) || tie(a, b),
    recent: (a, b) => b.active - a.active || cmp(a.order, b.order) || tie(a, b),
  };
  return [...projects].sort(compare[by]);
}

/**
 * Projects whose name matches the query, without regard to case or diacritics: names that start with
 * it first, then names with a word that starts with it, then names that hold it; each group in
 * project order. Archived ones only when asked. An empty query matches none.
 */
export function searchProjects(view: ParmView, query: string, options: { archived?: boolean } = {}): Project[] {
  const q = foldForSearch(query);
  if (q === "") return [];
  const groups: Project[][] = [[], [], []];
  for (const p of view.projects) {
    if (p.archived === true && options.archived !== true) continue;
    const n = foldForSearch(p.name);
    if (n.startsWith(q)) groups[0]!.push(p);
    else if (n.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) groups[1]!.push(p);
    else if (n.includes(q)) groups[2]!.push(p);
  }
  return groups.flat();
}

/** The projects most lately used, not archived, at most n; ones never used are left out. */
export function recentProjects(view: ParmView, n = 5): Project[] {
  return sortProjects(shownProjects(view).filter((p) => p.active > 0), "recent").slice(0, n);
}

export interface ProjectCounts {
  readonly page: number;
  readonly explainer: number;
  readonly "tutor-talk": number;
  readonly "course-track": number;
}

/** How many of the known items each live project holds, and its pinned tracks; every live project is in the map. */
export function countsOf(view: ParmView, known: readonly KnownItem[]): Map<string, ProjectCounts> {
  const counts = new Map<string, Record<OwnedKind | "course-track", number>>();
  for (const p of view.projects) counts.set(p.id, { page: 0, explainer: 0, "tutor-talk": 0, "course-track": pinsOf(view, p.id).length });
  for (const k of known) counts.get(projectOf(view, k, k.from))![k.kind] += 1;
  return counts;
}

/**
 * The project a new page goes to: the one the person is in now, when it is live and not archived;
 * else the default project.
 */
export function suggestedProject(view: ParmView, current?: string | null): string {
  const p = current === undefined || current === null ? undefined : view.byId.get(current);
  return p !== undefined && p.archived !== true ? p.id : DEFAULT_PROJECT;
}
