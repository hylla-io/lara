/**
 * Projects in the notebook's ≡ menu. Under the page's name, one chip names the project ("Math ›");
 * pressing it opens Projects in place: the ones used lately first, a field to find one, each with
 * its count, which opens its pages (the Pages row then lists that project's pages, and New page
 * lands in it). Below the list, "New project" and "Move this page…". A project's ⋯ holds Rename,
 * Colour, Icon, Archive and Delete; Delete has Undo, and a deleted project's pages show in Notes,
 * never deleted. Deleted projects stay under More, "Recently deleted", for 30 days.
 *
 * Every change is one pärm entry posted to /api/projects/entry (inside Zephium, answered from the
 * host log); the answer is the new view, drawn at once.
 */
import { COLOURS, DEFAULT_PROJECT, ICONS, type ParmWrite, type Project } from "parm";
import { canvasIcon } from "./canvas-icons.ts";
import { type Answer, el } from "./dom.ts";
import {
  API_PROJECTS, API_PROJECTS_ENTRY, archivedCount, archiveProject, bringBack, COLOUR_WORDS, colourProject, countWords, deletedWords, deleteProject, entryBody, ICON_WORDS, iconProject,
  listedProjects, makeProject, usesProjects, movePage, parseEntryReply, parseProjects, projectById, projectOfKey, type ProjectsState, recentlyDeleted, renameProject, undoPageMove,
} from "./projects-data.ts";
import { projectIcon, projectTag } from "./projects-view.ts";

export interface ProjectsMenuDeps {
  /** The page shown. */
  readonly page: string;
  /** Its name, as the menu says it. */
  readonly pageName: () => string;
  readonly get: (path: string) => Promise<Answer>;
  readonly post: (path: string, body: string) => Promise<Answer>;
  readonly announce: (words: string) => void;
  /** Says a failure on the page. */
  readonly say: (words: string) => void;
  /**
   * A short note on the page with its buttons (Undo), as a deleted page's. closeMenu false: the menu was closed and
   * opened again while the answer was on its way, so the note leaves that new opening alone.
   */
  readonly note: (words: string, actions: HTMLButtonElement[], closeMenu?: boolean) => void;
  /** How many times the menu (the panel this sits in) has been opened; left out: every answer is taken as the same opening. */
  readonly menuOpens?: () => number;
  readonly hideNote: () => void;
  /** The projects changed: the Pages row is drawn again. */
  readonly changed: () => void;
  /** Opens the Pages row (a project was picked). */
  readonly showPages: () => void;
  readonly now: () => number;
}

export interface ProjectsMenu {
  readonly chip: HTMLButtonElement;
  readonly view: HTMLElement;
  /** More, "Recently deleted"; hidden while none is. */
  readonly deleted: HTMLElement;
  load(): Promise<void>;
  /** The project the menu is in: the page's own, until another is picked. */
  current(): string;
  currentName(): string;
  /** The Pages row's note: the project's name, once there is more than Notes, and how many pages. */
  pagesWords(n: number): string;
  /** Whether a page shows in the project the menu is in (every page, before the projects are known). */
  holds(page: string): boolean;
  /** The quiet tag of this page's project, for a tutor talk about it; null while only Notes exists. */
  pageTag(): HTMLElement | null;
  /** A page just made goes into the project the menu is in; false when that write failed. */
  placeNewPage(page: string): Promise<boolean>;
  close(): void;
}

const FAILED = "That did not work. Try again.";
/** How long Undo stands after a project is deleted or a page moved, as after a page is deleted. */
export const UNDO_MS = 8000;

export function createProjectsMenu(deps: ProjectsMenuDeps): ProjectsMenu {
  let state: ProjectsState | null = null;
  let current: string | null = null;
  let query = "";
  let archived = false;
  let moving = false;
  let creating = false;
  /** The project whose ⋯ is open, and what of it is being changed. */
  let open: { id: string; edit: "rename" | "colour" | "icon" | null } | null = null;

  const chipName = el("span", { class: "proj-chip-t" });
  const chipIcon = el("span", { class: "proj-chip-i" });
  const chip = el("button", { class: "proj-chip", attrs: { type: "button", id: "project-chip", "aria-expanded": "false", "aria-controls": "projects" } }, [chipIcon, chipName, el("span", { class: "proj-chip-go", text: "›", attrs: { "aria-hidden": "true" } })]);
  chip.hidden = true;

  const heading = el("h3", { class: "sect-h", text: "Projects", attrs: { id: "projects-h" } });
  const find = el("input", { attrs: { id: "project-find", type: "text", autocomplete: "off", maxlength: "80", placeholder: "Find a project", "aria-label": "Find a project", enterkeyhint: "search" } });
  const findBox = el("div", { class: "field proj-find" }, [canvasIcon("search", true), find]);
  const list = el("ul", { class: "rows proj-list", attrs: { id: "project-list", "aria-labelledby": "projects-h" } });
  const empty = el("p", { class: "small muted proj-empty", attrs: { id: "project-none" } });
  const archivedToggle = el("button", { class: "btn quiet", attrs: { type: "button", id: "project-archived", "aria-pressed": "false" } });
  const newButton = el("button", { class: "btn", attrs: { type: "button", id: "project-new" } }, [canvasIcon("plus", true), "New project"]);
  const moveButton = el("button", { class: "btn", attrs: { type: "button", id: "project-move" } }, ["Move this page…"]);
  const cancelMove = el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", id: "project-move-cancel" } });
  const newInput = el("input", { attrs: { id: "project-new-name", type: "text", maxlength: "80", autocomplete: "off", "aria-label": "Name of the new project" } });
  const newForm = el("form", { class: "field rename proj-new", attrs: { id: "project-new-form" } }, [
    newInput,
    el("button", { class: "btn primary", text: "Make", attrs: { type: "submit" } }),
    el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", id: "project-new-cancel" } }),
  ]);
  const actions = el("div", { class: "btns proj-btns" }, [newButton, moveButton, archivedToggle, cancelMove]);
  const view = el("section", { class: "proj-view", attrs: { id: "projects", "aria-labelledby": "projects-h" } }, [heading, findBox, list, empty, newForm, actions]);
  view.hidden = true;

  const deletedList = el("ul", { class: "rows", attrs: { id: "deleted-projects-list", "aria-label": "Projects deleted in the last 30 days" } });
  const deletedNote = el("span", { class: "muted small" });
  const deleted = el("details", { class: "more", attrs: { id: "deleted-projects" } }, [
    el("summary", {}, [el("span", { class: "t" }, [el("b", { text: "Recently deleted" }), deletedNote])]),
    el("div", { class: "body" }, [el("p", { class: "small muted", text: "Deleted projects stay here for 30 days. Their pages are in Notes; Restore puts them back." }), deletedList]),
  ]);
  deleted.hidden = true;

  /** The project this page is in. */
  const pageProject = (): string => (state === null ? DEFAULT_PROJECT : projectOfKey(state, "page", deps.page));
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  /** The note with Undo, taken away again after a while (or when its Undo is pressed). */
  const undoNote = (words: string, undo: HTMLButtonElement, sameOpening = true): void => {
    if (noteTimer !== null) clearTimeout(noteTimer);
    deps.note(words, [undo], sameOpening);
    // Focus goes to Undo only when the menu that asked is the one closing; a menu opened since keeps its focus.
    if (sameOpening) undo.focus();
    else deps.announce(words);
    noteTimer = setTimeout(() => {
      noteTimer = null;
      if (undo.isConnected) deps.hideNote();
    }, UNDO_MS);
  };
  const here = (): string => (state === null ? DEFAULT_PROJECT : current !== null && state.view.byId.has(current) ? current : projectOfKey(state, "page", deps.page));
  const nameOf = (id: string): string => (state === null ? "Notes" : projectById(state, id).name);

  async function write(w: ParmWrite | null): Promise<string | null> {
    if (w === null) return null;
    const answer = await deps.post(API_PROJECTS_ENTRY, entryBody(w));
    const got = answer.status === 200 ? parseEntryReply(answer.body) : null;
    if (got === null) {
      const message = typeof (answer.body as { message?: unknown } | null)?.message === "string" ? (answer.body as { message: string }).message : null;
      deps.say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : answer.status === 404 ? "Lära on your Mac cannot keep projects yet." : answer.status === 409 && message !== null ? message : FAILED);
      return null;
    }
    state = got.state;
    paint();
    deps.changed();
    return got.id;
  }

  function setOpen(next: boolean): void {
    view.hidden = !next;
    chip.setAttribute("aria-expanded", String(next));
    if (!next) {
      moving = false;
      creating = false;
      open = null;
      query = "";
      find.value = "";
      archived = false;
    }
    paint();
  }

  /** The chip: this page's project, its icon and name. */
  function paintChip(): void {
    if (state === null) {
      chip.hidden = true;
      return;
    }
    const p = projectById(state, pageProject());
    chip.hidden = false;
    chipIcon.replaceChildren(projectIcon(p, true));
    chipName.textContent = p.name;
    chip.setAttribute("aria-label", "Project: " + p.name + ". Projects");
  }

  function optionsOf(p: Project): HTMLElement {
    const s = state!;
    const acts = el("div", { class: "btns proj-acts", attrs: { id: "project-acts-" + p.id } });
    const edit = open?.id === p.id ? open.edit : null;
    if (edit === "rename") {
      const input = el("input", { attrs: { type: "text", maxlength: "80", autocomplete: "off", "aria-label": "New name for " + p.name, "data-act": "project-name" } });
      input.value = p.name;
      const form = el("form", { class: "field rename" }, [input, el("button", { class: "btn primary", text: "Save", attrs: { type: "submit" } }), el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button" } })]);
      form.querySelector<HTMLButtonElement>('button[type="button"]')!.addEventListener("click", () => editTo(p.id, null));
      form.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        editTo(p.id, null);
      });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const w = renameProject(s, p.id, input.value);
        if (w === null) return deps.say("A project needs a name.");
        void write(w).then((id) => {
          if (id === null) return;
          open = null;
          paint();
          deps.announce("Renamed to " + nameOf(p.id) + ".");
        });
      });
      acts.append(form);
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      return acts;
    }
    if (edit === "colour") {
      const group = el("div", { class: "proj-swatches", attrs: { role: "group", "aria-label": "Colour of " + p.name } });
      for (const c of [null, ...COLOURS]) {
        const b = el("button", { class: "proj-sw", attrs: { type: "button", "aria-pressed": String((p.colour ?? null) === c), "aria-label": c === null ? "No colour" : COLOUR_WORDS[c], "data-colour-pick": c ?? "none" } }, [el("i", { class: c === null ? "" : "proj-i", attrs: { "data-colour": c ?? "none" } })]);
        b.addEventListener("click", () => void write(colourProject(s, p.id, c)).then((id) => id !== null && deps.announce(c === null ? "No colour." : COLOUR_WORDS[c] + ".")));
        group.append(b);
      }
      acts.append(group, doneButton(p.id));
      return acts;
    }
    if (edit === "icon") {
      const group = el("div", { class: "proj-icons", attrs: { role: "group", "aria-label": "Icon of " + p.name } });
      for (const icon of [null, ...ICONS]) {
        const b = el("button", { class: "proj-ic", attrs: { type: "button", "aria-pressed": String((p.icon ?? null) === icon), "aria-label": icon === null ? "No icon" : ICON_WORDS[icon], "data-icon-pick": icon ?? "none" } }, [
          projectIcon({ ...(icon === null ? {} : { icon }), ...(p.colour === undefined ? {} : { colour: p.colour }) }),
        ]);
        b.addEventListener("click", () => void write(iconProject(s, p.id, icon)).then((id) => id !== null && deps.announce(icon === null ? "No icon." : ICON_WORDS[icon] + ".")));
        group.append(b);
      }
      acts.append(group, doneButton(p.id));
      return acts;
    }
    const button = (text: string, act: string, run: () => void, cls = "btn quiet"): HTMLButtonElement => {
      const b = el("button", { class: cls, text, attrs: { type: "button", "data-act": act } });
      b.addEventListener("click", run);
      return b;
    };
    acts.append(button("Rename", "project-rename", () => editTo(p.id, "rename")), button("Colour", "project-colour", () => editTo(p.id, "colour")), button("Icon", "project-icon", () => editTo(p.id, "icon")));
    if (p.default !== true) {
      acts.append(
        button(p.archived === true ? "Unarchive" : "Archive", "project-archive", () => void archive(p)),
        button("Delete", "project-delete", () => void remove(p), "btn quiet danger"),
      );
    }
    return acts;
  }

  function doneButton(id: string): HTMLButtonElement {
    const b = el("button", { class: "btn quiet", text: "Done", attrs: { type: "button", "data-act": "project-done" } });
    b.addEventListener("click", () => editTo(id, null));
    return b;
  }

  function editTo(id: string, edit: "rename" | "colour" | "icon" | null): void {
    open = { id, edit };
    paint();
    if (edit === null) list.querySelector<HTMLButtonElement>('[data-act="project-options"][data-for="' + id + '"]')?.focus();
  }

  async function archive(p: Project): Promise<void> {
    const to = p.archived !== true;
    const started = open;
    if ((await write(archiveProject(state!, p.id, to))) === null) return;
    if (to && here() === p.id) current = DEFAULT_PROJECT;
    // A late answer closes only the ⋯ that asked: one opened since (on a slow link) stays open.
    if (open === started) open = null;
    paint();
    deps.changed();
    deps.announce(to ? "Archived " + p.name + ". It is kept, out of the list." : p.name + " is back in the list.");
  }

  /** The opening of the menu now, to tell a late answer from one the same opening waits for. */
  const opening = (): number | null => deps.menuOpens?.() ?? null;

  async function remove(p: Project): Promise<void> {
    const started = open;
    const openedAt = opening();
    if ((await write(deleteProject(state!, p.id))) === null) return;
    if (here() === p.id) current = DEFAULT_PROJECT;
    // A late answer closes only the ⋯ that asked: one opened since (on a slow link) stays open.
    if (open === started) open = null;
    paint();
    deps.changed();
    const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-project-delete" } });
    undo.addEventListener("click", () => {
      deps.hideNote();
      void restore(p.id);
    });
    undoNote("Deleted " + p.name + ". Its pages are in Notes.", undo, opening() === openedAt);
  }

  async function restore(id: string): Promise<void> {
    const name = state?.view.removed.find((r) => r.id === id)?.name ?? "The project";
    if ((await write(bringBack(state!, id))) === null) return;
    deps.announce(name + " is back, with its pages.");
  }

  async function moveTo(to: string): Promise<void> {
    const s = state!;
    const w = movePage(s, deps.page, to);
    if ((await write(w)) === null) return;
    current = to;
    setOpen(false);
    paintChip();
    deps.changed();
    const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-project-move" } });
    undo.addEventListener("click", () => {
      deps.hideNote();
      void write(undoPageMove(state!, w)).then((id) => {
        if (id === null) return;
        current = pageProject();
        paint();
        deps.changed();
        deps.announce(deps.pageName() + " is back in " + nameOf(current) + ".");
      });
    });
    undoNote("Moved " + deps.pageName() + " to " + nameOf(to) + ".", undo);
  }

  function rowOf(p: Project): HTMLElement {
    const s = state!;
    const counts = s.counts.get(p.id);
    const isHere = p.id === here();
    const pick = el("button", { class: "row", attrs: { type: "button", "data-project": p.id } }, [
      projectIcon(p),
      el("span", { class: "t" }, [el("b", { text: p.name }), el("span", { text: countWords(counts) })]),
    ]);
    if (isHere && !moving) pick.setAttribute("aria-current", "true");
    pick.addEventListener("click", () => {
      if (moving) return void moveTo(p.id);
      current = p.id;
      setOpen(false);
      paintChip();
      deps.changed();
      deps.showPages();
      deps.announce(p.name + ": " + countWords(counts) + ".");
    });
    const line = el("div", { class: "proj-line" }, [pick]);
    const li = el("li", { class: "proj-row" }, [line]);
    if (!moving) {
      const isOpen = open?.id === p.id;
      const opts = el("button", { class: "btn icon quiet", attrs: { type: "button", "aria-label": "Options for " + p.name, "aria-expanded": String(isOpen), "aria-controls": "project-acts-" + p.id, "data-act": "project-options", "data-for": p.id } }, [canvasIcon("more", true)]);
      opts.addEventListener("click", () => {
        open = isOpen ? null : { id: p.id, edit: null };
        paint();
        list.querySelector<HTMLButtonElement>('[data-act="project-options"][data-for="' + p.id + '"]')?.focus();
      });
      line.append(opts);
      if (isOpen) li.append(optionsOf(p));
    }
    return li;
  }

  function paint(): void {
    paintChip();
    paintDeleted();
    if (state === null || view.hidden) return;
    const s = state;
    if (archived && archivedCount(s) === 0) archived = false;
    const shown = moving ? listedProjects(s, query).filter((p) => p.id !== pageProject()) : listedProjects(s, query, archived);
    heading.textContent = moving ? "Move this page to" : archived ? "Archived projects" : "Projects";
    // Drawn again under the person's hands (an answer that came late): the control they were on keeps the focus.
    const at = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement : null;
    const again = at?.dataset.act !== undefined ? '[data-act="' + at.dataset.act + '"]' + (at.dataset.for !== undefined ? '[data-for="' + at.dataset.for + '"]' : "") : null;
    list.replaceChildren(...shown.map(rowOf));
    if (again !== null && !list.contains(document.activeElement)) list.querySelector<HTMLElement>(again)?.focus({ preventScroll: true });
    empty.hidden = shown.length > 0;
    empty.textContent = query.trim() !== "" ? "No project is called that." : moving ? "There is no other project yet. Make one with New project." : "None.";
    const nArchived = archivedCount(s);
    archivedToggle.hidden = moving || nArchived === 0;
    archivedToggle.textContent = archived ? "Back to projects" : "Archived (" + nArchived + ")";
    archivedToggle.setAttribute("aria-pressed", String(archived));
    newButton.hidden = moving || archived || creating;
    moveButton.hidden = moving || archived || creating || s.view.projects.filter((p) => p.archived !== true).length < 2;
    cancelMove.hidden = !moving;
    newForm.hidden = !creating;
  }

  function paintDeleted(): void {
    const gone = state === null ? [] : recentlyDeleted(state, deps.now());
    deleted.hidden = gone.length === 0;
    deletedNote.textContent = gone.length === 1 ? "1 project" : gone.length + " projects";
    deletedList.replaceChildren(
      ...gone.map((p) => {
        const back = el("button", { class: "btn", text: "Restore", attrs: { type: "button", "data-act": "project-restore", "aria-label": "Restore " + p.name } });
        back.addEventListener("click", () => void restore(p.id));
        return el("li", {}, [el("div", { class: "row" }, [projectIcon(p), el("span", { class: "t" }, [el("b", { text: p.name }), el("span", { text: deletedWords(p, deps.now()) })]), back])]);
      }),
    );
  }

  chip.addEventListener("click", () => {
    const next = view.hidden === true;
    setOpen(next);
    if (next) (list.querySelector<HTMLElement>('[aria-current="true"]') ?? list.querySelector<HTMLElement>("button") ?? find).focus({ preventScroll: true });
  });
  find.addEventListener("input", () => {
    query = find.value;
    paint();
  });
  archivedToggle.addEventListener("click", () => {
    archived = !archived;
    open = null;
    paint();
    archivedToggle.focus();
  });
  newButton.addEventListener("click", () => {
    creating = true;
    newInput.value = query.trim();
    paint();
    newInput.focus();
  });
  const stopCreating = (): void => {
    creating = false;
    paint();
    newButton.focus();
  };
  newForm.querySelector<HTMLButtonElement>("#project-new-cancel")!.addEventListener("click", stopCreating);
  newForm.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    stopCreating();
  });
  newForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const w = makeProject(state!, newInput.value);
    if (w === null) return deps.say("A project needs a name.");
    void write(w).then((id) => {
      if (id === null) return;
      creating = false;
      current = (w.payload as { project: string }).project;
      setOpen(false);
      deps.changed();
      deps.showPages();
      deps.announce("Made " + nameOf(current) + ". New pages go into it.");
    });
  });
  moveButton.addEventListener("click", () => {
    moving = true;
    open = null;
    paint();
    (list.querySelector<HTMLElement>("button") ?? cancelMove).focus();
  });
  cancelMove.addEventListener("click", () => {
    moving = false;
    paint();
    moveButton.focus();
  });

  return {
    chip,
    view,
    deleted,
    async load() {
      const answer = await deps.get(API_PROJECTS);
      const got = answer.status === 200 ? parseProjects(answer.body) : null;
      if (got === null) return;
      state = got;
      paint();
      deps.changed();
    },
    current: here,
    currentName: () => nameOf(here()),
    pagesWords: (n) => (state !== null && usesProjects(state) ? nameOf(here()) + ", " : "") + n + (n === 1 ? " page" : " pages"),
    pageTag: () => (state !== null && usesProjects(state) ? projectTag(projectById(state, projectOfKey(state, "page", deps.page))) : null),
    holds: (page) => state === null || projectOfKey(state, "page", page) === here(),
    async placeNewPage(page) {
      const to = here();
      if (state === null || to === DEFAULT_PROJECT) return true;
      return (await write(movePage(state, page, to))) !== null;
    },
    close: () => setOpen(false),
  };
}
