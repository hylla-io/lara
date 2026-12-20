/**
 * Projects on the Explainers place: the list can be narrowed to one project (a View choice in the ≡
 * panel, only when the explainers are in two projects or more), and an explainer made from a page
 * shows that page's project as a quiet tag. The server says each explainer's project in
 * GET /api/projects (items, from); an explainer it does not know of is in Notes.
 */
import { DEFAULT_PROJECT } from "parm";
import { getJson } from "./dom.ts";
import { API_PROJECTS, parseProjects, projectById, type ProjectsState, usesProjects } from "./projects-data.ts";
import { projectTag } from "./projects-view.ts";
import type { Shell } from "./shell.ts";

export const ALL_PROJECTS = "all";

/** An explainer's project, as the server counted it; Notes when it does not know it. */
export function explainerProject(s: ProjectsState, id: string): string {
  const at = s.items.get("explainer:" + id);
  return at !== undefined && s.view.byId.has(at) ? at : DEFAULT_PROJECT;
}

/** The View choices: All, then each project holding one of these explainers, in project order; none while they are all in one. */
export function projectViews(s: ProjectsState | null, ids: readonly string[]): { id: string; label: string }[] {
  if (s === null || !usesProjects(s)) return [];
  const holding = new Set(ids.map((id) => explainerProject(s, id)));
  if (holding.size < 2) return [];
  return [{ id: ALL_PROJECTS, label: "All" }, ...s.view.projects.filter((p) => holding.has(p.id)).map((p) => ({ id: p.id, label: p.name }))];
}

/** The tag of an explainer made from a page: its project's; null for one made elsewhere, or while only Notes exists. */
export function madeFromTag(s: ProjectsState | null, id: string): HTMLElement | null {
  if (s === null || !usesProjects(s) || !s.from.has("explainer:" + id)) return null;
  return projectTag(projectById(s, explainerProject(s, id)));
}

let chosen = ALL_PROJECTS;

export async function loadProjects(): Promise<ProjectsState | null> {
  const answer = await getJson(API_PROJECTS);
  return answer.status === 200 ? parseProjects(answer.body) : null;
}

/** Narrows the list of kept explainers (each row's link carries data-explainer) to the project chosen, and offers the choice under View. */
export function filterExplainers(shell: Pick<Shell, "views">, list: HTMLElement, s: ProjectsState | null): void {
  const links = [...list.querySelectorAll<HTMLElement>("[data-explainer]")];
  const items = projectViews(s, links.map((a) => a.dataset.explainer!));
  if (!items.some((i) => i.id === chosen)) chosen = ALL_PROJECTS;
  // While the list is narrowed, one quiet line above it says so, and where to change it.
  let note = list.parentElement?.querySelector<HTMLElement>("#explainers-by-project") ?? null;
  if (note === null) {
    note = document.createElement("p");
    note.id = "explainers-by-project";
    note.className = "small muted";
    list.before(note);
  }
  const line = note;
  const apply = (): void => {
    for (const a of links) {
      const li = a.closest("li");
      if (li !== null) li.hidden = chosen !== ALL_PROJECTS && s !== null && explainerProject(s, a.dataset.explainer!) !== chosen;
    }
    line.hidden = chosen === ALL_PROJECTS || s === null;
    line.textContent = s === null || chosen === ALL_PROJECTS ? "" : "Only " + projectById(s, chosen).name + ". The menu's View shows them all.";
  };
  apply();
  shell.views(
    items.length === 0
      ? null
      : {
          items,
          current: chosen,
          pick: (id) => {
            chosen = id;
            apply();
          },
        },
  );
}
