/**
 * The Library: the home Lära opens on, as the documents view of a notes app. Projects in a quiet side
 * column (All notes, each project with its colour and count, New project, the archived ones folded
 * away, then "Go to" the other places); the notes of the project in view as tiles with a preview of
 * the page (or as a list), newest first unless the person chose another order; one primary action,
 * New note, which makes a note in that project and opens it. On a phone the side column is the first
 * screen and a project's notes the second.
 *
 * A note's ⋯ (or a long press, or a right click, or the context menu key) holds Rename, Move to
 * project…, Duplicate, Pin and Delete (with Undo, written only when Undo has passed). Select chooses
 * several to move or delete. A tile dragged onto a project moves it there. The keyboard reaches all
 * of it: arrows move in the grid, Enter opens, F2 renames, Delete deletes with Undo.
 *
 * Everything comes through the page's server calls (dom.ts), so inside ro the pages, projects and
 * previews come from the host's log with the Mac off (applet-api.ts). The pure parts are
 * library-data.ts; the previews library-thumbs.ts.
 */
import { DEFAULT_PROJECT, type Project } from "parm";
import { API_PAGES, parsePageList, parsePageReply, removePagePath, renameBody, renamePath } from "./api.ts";
import { canvasPath, parseCanvas, parseSearch, searchPath } from "./canvas-api.ts";
import { canvasColours, inkColour } from "./canvas-look.ts";
import { canvasIcon } from "./canvas-icons.ts";
import { deviceKeep } from "./device-keep.ts";
import { type Answer, announce, el, getJson, ok, postJson, reducedMotion, sendJson } from "./dom.ts";
import {
  ALL, API_LIBRARY, API_LIBRARY_PIN, API_LIBRARY_THUMB, changedWords, chosenWords, duplicatePath, EMPTY_LIBRARY, emptyWords, type Found, foundWords, gridMove, LAST_NOTE_KEY, type Layout, LAYOUT_WORDS, type LibraryInfo,
  libraryHref, needsThumb, type Note, noteCounts, noteHref, notesOf, notesWords, parseLibrary, parseViewPrefs, PLACE_KEY, placeName, placeOf, searchNotes, shelfList, shelfOf, sideProjects, type SortBy, SORT_WORDS,
  stillShown, thumbPath, toggled, VIEW_KEY, type ViewPrefs, viewPrefsText,
} from "./library-data.ts";
import { makeThumb, type ThumbSnapshot } from "./library-thumbs.ts";
import { newNoteTitle } from "./library-data.ts";
import { paperBg, paperKey, parsePaperChoice } from "./paper.ts";
import { colourPicker, iconPicker, projectWriteFailure } from "./projects-edit.ts";
import {
  API_PROJECTS, API_PROJECTS_ENTRY, archiveProject, bringBack, COLOUR_WORDS, colourProject, deleteProject, entryBody, ICON_WORDS, iconProject, makeProject, movePage, parseEntryReply, parseProjects, projectById,
  type ProjectsState, renameProject, undoPageMove,
} from "./projects-data.ts";
import { projectIcon } from "./projects-view.ts";
import { icon as placeIcon, shownPlaces } from "./shell.ts";
import { applyTheme, THEME_KEY } from "./theme.ts";
import { inApplet, macReachable, mediaSrc } from "./transport.ts";
import { API_STROKES, parseStrokeList } from "./wire.ts";
import type { ParmWrite } from "parm";

/** How long Undo stands after a delete or a move, as in the notebook. */
const UNDO_MS = 8000;
/** A press held this long is a long press: the note lifts (to drag it) or, let go, shows its options. */
const HOLD_MS = 450;
/** Previews drawn here at once, at most. */
const DRAWING_AT_ONCE = 2;
const PHONE = "(max-width: 700px)";

// ---- the page's frame ------------------------------------------------------------------------------

applyTheme();
window.addEventListener("storage", (e) => {
  if (e.key === THEME_KEY || e.key === null) applyTheme();
});
document.title = "Library · Lära";
document.body.className = "library";
// The address is the notebook's file (index.html): its canvas, bars and styles are not the Library's.
for (const link of document.querySelectorAll<HTMLLinkElement>('link[href="/canvas.css"]')) link.remove();
const app = document.getElementById("app") ?? document.body.appendChild(el("div", { attrs: { id: "app" } }));
document.querySelector("a.skip")?.remove();
app.className = "app lib p-notebook";
app.replaceChildren();

const said = el("p", { class: "sr", attrs: { id: "announce", role: "status" } });
const skip = el("a", { class: "skip", text: "Skip to your notes", attrs: { href: "#lib-notes" } });
document.body.prepend(skip);

// ---- state -----------------------------------------------------------------------------------------

let pages: Note[] = [];
let projects: ProjectsState | null = null;
let library: LibraryInfo = EMPTY_LIBRARY;
let loaded = false;
let loadFailed: Answer | null = null;
let place = ALL;
let prefs: ViewPrefs = parseViewPrefs(deviceKeep.get(VIEW_KEY));
let lastNote: string | null = deviceKeep.get(LAST_NOTE_KEY);
let selecting = false;
let chosen = new Set<string>();
let query = "";
let found: Found[] | null = null;
let foundNote = "";
/** Notes deleted and waiting for Undo to pass: hidden now, written when the time is up. */
let deleting: { ids: string[]; timer: ReturnType<typeof setTimeout> } | null = null;
/** The note the keyboard is on (roving focus), by id. */
let current: string | null = null;
/** Phone: the second screen (a project's notes) is shown. */
let inside = false;
let pushed = false;

const isPhone = (): boolean => globalThis.matchMedia?.(PHONE).matches ?? false;

// ---- the side column: projects, then Go to -------------------------------------------------------

const sideHead = el("h1", { class: "lib-h", text: "Library", attrs: { id: "lib-h" } });
const projectList = el("ul", { class: "lib-projects", attrs: { id: "lib-projects", "aria-labelledby": "lib-projects-h" } });
const projectsHead = el("h2", { class: "sr", text: "Projects", attrs: { id: "lib-projects-h" } });
const newProjectButton = el("button", { class: "lib-proj lib-proj-new", attrs: { type: "button", id: "lib-project-new" } }, [canvasIcon("plus", true), el("span", { class: "t", text: "New project" })]);
const newProjectInput = el("input", { attrs: { id: "lib-project-name", type: "text", maxlength: "80", autocomplete: "off", "aria-label": "Name of the new project", enterkeyhint: "done" } });
const newProjectForm = el("form", { class: "field lib-proj-form", attrs: { id: "lib-project-form" } }, [
  newProjectInput,
  el("button", { class: "btn primary", text: "Make", attrs: { type: "submit" } }),
  el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", "data-act": "cancel" } }),
]);
newProjectForm.hidden = true;
const archivedList = el("ul", { class: "lib-projects", attrs: { "aria-label": "Archived projects" } });
const archivedCount = el("span", { class: "n" });
const archived = el("details", { class: "lib-archived", attrs: { id: "lib-archived" } }, [el("summary", {}, [el("span", { text: "Archived" }), archivedCount]), archivedList]);
archived.hidden = true;
const goHead = el("h2", { class: "lib-go-h", text: "Go to", attrs: { id: "lib-go-h" } });
const goList = el(
  "ul",
  { class: "lib-go", attrs: { "aria-labelledby": "lib-go-h" } },
  shownPlaces()
    .filter((p) => p.id !== "notebook")
    .map((p) => el("li", { class: p.tone }, [el("a", { attrs: { href: p.href } }, [placeIcon(p.id, true), el("span", { text: p.label })])])),
);
const side = el("nav", { class: "lib-side", attrs: { id: "lib-side", "aria-labelledby": "lib-h" } }, [sideHead, projectsHead, projectList, newProjectButton, newProjectForm, archived, goHead, goList]);

// ---- the main area: heading, tools, the notes ----------------------------------------------------

const backButton = el("button", { class: "btn quiet lib-back", attrs: { type: "button", id: "lib-back" } }, [el("span", { text: "\u2039", attrs: { "aria-hidden": "true" } }), "Projects"]);
const title = el("h2", { class: "lib-title", attrs: { id: "lib-title", tabindex: "-1" } });
const count = el("span", { class: "lib-count", attrs: { id: "lib-count" } });
const newNote = el("button", { class: "btn primary lib-new", attrs: { type: "button", id: "lib-new-note" } }, [canvasIcon("plus", true), "New note"]);
const searchInput = el("input", { attrs: { type: "search", id: "lib-search", "aria-label": "Search names and converted text", placeholder: "Search", enterkeyhint: "search", autocomplete: "off", maxlength: "200" } });
const searchBox = el("form", { class: "field lib-search", attrs: { role: "search" } }, [canvasIcon("search", true), searchInput]);
const viewButton = el("button", { class: "btn quiet lib-view-btn", attrs: { type: "button", id: "lib-view", "aria-haspopup": "menu", "aria-expanded": "false" } }, ["View"]);
const selectButton = el("button", { class: "btn quiet", attrs: { type: "button", id: "lib-select", "aria-pressed": "false" } }, ["Select"]);
const head = el("header", { class: "lib-head" }, [
  el("div", { class: "lib-titles" }, [backButton, el("div", { class: "lib-name" }, [title, count])]),
  el("div", { class: "lib-tools" }, [searchBox, viewButton, selectButton, newNote]),
]);
const status = el("p", { class: "lib-said small muted", attrs: { id: "lib-said", role: "status" } });
const retry = el("button", { class: "btn", text: "Try again", attrs: { type: "button", id: "lib-retry" } });
retry.hidden = true;
const grid = el("ul", { class: "lib-grid", attrs: { id: "lib-notes", "aria-labelledby": "lib-title", tabindex: "-1" } });
const empty = el("p", { class: "lib-empty", attrs: { id: "lib-empty" } });
empty.hidden = true;
const main = el("main", { class: "lib-main", attrs: { id: "lib-main", "aria-labelledby": "lib-title" } }, [head, status, retry, grid, empty]);

// ---- choosing several, the toast, the options ------------------------------------------------------

const chosenSaid = el("span", { class: "bar-words", attrs: { id: "lib-chosen" } });
const moveChosen = el("button", { class: "btn", text: "Move to…", attrs: { type: "button", id: "lib-chosen-move", "aria-haspopup": "menu" } });
const deleteChosen = el("button", { class: "btn quiet danger", text: "Delete", attrs: { type: "button", id: "lib-chosen-delete" } });
const selbar = el("div", { class: "lib-selbar", attrs: { role: "toolbar", "aria-label": "Chosen notes", id: "lib-selbar" } }, [chosenSaid, moveChosen, deleteChosen]);
selbar.hidden = true;
const toastText = el("span", { class: "t" });
const toast = el("div", { class: "lib-toast", attrs: { id: "lib-toast", role: "status" } }, [toastText]);
toast.hidden = true;
const menu = el("div", { class: "lib-menu", attrs: { id: "lib-menu", role: "menu", tabindex: "-1" } });
menu.hidden = true;
const scrim = el("div", { class: "lib-scrim" });
scrim.hidden = true;

app.append(side, main, selbar, toast, scrim, menu, said);

// ---- talking --------------------------------------------------------------------------------------

function say(words: string): void {
  status.textContent = words;
}
let toastTimer: ReturnType<typeof setTimeout> | null = null;
/** A short note at the bottom with its one action (Undo); it goes by itself after UNDO_MS. */
function showToast(words: string, action: HTMLButtonElement | null, done?: () => void): void {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastText.textContent = words;
  toast.replaceChildren(toastText, ...(action === null ? [] : [action]));
  toast.hidden = false;
  if (action !== null) action.focus({ preventScroll: true });
  else announce(words);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    toast.hidden = true;
    done?.();
  }, UNDO_MS);
}
function hideToast(): void {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = null;
  toast.hidden = true;
}

// ---- loading --------------------------------------------------------------------------------------

async function load(): Promise<void> {
  const [pagesAnswer, projectsAnswer, libraryAnswer] = await Promise.all([getJson(API_PAGES), getJson(API_PROJECTS), getJson(API_LIBRARY), deviceKeep.load(VIEW_KEY), deviceKeep.load(LAST_NOTE_KEY), deviceKeep.load(PLACE_KEY)]);
  prefs = parseViewPrefs(deviceKeep.get(VIEW_KEY));
  lastNote = deviceKeep.get(LAST_NOTE_KEY);
  if (!ok(pagesAnswer)) {
    loadFailed = pagesAnswer;
    loaded = true;
    return paint();
  }
  loadFailed = null;
  projects = ok(projectsAnswer) ? parseProjects(projectsAnswer.body) : projects;
  library = ok(libraryAnswer) ? parseLibrary(libraryAnswer.body) : library;
  pages = notesOf(parsePageList(pagesAnswer.body), projects, library);
  loaded = true;
}

/** The answers again (after a write elsewhere, or Try again), drawn at once. */
async function refresh(): Promise<void> {
  await load();
  paint();
}

/** Projects after a write: the answer holds the new view. */
function tookProjects(next: ProjectsState): void {
  projects = next;
  pages = notesOf(
    pages.map((n) => ({ id: n.id, title: n.title, created: n.created, updated: n.updated, strokes: n.strokes })),
    projects,
    library,
  );
}

async function writeProject(w: ParmWrite | null): Promise<string | null> {
  if (w === null) return null;
  const answer = await postJson(API_PROJECTS_ENTRY, entryBody(w));
  const got = ok(answer) ? parseEntryReply(answer.body) : null;
  if (got === null) {
    say(projectWriteFailure(answer));
    return null;
  }
  tookProjects(got.state);
  return got.id;
}

// ---- where the Library is ---------------------------------------------------------------------------

function readAddress(): { project: string | null; from: string | null } {
  const q = new URLSearchParams(location.search);
  return { project: q.get("project"), from: q.get("from") };
}

function setPlace(next: string, how: "push" | "replace" | "none" = "replace"): void {
  place = next;
  void deviceKeep.set(PLACE_KEY, next);
  chosen = new Set();
  const href = libraryHref({ project: next });
  if (how === "push") {
    history.pushState({ lib: next }, "", href);
    pushed = true;
  } else if (how === "replace") history.replaceState(history.state, "", href);
}

// ---- painting -------------------------------------------------------------------------------------

function shownNotes(): Note[] {
  const hidden = new Set(deleting?.ids ?? []);
  const live = pages.filter((n) => !hidden.has(n.id));
  if (found !== null) return found.map((f) => f.note).filter((n) => !hidden.has(n.id));
  return shelfList(shelfOf(live, place, prefs.sort, lastNote));
}

function paint(): void {
  paintSide();
  paintMain();
}

function projectRow(p: Pick<Project, "id" | "name" | "icon" | "colour"> & { archived?: true; default?: true }, n: number): HTMLLIElement {
  const isAll = p.id === ALL;
  const b = el("button", { class: "lib-proj", attrs: { type: "button", "data-place": p.id } }, [
    isAll ? canvasIcon("pages", true) : projectIcon(p, true),
    el("span", { class: "t", text: p.name }),
    el("span", { class: "n", text: String(n), attrs: { "aria-label": notesWords(n) } }),
  ]);
  if (p.id === place && found === null) b.setAttribute("aria-current", "true");
  b.addEventListener("click", () => openPlace(p.id));
  if (!isAll) b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openProjectMenu(p.id, b, { x: e.clientX, y: e.clientY });
  });
  if (!isAll) holdFor(b, (at) => openProjectMenu(p.id, b, at));
  const li = el("li", { class: "lib-proj-row" + (p.id === place ? " here" : ""), attrs: { "data-drop": p.id } }, [b]);
  // The project in view has its options at hand; the rest by a long press or a right click.
  if (!isAll && p.id === place) {
    const more = el("button", { class: "btn icon quiet lib-proj-more", attrs: { type: "button", "aria-label": "Options for " + p.name, "aria-haspopup": "menu", "data-act": "project-options" } }, [canvasIcon("more", true)]);
    more.addEventListener("click", () => openProjectMenu(p.id, more));
    li.append(more);
  }
  return li;
}

function paintSide(): void {
  const counts = noteCounts(pages.filter((n) => !(deleting?.ids ?? []).includes(n.id)));
  const { live, archived: gone } = sideProjects(projects);
  const notes = live.length === 0 ? [{ id: DEFAULT_PROJECT, name: "Notes" }] : live;
  // "All notes" only once there is more than the one project.
  const rows = notes.length > 1 ? [projectRow({ id: ALL, name: "All notes" }, counts.get(ALL) ?? 0)] : [];
  projectList.replaceChildren(...rows, ...notes.map((p) => projectRow(p, counts.get(p.id) ?? 0)));
  archived.hidden = gone.length === 0;
  archivedCount.textContent = String(gone.length);
  archivedList.replaceChildren(...gone.map((p) => projectRow(p, counts.get(p.id) ?? 0)));
}

function paintMain(): void {
  const s = projects;
  const searching = found !== null;
  app.dataset.screen = isPhone() && !inside ? "projects" : "notes";
  backButton.hidden = !isPhone();
  title.textContent = searching ? "Search" : placeName(place, s);
  const shown = shownNotes();
  // An empty project says so once, below; the heading does not repeat it.
  count.textContent = searching || shown.length === 0 ? "" : notesWords(shown.length);
  grid.dataset.layout = prefs.layout;
  grid.setAttribute("aria-label", (searching ? "Found" : placeName(place, s)) + ", " + notesWords(shown.length));
  selectButton.setAttribute("aria-pressed", String(selecting));
  selectButton.textContent = selecting ? "Done" : "Select";
  selbar.hidden = !selecting;
  if (selecting) {
    chosen = stillShown(chosen, shown);
    chosenSaid.textContent = chosenWords(chosen.size);
    moveChosen.disabled = chosen.size === 0;
    deleteChosen.disabled = chosen.size === 0;
  }
  retry.hidden = loadFailed === null;
  if (!loaded) {
    say("Opening your notes…");
    return;
  }
  if (loadFailed !== null) {
    say(loadFailed.status === null ? (inApplet() ? "Your notes could not be read on this device. Try again." : "Lära on your Mac is not answering. Try again when it is back.") : "Your notes could not be read. Try again.");
    grid.replaceChildren();
    empty.hidden = true;
    return;
  }
  say(searching ? foundNote : "");
  const focusId = grid.contains(document.activeElement) ? ((document.activeElement as HTMLElement).closest<HTMLElement>("[data-note]")?.dataset.note ?? null) : null;
  const snippets = new Map((found ?? []).map((f) => [f.note.id, f.snippet] as const));
  grid.replaceChildren(...shown.map((n, i) => tile(n, i === 0 && !searching && n.id === lastNote, snippets.get(n.id) ?? null)));
  if (current === null || !shown.some((n) => n.id === current)) current = shown[0]?.id ?? null;
  rove();
  empty.hidden = shown.length > 0 || searching;
  empty.textContent = emptyWords(place === ALL ? null : placeName(place, s));
  if (focusId !== null) focusTile(focusId);
  watchThumbs();
}

// ---- a tile ----------------------------------------------------------------------------------------

function tile(n: Note, isNext: boolean, snippet: string | null): HTMLLIElement {
  const paper = n.thumb?.paper ?? "auto";
  const thumb = el("span", { class: "lib-thumb", attrs: { "data-paper": paper === "auto" ? "auto" : "own", "data-for": n.id } });
  if (paper !== "auto") thumb.style.setProperty("--tile-paper", paper);
  const where = [...(n.pinned && snippet === null ? ["Pinned"] : []), snippet !== null ? snippet : changedWords(n.updated, Date.now())];
  if ((place === ALL || found !== null) && projects !== null && projects.view.projects.length > 1) where.push(projectById(projects, n.project).name);
  const cap = el("span", { class: "lib-cap" }, [
    ...(isNext ? [el("span", { class: "lib-next", text: "Continue" })] : []),
    el("b", { class: "lib-name", text: n.title }),
    el("span", { class: "lib-when", text: where.join(" · ") }),
  ]);
  const body = [thumb, cap];
  const open: HTMLElement = selecting
    ? el("button", { class: "lib-open", attrs: { type: "button", role: "checkbox", "aria-checked": String(chosen.has(n.id)) } }, body)
    : el("a", { class: "lib-open", attrs: { href: noteHref(n.id) } }, body);
  open.dataset.open = n.id;
  if (isNext && !selecting) open.setAttribute("aria-label", "Continue: " + n.title + ". " + where.join(", "));
  const more = el("button", { class: "btn icon quiet lib-more", attrs: { type: "button", "aria-label": "Options for " + n.title, "aria-haspopup": "menu", "data-act": "note-options" } }, [canvasIcon("more", true)]);
  more.addEventListener("click", () => openNoteMenu(n.id, more));
  const li = el("li", { class: "lib-tile" + (n.pinned ? " pinned" : "") + (isNext ? " next" : "") + (chosen.has(n.id) ? " chosen" : ""), attrs: { "data-note": n.id } }, [open, ...(selecting ? [] : [more])]);
  open.addEventListener("click", (e) => {
    if (selecting) {
      e.preventDefault();
      chosen = toggled(chosen, n.id);
      current = n.id;
      paintMain();
      return;
    }
    if (dragged) {
      e.preventDefault();
      return;
    }
    // Opened from here: the next Library opens with Continue on it.
    lastNote = n.id;
    void deviceKeep.set(LAST_NOTE_KEY, n.id);
  });
  open.addEventListener("focus", () => {
    if (current === n.id) return;
    current = n.id;
    rove();
  });
  open.addEventListener("keydown", (e) => tileKey(e, n));
  open.addEventListener("contextmenu", (e) => {
    if (selecting) return;
    e.preventDefault();
    openNoteMenu(n.id, more, { x: e.clientX, y: e.clientY });
  });
  if (!selecting) dragFrom(li, open, n, more);
  return li;
}

/** One tile in the tab order (the one the keyboard is on), with its ⋯ after it. */
function rove(): void {
  for (const o of grid.querySelectorAll<HTMLElement>(".lib-open")) {
    const here = o.dataset.open === current;
    o.tabIndex = here ? 0 : -1;
    const more = o.parentElement?.querySelector<HTMLElement>(".lib-more");
    if (more) more.tabIndex = here ? 0 : -1;
  }
}

function focusTile(id: string): void {
  current = id;
  rove();
  grid.querySelector<HTMLElement>('[data-open="' + CSS.escape(id) + '"]')?.focus({ preventScroll: false });
}

/** How many tiles a row holds now, read from where they are. */
function columns(): number {
  const tiles = [...grid.children] as HTMLElement[];
  if (tiles.length === 0) return 1;
  const top = tiles[0]!.offsetTop;
  let n = 0;
  for (const t of tiles) {
    if (t.offsetTop !== top) break;
    n++;
  }
  return Math.max(1, n);
}

function tileKey(e: KeyboardEvent, n: Note): void {
  const shown = shownNotes();
  const i = shown.findIndex((x) => x.id === n.id);
  const to = gridMove(i, e.key, prefs.layout === "list" ? 1 : columns(), shown.length);
  if (to !== null) {
    e.preventDefault();
    focusTile(shown[to]!.id);
    return;
  }
  if (selecting) return;
  if (e.key === "F2") {
    e.preventDefault();
    openNoteMenu(n.id, e.currentTarget as HTMLElement, undefined, "rename");
  } else if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    deleteNotes([n.id]);
  } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
    e.preventDefault();
    openNoteMenu(n.id, e.currentTarget as HTMLElement);
  }
}

// ---- previews: only for tiles in sight --------------------------------------------------------------

let watcher: IntersectionObserver | null = null;
const drawQueue: string[] = [];
let drawing = 0;
/** Previews drawn here this visit, by note, as an address an image can show. */
const drawn = new Map<string, string>();

function watchThumbs(): void {
  watcher?.disconnect();
  const seen = (box: HTMLElement): void => {
    watcher?.unobserve(box);
    void showThumb(box);
  };
  if (typeof IntersectionObserver === "undefined") {
    for (const box of grid.querySelectorAll<HTMLElement>(".lib-thumb")) seen(box);
    return;
  }
  watcher = new IntersectionObserver((items) => {
    for (const it of items) if (it.isIntersecting) seen(it.target as HTMLElement);
  }, { rootMargin: "200px" });
  for (const box of grid.querySelectorAll<HTMLElement>(".lib-thumb")) watcher.observe(box);
}

async function showThumb(box: HTMLElement): Promise<void> {
  const id = box.dataset.for ?? "";
  const n = pages.find((x) => x.id === id);
  if (n === undefined) return;
  const had = drawn.get(id);
  if (had !== undefined) return put(box, had);
  if (n.thumb !== null && !needsThumb(n)) {
    const src = await mediaSrc(thumbPath(n.thumb.blob));
    if (src !== null) return put(box, src);
  }
  // No preview yet (a note made before previews, or written on another device since): drawn here, from its ink.
  if (n.strokes === 0 && n.thumb === null) return;
  if (!drawQueue.includes(id)) drawQueue.push(id);
  pump();
}

function put(box: HTMLElement, src: string): void {
  if (box.querySelector("img")) return;
  const img = el("img", { attrs: { alt: "", decoding: "async", draggable: "false" } });
  img.addEventListener("load", () => box.classList.add("shown"), { once: true });
  img.src = src;
  box.append(img);
}

function pump(): void {
  while (drawing < DRAWING_AT_ONCE && drawQueue.length > 0) {
    const id = drawQueue.shift()!;
    drawing++;
    void drawFromInk(id).finally(() => {
      drawing--;
      pump();
    });
  }
  // Said on the page while previews are being drawn and kept, so a test can wait for the quiet.
  document.documentElement.toggleAttribute("data-library-drawing", drawing > 0 || drawQueue.length > 0);
}

/** A note's preview drawn from its ink and sections, shown, and kept for every device. */
async function drawFromInk(id: string): Promise<void> {
  const [strokesAnswer, canvasAnswer] = await Promise.all([getJson(API_STROKES + "?page=" + encodeURIComponent(id)), getJson(canvasPath(id))]);
  if (!ok(strokesAnswer)) return;
  const strokes = parseStrokeList(strokesAnswer.body).strokes;
  const regions = ok(canvasAnswer) ? (parseCanvas(canvasAnswer.body, id)?.regions ?? []) : [];
  const own = parsePaperChoice(localStorage.getItem(paperKey(id)));
  const cs = getComputedStyle(document.documentElement);
  const colours = canvasColours((t) => cs.getPropertyValue(t));
  const snap: ThumbSnapshot = { strokes, regions, paper: own === null ? null : paperBg(own.colour), ink: (c) => inkColour(c, colours) };
  const t = makeThumb(snap);
  if (t === null) return;
  const src = "data:image/png;base64," + t.png;
  drawn.set(id, src);
  const box = grid.querySelector<HTMLElement>('.lib-thumb[data-for="' + CSS.escape(id) + '"]');
  if (box !== null) {
    if (t.paper !== "auto") {
      box.dataset.paper = "own";
      box.style.setProperty("--tile-paper", t.paper);
    }
    put(box, src);
  }
  await sendJson("PUT", API_LIBRARY_THUMB, JSON.stringify({ of: id, png: t.png, paper: t.paper, strokes: t.strokes }));
}

// ---- options menus ----------------------------------------------------------------------------------

let menuReturn: HTMLElement | null = null;

function placeMenu(anchor: HTMLElement, at?: { x: number; y: number }): void {
  menu.hidden = false;
  scrim.hidden = false;
  if (isPhone()) {
    menu.classList.add("sheet");
    menu.style.left = "";
    menu.style.top = "";
    return;
  }
  menu.classList.remove("sheet");
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const x = at?.x ?? r.right - w;
  const y = at?.y ?? r.bottom + 4;
  menu.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + "px";
  menu.style.top = Math.max(8, Math.min(innerHeight - h - 8, y + h > innerHeight - 8 && at === undefined ? r.top - h - 4 : y)) + "px";
}

function closeMenu(returnFocus = true): void {
  if (menu.hidden) return;
  menu.hidden = true;
  scrim.hidden = true;
  menu.replaceChildren();
  viewButton.setAttribute("aria-expanded", "false");
  const back = menuReturn;
  menuReturn = null;
  if (returnFocus && back?.isConnected) back.focus({ preventScroll: true });
}

function item(label: string, act: string, run: () => void, extra: Readonly<Record<string, string>> = {}): HTMLButtonElement {
  const b = el("button", { class: "lib-item", text: label, attrs: { type: "button", role: "menuitem", "data-act": act, tabindex: "-1", ...extra } });
  b.addEventListener("click", run);
  return b;
}

function showMenu(nodes: Node[], label: string, anchor: HTMLElement, at?: { x: number; y: number }): void {
  menu.replaceChildren(...nodes);
  menu.setAttribute("aria-label", label);
  menuReturn = menuReturn ?? anchor;
  placeMenu(anchor, at);
  const first = menu.querySelector<HTMLElement>("input, [role^=menuitem]:not([disabled])");
  (first ?? menu).focus({ preventScroll: true });
}

menu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    return closeMenu();
  }
  if (e.target instanceof HTMLInputElement) return;
  const items = [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]:not([disabled])")];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const to = e.key === "ArrowDown" ? (i + 1) % items.length : e.key === "ArrowUp" ? (i - 1 + items.length) % items.length : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
  if (to === null || items.length === 0) return;
  e.preventDefault();
  items[to]!.focus();
});
menu.addEventListener("focusout", (e) => {
  const to = e.relatedTarget;
  if (to instanceof Node && !menu.contains(to)) closeMenu(false);
});
scrim.addEventListener("click", () => closeMenu());

function noteById(id: string): Note | undefined {
  return pages.find((n) => n.id === id);
}

function openNoteMenu(id: string, anchor: HTMLElement, at?: { x: number; y: number }, start: "rename" | "move" | null = null): void {
  const n = noteById(id);
  if (n === undefined) return;
  menuReturn = grid.querySelector<HTMLElement>('[data-open="' + CSS.escape(id) + '"]') ?? anchor;
  if (start === "rename") return renameMenu(n, anchor, at);
  if (start === "move") return moveMenu([n.id], anchor, at);
  showMenu(
    [
      el("p", { class: "lib-menu-h", text: n.title }),
      item("Rename", "rename", () => renameMenu(n, anchor, at)),
      ...(projects !== null && projects.view.projects.filter((p) => p.archived !== true).length > 1 ? [item("Move to project…", "move", () => moveMenu([n.id], anchor, at))] : [item("Move to a new project…", "move", () => moveMenu([n.id], anchor, at))]),
      item("Duplicate", "duplicate", () => void duplicate(n)),
      item(n.pinned ? "Unpin" : "Pin to the top", "pin", () => void pin(n, !n.pinned)),
      item("Delete", "delete", () => {
        closeMenu(false);
        deleteNotes([n.id]);
      }, { class: "lib-item danger" }),
    ],
    "Options for " + n.title,
    anchor,
    at,
  );
}

function renameMenu(n: Note, anchor: HTMLElement, at?: { x: number; y: number }): void {
  const input = el("input", { attrs: { type: "text", maxlength: "200", autocomplete: "off", "aria-label": "New name for " + n.title, id: "lib-rename", enterkeyhint: "done" } });
  input.value = n.title === "Untitled" ? "" : n.title;
  const form = el("form", { class: "lib-menu-form" }, [
    input,
    el("div", { class: "btns" }, [el("button", { class: "btn primary", text: "Save", attrs: { type: "submit" } }), el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", "data-act": "cancel" } })]),
  ]);
  form.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.addEventListener("click", () => closeMenu());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (t === "") return say("A note needs a name.");
    void postJson(renamePath(n.id), renameBody(t)).then((answer) => {
      if (!ok(answer)) return say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : "The note was not renamed. Try again.");
      const page = parsePageReply(answer.body);
      pages = pages.map((x) => (x.id === n.id ? { ...x, title: page?.title.trim() || t } : x));
      closeMenu(false);
      paint();
      focusTile(n.id);
      announce("Renamed to " + t + ".");
    });
  });
  showMenu([el("p", { class: "lib-menu-h", text: "Rename" }), form], "Rename " + n.title, anchor, at);
  input.select();
}

/** The projects a note can go to: live ones, and a new one. */
function moveMenu(ids: string[], anchor: HTMLElement, at?: { x: number; y: number }): void {
  const s = projects;
  const from = new Set(ids.map((id) => noteById(id)?.project));
  const targets = s === null ? [] : sideProjects(s).live.filter((p) => !(from.size === 1 && from.has(p.id)));
  const name = el("input", { attrs: { type: "text", maxlength: "80", autocomplete: "off", "aria-label": "Name of a new project", placeholder: "New project", id: "lib-move-new" } });
  const make = el("form", { class: "lib-menu-form row" }, [name, el("button", { class: "btn", text: "Make and move", attrs: { type: "submit" } })]);
  make.addEventListener("submit", (e) => {
    e.preventDefault();
    if (projects === null) return;
    const w = makeProject(projects, name.value);
    if (w === null) return say("A project needs a name.");
    void writeProject(w).then((made) => {
      if (made === null) return;
      void moveNotes(ids, (w.payload as { project: string }).project);
    });
  });
  showMenu(
    [
      el("p", { class: "lib-menu-h", text: ids.length === 1 ? "Move " + (noteById(ids[0]!)?.title ?? "") + " to" : "Move " + ids.length + " notes to" }),
      ...targets.map((p) => {
        const b = item(p.name, "move-to", () => void moveNotes(ids, p.id), { "data-to": p.id });
        b.prepend(projectIcon(p, true));
        return b;
      }),
      make,
    ],
    "Move to a project",
    anchor,
    at,
  );
}

async function moveNotes(ids: string[], to: string): Promise<void> {
  closeMenu(false);
  if (projects === null) return;
  const moves: ParmWrite[] = [];
  for (const id of ids) {
    if (noteById(id)?.project === to) continue;
    const w = movePage(projects, id, to);
    if ((await writeProject(w)) === null) break;
    moves.push(w);
  }
  if (moves.length === 0) return;
  selecting = false;
  chosen = new Set();
  paint();
  const name = projects === null ? "" : projectById(projects, to).name;
  const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-move" } });
  undo.addEventListener("click", () => {
    hideToast();
    void (async () => {
      for (const w of moves.reverse()) if (projects === null || (await writeProject(undoPageMove(projects, w))) === null) break;
      paint();
      announce(moves.length === 1 ? "Moved back." : moves.length + " notes moved back.");
    })();
  });
  showToast(moves.length === 1 ? "Moved " + (noteById(ids[0]!)?.title ?? "the note") + " to " + name + "." : "Moved " + moves.length + " notes to " + name + ".", undo);
}

async function duplicate(n: Note): Promise<void> {
  closeMenu(false);
  const answer = await postJson(duplicatePath(n.id), "{}");
  const made = ok(answer) ? parsePageReply(answer.body) : undefined;
  if (made === undefined) return say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : answer.status === 404 ? "Lära on your Mac cannot copy notes yet." : "The note was not copied. Try again.");
  // The copy is in the note's project, and on this device on the same paper.
  if (projects !== null && n.project !== DEFAULT_PROJECT) await writeProject(movePage(projects, made.id, n.project));
  try {
    const paper = localStorage.getItem(paperKey(n.id));
    if (paper !== null) localStorage.setItem(paperKey(made.id), paper);
  } catch {
    // Kept as the app's paper.
  }
  await refresh();
  focusTile(made.id);
  announce("Made a copy: " + (made.title.trim() || "Untitled") + ".");
}

async function pin(n: Note, pinned: boolean): Promise<void> {
  closeMenu(false);
  const answer = await postJson(API_LIBRARY_PIN, JSON.stringify({ of: n.id, pinned }));
  if (!ok(answer)) return say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : "That did not work. Try again.");
  library = parseLibrary(answer.body);
  library = { thumbs: new Map([...pages].filter((p) => p.thumb !== null).map((p) => [p.id, p.thumb!])), pins: library.pins };
  pages = pages.map((p) => ({ ...p, pinned: library.pins.includes(p.id) }));
  paint();
  focusTile(n.id);
  announce(pinned ? n.title + " is pinned to the top." : n.title + " is not pinned.");
}

// ---- delete, with Undo -----------------------------------------------------------------------------

function deleteNotes(ids: string[]): void {
  if (ids.length === 0) return;
  commitDelete();
  const shown = shownNotes();
  const after = shown.find((n, i) => !ids.includes(n.id) && i >= shown.findIndex((x) => ids.includes(x.id)))?.id ?? shown.find((n) => !ids.includes(n.id))?.id ?? null;
  deleting = { ids, timer: setTimeout(() => commitDelete(), UNDO_MS) };
  selecting = false;
  chosen = new Set();
  current = after;
  paint();
  const names = ids.map((id) => noteById(id)?.title ?? "");
  const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-delete" } });
  undo.addEventListener("click", () => {
    const d = deleting;
    if (d === null) return;
    clearTimeout(d.timer);
    deleting = null;
    hideToast();
    paint();
    focusTile(d.ids[0]!);
    announce(d.ids.length === 1 ? names[0] + " is back." : d.ids.length + " notes are back.");
  });
  showToast(ids.length === 1 ? "Deleted " + names[0] + "." : "Deleted " + ids.length + " notes.", undo);
}

/** Writes the delete that waited: its time is up, another delete came, or the Library is being left. */
function commitDelete(goingAway = false): void {
  const d = deleting;
  if (d === null) return;
  clearTimeout(d.timer);
  deleting = null;
  if (!goingAway) hideToast();
  for (const id of d.ids) {
    if (goingAway) {
      void sendJson("POST", removePagePath(id), "{}");
      continue;
    }
    void postJson(removePagePath(id), "{}").then((answer) => {
      if (!ok(answer)) {
        say(answer.status === 404 ? "Lära on your Mac cannot delete notes yet." : "A note was not deleted. Try again.");
        return void refresh();
      }
    });
  }
  pages = pages.filter((n) => !d.ids.includes(n.id));
  if (d.ids.includes(lastNote ?? "")) {
    lastNote = null;
    void deviceKeep.set(LAST_NOTE_KEY, null);
  }
  if (!goingAway) paint();
}
addEventListener("pagehide", () => commitDelete(true));

// ---- projects' options ------------------------------------------------------------------------------

function openProjectMenu(id: string, anchor: HTMLElement, at?: { x: number; y: number }): void {
  const s = projects;
  if (s === null || id === ALL) return;
  const p = projectById(s, id);
  menuReturn = projectList.querySelector<HTMLElement>('[data-place="' + CSS.escape(id) + '"]') ?? archivedList.querySelector<HTMLElement>('[data-place="' + CSS.escape(id) + '"]') ?? anchor;
  const items = [
    el("p", { class: "lib-menu-h", text: p.name }),
    item("Rename", "project-rename", () => projectRename(p, anchor, at)),
    item("Colour", "project-colour", () => showMenu([el("p", { class: "lib-menu-h", text: "Colour" }), colourPicker(p, (c) => void writeProject(colourProject(projects!, p.id, c)).then((ok2) => ok2 !== null && (paint(), reopenProjectMenu(id, anchor, at), announce(c === null ? "No colour." : COLOUR_WORDS[c] + "."))))], "Colour of " + p.name, anchor, at)),
    item("Icon", "project-icon", () => showMenu([el("p", { class: "lib-menu-h", text: "Icon" }), iconPicker(p, (i) => void writeProject(iconProject(projects!, p.id, i)).then((ok2) => ok2 !== null && (paint(), reopenProjectMenu(id, anchor, at), announce(i === null ? "No icon." : ICON_WORDS[i] + "."))))], "Icon of " + p.name, anchor, at)),
  ];
  if (p.default !== true) {
    items.push(
      item(p.archived === true ? "Unarchive" : "Archive", "project-archive", () => void projectArchive(p)),
      item("Delete", "project-delete", () => void projectDelete(p), { class: "lib-item danger" }),
    );
  }
  showMenu(items, "Options for " + p.name, anchor, at);
}

/** Back to a project's options after a pick, but only while its menu is still open: one closed meanwhile (Escape, a tap outside) stays closed. */
function reopenProjectMenu(id: string, anchor: HTMLElement, at?: { x: number; y: number }): void {
  if (!menu.hidden) openProjectMenu(id, anchor, at);
}

function projectRename(p: Project, anchor: HTMLElement, at?: { x: number; y: number }): void {
  const input = el("input", { attrs: { type: "text", maxlength: "80", autocomplete: "off", "aria-label": "New name for " + p.name, id: "lib-project-rename" } });
  input.value = p.name;
  const form = el("form", { class: "lib-menu-form" }, [input, el("div", { class: "btns" }, [el("button", { class: "btn primary", text: "Save", attrs: { type: "submit" } }), el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", "data-act": "cancel" } })])]);
  form.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.addEventListener("click", () => closeMenu());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const w = projects === null ? null : renameProject(projects, p.id, input.value);
    if (w === null) return say("A project needs a name.");
    void writeProject(w).then((id) => {
      if (id === null) return;
      closeMenu();
      paint();
      announce("Renamed to " + projectById(projects!, p.id).name + ".");
    });
  });
  showMenu([el("p", { class: "lib-menu-h", text: "Rename" }), form], "Rename " + p.name, anchor, at);
  input.select();
}

async function projectArchive(p: Project): Promise<void> {
  const to = p.archived !== true;
  closeMenu(false);
  if (projects === null || (await writeProject(archiveProject(projects, p.id, to))) === null) return;
  if (to && place === p.id) setPlace(ALL);
  paint();
  (projectList.querySelector<HTMLElement>('[aria-current="true"]') ?? title).focus();
  announce(to ? "Archived " + p.name + ". It is kept, under Archived." : p.name + " is back in the list.");
}

async function projectDelete(p: Project): Promise<void> {
  closeMenu(false);
  if (projects === null || (await writeProject(deleteProject(projects, p.id))) === null) return;
  if (place === p.id) setPlace(ALL);
  paint();
  const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-project-delete" } });
  undo.addEventListener("click", () => {
    hideToast();
    if (projects === null) return;
    void writeProject(bringBack(projects, p.id)).then((id) => {
      if (id === null) return;
      paint();
      announce(p.name + " is back, with its notes.");
    });
  });
  showToast("Deleted " + p.name + ". Its notes are in Notes.", undo);
}

// ---- New project, New note ------------------------------------------------------------------------

newProjectButton.addEventListener("click", () => {
  newProjectButton.hidden = true;
  newProjectForm.hidden = false;
  newProjectInput.value = "";
  newProjectInput.focus();
});
const stopNewProject = (): void => {
  newProjectForm.hidden = true;
  newProjectButton.hidden = false;
  newProjectButton.focus();
};
newProjectForm.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.addEventListener("click", stopNewProject);
newProjectForm.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  stopNewProject();
});
newProjectForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (projects === null) return say("Lära on your Mac cannot keep projects yet.");
  const w = makeProject(projects, newProjectInput.value);
  if (w === null) return say("A project needs a name.");
  void writeProject(w).then((id) => {
    if (id === null) return;
    newProjectForm.hidden = true;
    newProjectButton.hidden = false;
    const made = (w.payload as { project: string }).project;
    openPlace(made);
    announce("Made " + placeName(made, projects) + ". New notes go into it.");
  });
});

newNote.addEventListener("click", async () => {
  newNote.disabled = true;
  const answer = await postJson(API_PAGES, JSON.stringify({ title: newNoteTitle(new Date()) }));
  const made = ok(answer) ? parsePageReply(answer.body) : undefined;
  if (made === undefined) {
    newNote.disabled = false;
    return say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : "The new note was not made. Try again.");
  }
  // It lands in the project in view; if that write fails, it is in Notes and opens all the same.
  if (projects !== null && place !== ALL && place !== DEFAULT_PROJECT) await writeProject(movePage(projects, made.id, place));
  lastNote = made.id;
  await deviceKeep.set(LAST_NOTE_KEY, made.id);
  location.assign(noteHref(made.id));
});

// ---- View, Select, search ---------------------------------------------------------------------------

viewButton.addEventListener("click", () => {
  if (!menu.hidden) return closeMenu();
  menuReturn = viewButton;
  viewButton.setAttribute("aria-expanded", "true");
  const choice = (label: string, checked: boolean, act: string, run: () => void): HTMLButtonElement => {
    const b = item(label, act, run, { role: "menuitemradio", "aria-checked": String(checked) });
    return b;
  };
  const setPrefs = (next: ViewPrefs): void => {
    prefs = next;
    void deviceKeep.set(VIEW_KEY, viewPrefsText(next));
    closeMenu();
    paintMain();
    announce("Shown as " + LAYOUT_WORDS[next.layout].toLowerCase() + ", by " + SORT_WORDS[next.sort].toLowerCase() + ".");
  };
  showMenu(
    [
      el("p", { class: "lib-menu-h", text: "Show as", attrs: { id: "lib-show-h" } }),
      el("div", { attrs: { role: "group", "aria-labelledby": "lib-show-h" } }, (["tiles", "list"] as Layout[]).map((l) => choice(LAYOUT_WORDS[l], prefs.layout === l, "layout-" + l, () => setPrefs({ ...prefs, layout: l })))),
      el("p", { class: "lib-menu-h", text: "Order by", attrs: { id: "lib-sort-h" } }),
      el("div", { attrs: { role: "group", "aria-labelledby": "lib-sort-h" } }, (["changed", "created", "name"] as SortBy[]).map((s) => choice(SORT_WORDS[s], prefs.sort === s, "sort-" + s, () => setPrefs({ ...prefs, sort: s })))),
    ],
    "View",
    viewButton,
  );
});

selectButton.addEventListener("click", () => {
  selecting = !selecting;
  chosen = new Set();
  paintMain();
  if (current !== null) focusTile(current);
  announce(selecting ? "Choose notes, then Move to or Delete." : "Done choosing.");
});
deleteChosen.addEventListener("click", () => deleteNotes([...chosen]));
moveChosen.addEventListener("click", () => {
  menuReturn = moveChosen;
  moveMenu([...chosen], moveChosen);
});

let searchTimer: ReturnType<typeof setTimeout> | null = null;
let asked = 0;
async function runSearch(): Promise<void> {
  const q = searchInput.value.trim();
  query = q;
  if (q === "") {
    found = null;
    return paint();
  }
  const mine = ++asked;
  // The titles at once; the converted text from the server's word search (nothing is sent anywhere else).
  found = searchNotes(pages, q, [], prefs.sort);
  foundNote = "Searching the converted text…";
  paint();
  const answer = await getJson(searchPath(q, "words"));
  if (mine !== asked) return;
  const hits = ok(answer) ? parseSearch(answer.body).hits : [];
  found = searchNotes(pages, q, hits, prefs.sort);
  foundNote = foundWords(found.length, q) + (ok(answer) ? "" : answer.status === 400 ? "" : inApplet() && macReachable() === false ? " Names only: the converted text is searched on the Mac, which is not reachable now." : " Names only: the converted text could not be searched now.");
  paint();
}
searchInput.addEventListener("input", () => {
  if (searchTimer !== null) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runSearch(), 250);
});
searchBox.addEventListener("submit", (e) => {
  e.preventDefault();
  if (searchTimer !== null) clearTimeout(searchTimer);
  void runSearch();
});
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && searchInput.value !== "") {
    e.preventDefault();
    searchInput.value = "";
    void runSearch();
  } else if (e.key === "ArrowDown" && found !== null && found.length > 0) {
    e.preventDefault();
    focusTile(found[0]!.note.id);
  }
});

retry.addEventListener("click", () => {
  say("Opening your notes…");
  void refresh();
});

// ---- moving between projects (and screens on a phone) -------------------------------------------

function openPlace(id: string): void {
  if (found !== null) {
    searchInput.value = "";
    found = null;
  }
  const phone = isPhone();
  setPlace(id, phone && !inside ? "push" : "replace");
  inside = true;
  paint();
  title.focus({ preventScroll: true });
  announce(placeName(id, projects) + ": " + notesWords(shownNotes().length) + ".");
}

backButton.addEventListener("click", () => {
  if (pushed) return history.back();
  inside = false;
  history.replaceState(history.state, "", "/");
  paint();
  (projectList.querySelector<HTMLElement>('[aria-current="true"]') ?? projectList.querySelector<HTMLElement>("button"))?.focus();
});
addEventListener("popstate", () => {
  const { project } = readAddress();
  pushed = false;
  inside = project !== null;
  place = placeOf(project, projects);
  paint();
  if (!inside) (projectList.querySelector<HTMLElement>('[aria-current="true"]') ?? projectList.querySelector<HTMLElement>("button"))?.focus();
});
globalThis.matchMedia?.(PHONE).addEventListener?.("change", () => paint());

// ---- long press, and dragging a note onto a project ---------------------------------------------

let dragged = false;

/** A long press calls back with where it was (a finger or the Pencil; a mouse has its right click). */
function holdFor(target: HTMLElement, run: (at: { x: number; y: number }) => void): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  target.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    start = { x: e.clientX, y: e.clientY };
    stop();
    timer = setTimeout(() => {
      timer = null;
      dragged = true;
      run(start!);
      setTimeout(() => (dragged = false), 0);
    }, HOLD_MS);
  });
  target.addEventListener("pointermove", (e) => {
    if (start !== null && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) stop();
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) target.addEventListener(ev, stop);
}

/** The project row under a point, for a drop. */
function dropAt(x: number, y: number): HTMLElement | null {
  const under = document.elementFromPoint(x, y);
  return under instanceof Element ? under.closest<HTMLElement>("[data-drop]") : null;
}

/**
 * A note dragged onto a project moves there. A mouse drags after a few pixels; a finger or the Pencil
 * after a long press (let go without moving, the long press shows the options instead).
 */
function dragFrom(li: HTMLElement, open: HTMLElement, n: Note, more: HTMLElement): void {
  let start: { x: number; y: number; id: number; type: string } | null = null;
  let lifted = false;
  let moving = false;
  let ghost: HTMLElement | null = null;
  let hover: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    ghost?.remove();
    ghost = null;
    hover?.classList.remove("drop");
    hover = null;
    li.classList.remove("lifted");
    document.body.classList.remove("lib-dragging");
    start = null;
    lifted = false;
    moving = false;
  };
  const begin = (x: number, y: number): void => {
    moving = true;
    dragged = true;
    document.body.classList.add("lib-dragging");
    ghost = el("div", { class: "lib-ghost", text: n.title, attrs: { "aria-hidden": "true" } });
    document.body.append(ghost);
    follow(x, y);
  };
  const follow = (x: number, y: number): void => {
    if (ghost === null) return;
    ghost.style.translate = x + 12 + "px " + (y + 12) + "px";
    const row = dropAt(x, y);
    if (row !== hover) {
      hover?.classList.remove("drop");
      hover = row;
      hover?.classList.add("drop");
    }
  };
  open.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || selecting) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId, type: e.pointerType };
    if (e.pointerType !== "mouse") {
      timer = setTimeout(() => {
        timer = null;
        lifted = true;
        li.classList.add("lifted");
      }, HOLD_MS);
    }
  });
  open.addEventListener("pointermove", (e) => {
    if (start === null || e.pointerId !== start.id) return;
    const far = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8;
    if (!moving && far) {
      if (start.type === "mouse" || lifted) {
        try {
          open.setPointerCapture(e.pointerId);
        } catch {
          // a pointer already gone
        }
        begin(e.clientX, e.clientY);
      } else {
        // A finger moving before the hold: the page scrolls, no drag.
        clear();
        return;
      }
    }
    if (moving) {
      e.preventDefault();
      follow(e.clientX, e.clientY);
    }
  });
  open.addEventListener("pointerup", (e) => {
    if (start === null || e.pointerId !== start.id) return;
    if (moving) {
      const row = dropAt(e.clientX, e.clientY);
      const to = row?.dataset.drop;
      clear();
      setTimeout(() => (dragged = false), 0);
      if (to !== undefined && to !== ALL && to !== n.project) void moveNotes([n.id], to);
      return;
    }
    if (lifted) {
      // Held and let go where it was: the options, as a long press shows them.
      clear();
      dragged = true;
      setTimeout(() => (dragged = false), 0);
      openNoteMenu(n.id, more, { x: e.clientX, y: e.clientY });
      return;
    }
    clear();
  });
  open.addEventListener("pointercancel", () => {
    clear();
    dragged = false;
  });
  // A held finger must not scroll the page while it drags.
  open.addEventListener("touchmove", (e) => {
    if (lifted || moving) e.preventDefault();
  }, { passive: false });
}

// ---- start ----------------------------------------------------------------------------------------

async function start(): Promise<void> {
  paint();
  await load();
  const { project, from } = readAddress();
  if (from !== null) {
    // Back from a note: its project, with the focus on it.
    const n = pages.find((x) => x.id === from);
    place = n === undefined ? placeOf(deviceKeep.get(PLACE_KEY), projects) : n.project;
    current = n?.id ?? null;
    inside = true;
    setPlace(place);
  } else if (project !== null) {
    place = placeOf(project, projects);
    inside = true;
  } else {
    place = placeOf(deviceKeep.get(PLACE_KEY), projects);
    // Only one project: All notes and Notes are the same list.
    if (place === ALL && (projects === null || projects.view.projects.filter((p) => p.archived !== true).length <= 1)) place = DEFAULT_PROJECT;
    inside = false;
  }
  paint();
  if (from !== null && current !== null) focusTile(current);
  document.documentElement.dataset.libraryReady = "true";
}

if (reducedMotion()) document.documentElement.classList.add("lib-still");
void start();
