/**
 * A note's project, as the notebook's ≡ menu shows it: under the page's name, one quiet chip with the project's icon
 * and name that leads to that project in the Library (library-page.ts), where projects are made, changed and moved
 * between. The notebook itself keeps only what it needs of projects: the page's own (for New page, the tutor's tag and
 * the page opened after a delete).
 *
 * Read from GET /api/projects (inside ro, answered from the host's log); a page made here goes into this page's
 * project by one pärm entry posted to /api/projects/entry.
 */
import { DEFAULT_PROJECT } from "parm";
import type { Answer } from "./dom.ts";
import { el } from "./dom.ts";
import { libraryHref } from "./library-data.ts";
import { API_PROJECTS, API_PROJECTS_ENTRY, entryBody, movePage, parseEntryReply, parseProjects, projectById, projectOfKey, type ProjectsState, usesProjects } from "./projects-data.ts";
import { projectIcon, projectTag } from "./projects-view.ts";

export interface NoteProjectDeps {
  /** The page shown. */
  readonly page: string;
  readonly get: (path: string) => Promise<Answer>;
  readonly post: (path: string, body: string) => Promise<Answer>;
}

export interface NoteProject {
  /** The chip: a link to this page's project in the Library; hidden until the projects are read. */
  readonly chip: HTMLAnchorElement;
  load(): Promise<void>;
  /** The page's project (Notes before the projects are read). */
  current(): string;
  /** Whether a page is in this page's project (every page, before the projects are known). */
  holds(page: string): boolean;
  /** The quiet tag of this page's project, for a tutor talk about it; null while only Notes exists. */
  pageTag(): HTMLElement | null;
  /** A page just made goes into this page's project; false when that write failed (it is then in Notes). */
  placeNewPage(page: string): Promise<boolean>;
}

/** Where the chip leads: the Library at the project, with this page's tile in focus. */
export const chipHref = (project: string, page: string): string => libraryHref({ project, from: page });

export function createNoteProject(deps: NoteProjectDeps): NoteProject {
  let state: ProjectsState | null = null;
  const here = (): string => (state === null ? DEFAULT_PROJECT : projectOfKey(state, "page", deps.page));

  const chipIcon = el("span", { class: "proj-chip-i" });
  const chipName = el("span", { class: "proj-chip-t" });
  const chip = el("a", { class: "proj-chip", attrs: { id: "project-chip", href: chipHref(DEFAULT_PROJECT, deps.page) } }, [chipIcon, chipName, el("span", { class: "proj-chip-go", text: "\u203a", attrs: { "aria-hidden": "true" } })]);
  chip.hidden = true;

  function paint(): void {
    if (state === null) return;
    const p = projectById(state, here());
    chip.hidden = false;
    chipIcon.replaceChildren(projectIcon(p, true));
    chipName.textContent = p.name;
    chip.href = chipHref(p.id, deps.page);
    chip.setAttribute("aria-label", "Project: " + p.name + ". Open it in the Library");
  }

  return {
    chip,
    async load() {
      const answer = await deps.get(API_PROJECTS);
      const got = answer.status === 200 ? parseProjects(answer.body) : null;
      if (got === null) return;
      state = got;
      paint();
    },
    current: here,
    holds: (page) => state === null || projectOfKey(state, "page", page) === here(),
    pageTag: () => (state !== null && usesProjects(state) ? projectTag(projectById(state, here())) : null),
    async placeNewPage(page) {
      const to = here();
      if (state === null || to === DEFAULT_PROJECT) return true;
      const answer = await deps.post(API_PROJECTS_ENTRY, entryBody(movePage(state, page, to)));
      const got = answer.status === 200 ? parseEntryReply(answer.body) : null;
      if (got === null) return false;
      state = got.state;
      return true;
    },
  };
}
