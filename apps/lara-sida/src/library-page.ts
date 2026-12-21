/**
 * The Library: the home Lära opens on, as the documents view of a notes app. Projects in a quiet side
 * column (All notes, each project with its colour and count, New project, the archived ones folded
 * away, then "Go to" the other places); the notes of the project in view as tiles with a preview of
 * the page (or as a list), newest first unless the person chose another order; one primary action,
 * New note, which makes a note in that project and opens it. On a phone the side column is the first
 * screen and a project's notes the second.
 *
 * A note's ⋯ (or a long press, or a right click, or the context menu key) holds Rename, Move to
 * project…, Duplicate, Pin and Delete. A delete is written at once (page.remove, as the notebook
 * writes it) and Undo restores it (page.restore); a deleted note, and a deleted project, stays under
 * "Recently deleted" at the foot of the side column, with Restore, until it is restored (the Mac keeps every one), or
 * until the person deletes it for good from the row's ⋯ (asked once, Keep it the default). Select chooses several
 * to move or delete. A tile dragged onto a project moves it there. The keyboard reaches all of it:
 * arrows move in the grid, Enter opens, F2 renames, Delete deletes with Undo.
 *
 * Everything comes through the page's server calls (dom.ts), so inside ro the pages, projects and
 * previews come from the host's log with the Mac off (applet-api.ts). The pure parts are
 * library-data.ts; the previews library-thumbs.ts.
 */
import { pageWork } from "./busy.ts";
import { DEFAULT_PROJECT, type Project } from "parm";
import { API_PAGES, parsePageReply, removePagePath, renameBody, renamePath } from "./api.ts";
import { canvasPath, parseCanvas, parseSearch, parseSettings, searchPath } from "./canvas-api.ts";
import { PAPER_KEY, parsePaper, SETTINGS_KEY } from "./canvas-prefs.ts";
import { parseShowModes, SHOW_KEY, shownAs } from "./canvas-regions.ts";
import { type DeletedPage, deletedAgoWords, deletedPages, LAST_PAGE_KEY, parsePagesAnswer, purgePagePath, restorePagePath } from "./page-safety.ts";
import { pullNow } from "./applet-boot.ts";
import { canvasColours, inkColour } from "./canvas-look.ts";
import { canvasIcon } from "./canvas-icons.ts";
import { deviceKeep } from "./device-keep.ts";
import { createReads, writeLine } from "./fresh-reads.ts";
import { type Answer, announce, el, getJson, ok, postJson, reducedMotion, sendJson } from "./dom.ts";
import {
  ALL, API_LIBRARY, API_LIBRARY_PIN, API_LIBRARY_THUMB, BIN_PAGE, binIntro, binSlice, changedWords, chosenWords, continueOf, duplicatePath, EMPTY_LIBRARY, emptyWords, type Found, foundWords, gridMove, isBlankNote, type Layout, LAYOUT_WORDS, type LibraryInfo,
  libraryHref, needsThumb, type Note, noteCounts, noteName, noteHref, notesOf, notesWords, parseLibrary, parseViewPrefs, PLACE_KEY, type OtherDevice, parseDevices, placeName, placeOf, purgeFailWords, purgeWords, searchNotes, shelfList, shelfOf, sideProjects, type SortBy, SORT_WORDS,
  showMoreWords, stillShown, thumbPath, toggled, VIEW_KEY, type ViewPrefs, viewPrefsText,
} from "./library-data.ts";
import { makeThumb, type ThumbSnapshot } from "./library-thumbs.ts";
import { newNoteTitle } from "./library-data.ts";
import { PAPER_NEW_KEY, paperBg, paperForNew, paperKey, paperOf, parsePaperChoice } from "./paper.ts";
import { colourPicker, iconPicker, projectWriteFailure } from "./projects-edit.ts";
import {
  API_PROJECTS, API_PROJECTS_ENTRY, archiveProject, bringBack, COLOUR_WORDS, colourProject, deleteProject, entryBody, ICON_WORDS, iconProject, makeProject, movePage, parseEntryReply, parseProjects,
  deletedProjects, projectById, type ProjectsState, purgeProjectPath, renameProject, undoPageMove,
} from "./projects-data.ts";
import { projectIcon } from "./projects-view.ts";
import { type LostHere, lostWords } from "./purged-notes.ts";
import { purgedNotes, thisDevice } from "./purged-notes-here.ts";
import { questionTop, settleTaps, type TapSettle } from "./tap-settle.ts";
import { API_DEVICES } from "./zephium-pair-data.ts";
import { icon as placeIcon, shownPlaces } from "./shell.ts";
import { applyTheme, THEME_KEY } from "./theme.ts";
import { APPLET_TIMEOUT_MS, inApplet, macReachable, mediaSrc } from "./transport.ts";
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
let lastNote: string | null = deviceKeep.get(LAST_PAGE_KEY);
/** Every deleted note (GET /api/pages), for Recently deleted. */
let removed: DeletedPage[] = [];
/** Recently deleted is in view in place of a project's notes. */
let binOpen = false;
/** How many rows Recently deleted shows; "Show more" adds BIN_PAGE. */
let binLimit = BIN_PAGE;
/** What this page deleted for good, by kind and id: out of the list at once, before a device's board has the purge. */
const purgedHere = new Set<string>();
let selecting = false;
let chosen = new Set<string>();
let query = "";
let found: Found[] | null = null;
let foundNote = "";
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
// Recently deleted: quiet, at the foot of the projects, shown only while something is there to restore. Its icon keeps
// its words in the same column as the projects' names.
const binCount = el("span", { class: "n" });
const binButton = el("button", { class: "lib-proj lib-bin-btn", attrs: { type: "button", id: "lib-deleted" } }, [canvasIcon("trash", true), el("span", { class: "t", text: "Recently deleted" }), binCount]);
binButton.hidden = true;
const goHead = el("h2", { class: "lib-go-h", text: "Go to", attrs: { id: "lib-go-h" } });
const goList = el(
  "ul",
  { class: "lib-go", attrs: { "aria-labelledby": "lib-go-h" } },
  shownPlaces()
    .filter((p) => p.id !== "notebook")
    .map((p) => el("li", { class: p.tone }, [el("a", { attrs: { href: p.href } }, [placeIcon(p.id, true), el("span", { text: p.label })])])),
);
const side = el("nav", { class: "lib-side", attrs: { id: "lib-side", "aria-labelledby": "lib-h" } }, [sideHead, projectsHead, projectList, newProjectButton, newProjectForm, archived, binButton, goHead, goList]);

// ---- the main area: heading, tools, the notes ----------------------------------------------------

const backButton = el("button", { class: "btn quiet lib-back", attrs: { type: "button", id: "lib-back" } }, [el("span", { text: "\u2039", attrs: { "aria-hidden": "true" } }), "Library"]);
// The heading names the project; its count is in the side column, so it is not said twice here.
const title = el("h2", { class: "lib-title", attrs: { id: "lib-title", tabindex: "-1" } });
const newNote = el("button", { class: "btn primary lib-new", attrs: { type: "button", id: "lib-new-note" } }, [canvasIcon("plus", true), "New note"]);
const searchInput = el("input", { attrs: { type: "search", id: "lib-search", "aria-label": "Search names and converted text", placeholder: "Search", enterkeyhint: "search", autocomplete: "off", maxlength: "200" } });
const searchBox = el("form", { class: "field lib-search", attrs: { role: "search" } }, [canvasIcon("search", true), searchInput]);
const viewButton = el("button", { class: "btn quiet lib-view-btn", attrs: { type: "button", id: "lib-view", "aria-haspopup": "menu", "aria-expanded": "false" } }, ["View"]);
const selectButton = el("button", { class: "btn quiet", attrs: { type: "button", id: "lib-select", "aria-pressed": "false" } }, ["Select"]);
const head = el("header", { class: "lib-head" }, [
  el("div", { class: "lib-titles" }, [backButton, title]),
  el("div", { class: "lib-tools" }, [searchBox, viewButton, selectButton, newNote]),
]);
const status = el("p", { class: "lib-said small muted", attrs: { id: "lib-said", role: "status" } });
const retry = el("button", { class: "btn", text: "Try again", attrs: { type: "button", id: "lib-retry" } });
retry.hidden = true;
const grid = el("ul", { class: "lib-grid", attrs: { id: "lib-notes", "aria-labelledby": "lib-title", tabindex: "-1" } });
const empty = el("p", { class: "lib-empty", attrs: { id: "lib-empty" } });
empty.hidden = true;
const binList = el("ul", { class: "lib-bin", attrs: { id: "lib-deleted-list", "aria-labelledby": "lib-title" } });
const binIntroLine = el("p", { class: "small muted", attrs: { id: "lib-bin-intro" } });
const bin = el("section", { class: "lib-bin-box", attrs: { id: "lib-bin" } }, [binIntroLine, binList]);
bin.hidden = true;
const tools = head.querySelector<HTMLElement>(".lib-tools")!;
const lostWordsBox = el("div", { class: "t", attrs: { role: "status" } });
const lostRead = el("button", { class: "btn", text: "OK", attrs: { type: "button", "data-act": "lost-read" } });
const lostBox = el("div", { class: "lib-lost", attrs: { id: "lib-lost" } }, [lostWordsBox, lostRead]);
lostBox.hidden = true;
lostRead.addEventListener("click", () => {
  void purgedNotes.said();
  paintLost([]);
  title.focus({ preventScroll: true });
});
const main = el("main", { class: "lib-main", attrs: { id: "lib-main", "aria-labelledby": "lib-title" } }, [head, lostBox, status, retry, grid, empty, bin]);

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
/** How many times a menu has been opened: an answer that comes after another opening leaves that menu alone. */
let menuOpens = 0;
/**
 * A short note at the bottom with its one action (Undo); it goes by itself after UNDO_MS. The action takes the focus,
 * unless a menu was opened since the act began (an answer late on a slow link): that menu keeps it, and the note is said.
 */
function showToast(words: string, action: HTMLButtonElement | null, done?: () => void, openedAt: number = menuOpens): void {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastText.textContent = words;
  toast.replaceChildren(toastText, ...(action === null ? [] : [action]));
  toast.hidden = false;
  if (action !== null && openedAt === menuOpens) action.focus({ preventScroll: true });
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

/**
 * What the Library shows, read and written: a list from before a delete, a rename or a move is not shown after it
 * (fresh-reads.ts). The notes are read on their own after a delete, so they are judged apart from the projects and pins:
 * an answer with only the notes never makes a whole load's projects too old.
 */
const noteReads = createReads();
const shelfReads = createReads();
const wrote = <T>(answer: Promise<T>): Promise<T> => noteReads.write(shelfReads.write(answer));

/** A move, a change of a project, a pin or a delete for good, and the row it is about: a note's id or a project's. */
interface LibraryWrite {
  readonly path: string;
  readonly body: string;
  readonly about: string | null;
  /** A delete for good: its row says that it waits also when it is alone, once its question is closed. */
  readonly purge?: true;
}
/**
 * Moves, projects and pins: each answer says all of them, so they are sent one after another and answered in order; a
 * delete for good takes its turn with them, after what the person asked for before it. One the Mac never answers gives
 * way after the time a request has (transport.ts); until then the rows that wait say so.
 */
const line = writeLine<LibraryWrite, Answer>((w) => wrote(pageWork(postJson(w.path, w.body, { timeoutMs: APPLET_TIMEOUT_MS }))), paintWaits);

/** Sends one in its turn; null when the page was left before it came, and the write went then. */
async function oneByOne(w: LibraryWrite): Promise<Answer | null> {
  const answer = await line.send(w);
  // Here again (the browser kept the page): what it came to is read.
  if (answer === null) void refresh();
  return answer;
}
// The page goes: what still waits its turn is sent now, and outlives the page.
addEventListener("pagehide", () => {
  for (const w of line.leave()) void postJson(w.path, w.body, { keepalive: true });
});

const WAITS = "Waiting for your Mac";
/** While one write waits for another, each row they are about, in Recently deleted too, says so in its quiet line, in place of what it says at rest. */
function paintWaits(): void {
  const open = line.open();
  const waiting = new Set(open.filter((w) => open.length > 1 || (w.purge === true && menu.hidden)).map((w) => w.about));
  const row = (li: HTMLElement, id: string, quiet: HTMLElement | null, words: string): void => {
    if (quiet === null || waiting.has(id) === li.hasAttribute("data-waits")) return;
    li.toggleAttribute("data-waits");
    const pressed = li.querySelector("a, button");
    if (waiting.has(id)) {
      atRest.set(quiet, [...quiet.childNodes]);
      quiet.replaceChildren(words);
      pressed?.setAttribute("aria-description", WAITS);
    } else {
      quiet.replaceChildren(...(atRest.get(quiet) ?? []));
      pressed?.removeAttribute("aria-description");
    }
  };
  for (const li of grid.querySelectorAll<HTMLElement>("[data-note]")) row(li, li.dataset.note!, li.querySelector(".lib-when"), WAITS);
  for (const li of side.querySelectorAll<HTMLElement>("[data-drop]")) row(li, li.dataset.drop!, li.querySelector(".n"), "waiting");
  for (const li of binList.querySelectorAll<HTMLElement>("[data-bin]")) row(li, li.dataset.bin!, li.querySelector(".t .small"), WAITS);
}

/** The notes, and beside them the projects, previews and pins: each taken as it comes, so neither is held up into being old. */
async function load(): Promise<void> {
  await Promise.all([loadNotes(), loadShelf(), deviceKeep.load(VIEW_KEY), deviceKeep.load(LAST_PAGE_KEY), deviceKeep.load(PLACE_KEY), deviceKeep.load(PAPER_NEW_KEY)]);
  prefs = parseViewPrefs(deviceKeep.get(VIEW_KEY));
  lastNote = deviceKeep.get(LAST_PAGE_KEY);
  loaded = true;
}

async function loadNotes(): Promise<void> {
  const answer = await noteReads.read(() => getJson(API_PAGES), ok);
  // A newer list is held already.
  if (answer === null) return;
  loadFailed = ok(answer) ? null : answer;
  if (ok(answer)) tookPages(answer.body);
}

async function loadShelf(): Promise<void> {
  const answers = await shelfReads.read(() => Promise.all([getJson(API_PROJECTS), getJson(API_LIBRARY)]), (all) => all.every(ok));
  if (answers === null) return;
  const [projectsAnswer, libraryAnswer] = answers;
  projects = ok(projectsAnswer) ? parseProjects(projectsAnswer.body) : projects;
  library = ok(libraryAnswer) ? parseLibrary(libraryAnswer.body) : library;
  shelve();
}

/** GET /api/pages read: the live notes, and the deleted ones for Recently deleted. */
function tookPages(body: unknown): void {
  const got = parsePagesAnswer(body);
  // Deleted for good on the Mac: what this device kept of them goes, and what never reached the Mac is said (purged-notes.ts).
  const names = new Map([...pages, ...removed].flatMap((p) => (p.title.trim() !== "" ? [[p.id, p.title.trim()] as const] : [])));
  void pageWork(purgedNotes.take(got.purged, names)).then(paintLost, () => undefined);
  pages = notesOf(got.pages, projects, library);
  removed = got.removed;
}

/** The notes that went with writing of this device the Mac never had: a line each, until it is read. */
function paintLost(lost: readonly LostHere[]): void {
  lostBox.hidden = lost.length === 0;
  lostWordsBox.replaceChildren(...lost.map((l) => el("p", { text: lostWords(l, thisDevice()) })));
}

/** The pages again, after a delete or a restore. */
async function reloadPages(): Promise<void> {
  const answer = await noteReads.read(() => getJson(API_PAGES), ok);
  if (answer !== null && ok(answer)) tookPages(answer.body);
}

/** The answers again (after a write elsewhere, or Try again), drawn at once. */
async function refresh(): Promise<void> {
  await load();
  paint();
}

/** Projects after a write: the answer holds the new view. */
function tookProjects(next: ProjectsState): void {
  projects = next;
  shelve();
}

/** The notes held, put again under the projects, previews and pins held. */
function shelve(): void {
  pages = notesOf(
    pages.map((n) => ({ id: n.id, title: n.title, created: n.created, updated: n.updated, strokes: n.strokes })),
    projects,
    library,
  );
}

async function writeProject(w: ParmWrite | null): Promise<string | null> {
  if (w === null) return null;
  const p = w.payload as { readonly item?: { readonly id: string }; readonly project?: string };
  const answer = await oneByOne({ path: API_PROJECTS_ENTRY, body: entryBody(w), about: p.item?.id ?? p.project ?? null });
  if (answer === null) return null;
  const got = ok(answer) ? parseEntryReply(answer.body) : null;
  if (got === null) {
    say(projectWriteFailure(answer));
    return null;
  }
  tookProjects(got.state);
  return got.id;
}

// ---- where the Library is ---------------------------------------------------------------------------

function readAddress(): { project: string | null; from: string | null; deleted: boolean } {
  const q = new URLSearchParams(location.search);
  return { project: q.get("project"), from: q.get("from"), deleted: q.has("deleted") };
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

/** The note Continue leads to: the one last opened here while it is live, else the newest (page-safety.ts startPage). */
const nextNote = (): string | null => continueOf(pages, lastNote);

function shownNotes(): Note[] {
  if (binOpen) return [];
  if (found !== null) return found.map((f) => f.note);
  return shelfList(shelfOf(pages, place, prefs.sort, nextNote()));
}

function paint(): void {
  paintSide();
  paintMain();
}
/** What a row's quiet line says at rest, while it says that the row waits (paintWaits). */
const atRest = new WeakMap<HTMLElement, Node[]>();

function projectRow(p: Pick<Project, "id" | "name" | "icon" | "colour"> & { archived?: true; default?: true }, n: number): HTMLLIElement {
  const isAll = p.id === ALL;
  const b = el("button", { class: "lib-proj", attrs: { type: "button", "data-place": p.id } }, [
    isAll ? canvasIcon("pages", true) : projectIcon(p, true),
    el("span", { class: "t", text: p.name }),
    el("span", { class: "n", text: String(n), attrs: { "aria-label": notesWords(n) } }),
  ]);
  if (p.id === place && found === null && !binOpen) b.setAttribute("aria-current", "true");
  b.addEventListener("click", () => openPlace(p.id));
  if (!isAll) b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openProjectMenu(p.id, b, { x: e.clientX, y: e.clientY });
  });
  if (!isAll) holdFor(b, (at) => openProjectMenu(p.id, b, at));
  const here = p.id === place && !binOpen;
  const li = el("li", { class: "lib-proj-row" + (here ? " here" : ""), attrs: { "data-drop": p.id } }, [b]);
  // The project in view has its options at hand; the rest by a long press or a right click.
  if (!isAll && here) {
    const more = el("button", { class: "btn icon quiet lib-proj-more", attrs: { type: "button", "aria-label": "Options for " + p.name, "aria-haspopup": "menu", "data-act": "project-options" } }, [canvasIcon("more", true)]);
    more.addEventListener("click", () => openProjectMenu(p.id, more));
    li.append(more);
  }
  return li;
}

function paintSide(): void {
  const counts = noteCounts(pages);
  const { live, archived: gone } = sideProjects(projects);
  const notes = live.length === 0 ? [{ id: DEFAULT_PROJECT, name: "Notes" }] : live;
  // "All notes" only once there is more than the one project.
  const rows = notes.length > 1 ? [projectRow({ id: ALL, name: "All notes" }, counts.get(ALL) ?? 0)] : [];
  projectList.replaceChildren(...rows, ...notes.map((p) => projectRow(p, counts.get(p.id) ?? 0)));
  archived.hidden = gone.length === 0;
  archivedCount.textContent = String(gone.length);
  archivedList.replaceChildren(...gone.map((p) => projectRow(p, counts.get(p.id) ?? 0)));
  const nBin = binItems().length;
  binButton.hidden = nBin === 0 && !binOpen;
  binCount.textContent = String(nBin);
  binCount.setAttribute("aria-label", nBin === 1 ? "1 item" : nBin + " items");
  if (binOpen) binButton.setAttribute("aria-current", "true");
  else binButton.removeAttribute("aria-current");
  paintWaits();
}

// ---- Recently deleted: every deleted note (page-safety.ts) and project (projects-data.ts), with Restore ------

type BinItem = { readonly kind: "note"; readonly page: DeletedPage } | { readonly kind: "project"; readonly id: string; readonly name: string; readonly removed: number };

const binKey = (i: BinItem): string => (i.kind === "note" ? "note:" + i.page.id : "project:" + i.id);
const binId = (i: BinItem): string => (i.kind === "note" ? i.page.id : i.id);
const binName = (i: BinItem): string => (i.kind === "note" ? noteName(i.page.title) : i.name);

function binItems(): BinItem[] {
  const notes: BinItem[] = deletedPages(removed).map((p) => ({ kind: "note", page: p }));
  const gone: BinItem[] = projects === null ? [] : deletedProjects(projects).map((p) => ({ kind: "project", id: p.id, name: p.name, removed: p.removed }));
  return [...notes, ...gone].filter((i) => !purgedHere.has(binKey(i)));
}

function paintBin(): void {
  const all = binItems();
  // A long list a page at a time: the first rows, then Show more (library-data.ts binSlice).
  const { shown: items, more } = binSlice(all, binLimit);
  // Each row says when it was deleted; nothing says when it goes, as nothing goes on its own.
  // Restore is the row's one action; Delete for good waits behind its ⋯, as a note's options do.
  const row = (i: BinItem, removedAt: number, act: string, run: (b: HTMLButtonElement) => void): HTMLLIElement => {
    const name = binName(i);
    const words = deletedAgoWords(removedAt, Date.now());
    const back = el("button", { class: "btn", text: "Restore", attrs: { type: "button", "data-act": act, "aria-label": "Restore " + name } });
    back.addEventListener("click", () => {
      back.disabled = true;
      run(back);
    });
    const more = el("button", { class: "btn icon quiet lib-bin-more", attrs: { type: "button", "aria-label": "Options for " + name, "aria-haspopup": "menu", "data-act": "bin-options", "data-key": binKey(i) } }, [canvasIcon("more", true)]);
    more.addEventListener("click", () => openBinMenu(i, more));
    return el("li", { class: "lib-bin-row", attrs: { "data-bin": binId(i) } }, [el("span", { class: "t" }, [el("b", { text: name }), el("span", { class: "small muted", text: words })]), back, more]);
  };
  const notes = items.filter((i): i is Extract<BinItem, { kind: "note" }> => i.kind === "note");
  const gone = items.filter((i): i is Extract<BinItem, { kind: "project" }> => i.kind === "project");
  const both = notes.length > 0 && gone.length > 0;
  binIntroLine.textContent = binIntro(all.some((i) => i.kind === "project"));
  binIntroLine.hidden = all.length === 0;
  binList.replaceChildren(
    ...(both ? [el("li", { class: "lib-bin-h", text: "Notes", attrs: { "aria-hidden": "true" } })] : []),
    ...notes.map((i) => row(i, i.page.removed, "note-restore", () => void restoreNote(i.page.id, noteName(i.page.title)))),
    ...(both ? [el("li", { class: "lib-bin-h", text: "Projects", attrs: { "aria-hidden": "true" } })] : []),
    ...gone.map((i) => row(i, i.removed, "project-restore", () => void restoreProject(i.id, i.name))),
  );
  if (all.length === 0) binList.append(el("li", { class: "lib-bin-none small muted", text: "Nothing deleted." }));
  if (more > 0) {
    const next = el("button", { class: "btn quiet", text: showMoreWords(more), attrs: { type: "button", "data-act": "bin-more" } });
    next.addEventListener("click", () => {
      const first = items.length;
      binLimit += BIN_PAGE;
      paintBin();
      // The focus goes to the first row the button brought in, not back to the top.
      binList.querySelectorAll<HTMLElement>(".lib-bin-row button")[first]?.focus();
      announce(binSlice(binItems(), binLimit).more === 0 ? "All deleted items shown." : "More deleted items shown.");
    });
    binList.append(el("li", { class: "lib-bin-more" }, [next]));
  }
  paintWaits();
}

async function restoreNote(id: string, name: string): Promise<void> {
  const answer = await wrote(pageWork(postJson(restorePagePath(id), "{}")));
  if (!ok(answer)) {
    say(answer.status === 404 ? "That note is not in Recently deleted any more." : "The note was not restored. Try again.");
    return void refresh();
  }
  await reloadPages();
  // A delete's Undo would undo nothing now: its note goes.
  hideToast();
  paint();
  announce(name + " is back.");
  binList.querySelector<HTMLElement>("button")?.focus();
}

/**
 * The devices paired with ro, as the Mac last listed them: the question names one it has not heard from (library-data.ts
 * purgeWords); null when the Mac did not say. Read as Recently deleted opens and again as a row's options do.
 */
let devices: OtherDevice[] | null = null;
/** The reading under way, or the last one's end; the question waits for it. */
let devicesRead: Promise<void> = Promise.resolve();
let devicesPending = false;
/** How long the Mac may take to list the devices before the question says they could not be checked. */
const DEVICES_MS = 8000;
function readDevices(): void {
  devicesPending = true;
  const late = new Promise<null>((resolve) => void setTimeout(() => resolve(null), DEVICES_MS));
  const run: Promise<void> = Promise.race([getJson(API_DEVICES), late]).then((answer) => {
    if (devicesRead !== run) return;
    devices = answer !== null && ok(answer) ? parseDevices(answer.body) : null;
    devicesPending = false;
  });
  devicesRead = run;
}

/** The question, once it is known which devices to name; the menu closed meanwhile, none comes. */
async function askWhenKnown(i: BinItem, anchor: HTMLElement): Promise<void> {
  const asked = menu.querySelector<HTMLElement>('[data-act="purge"]');
  if (devicesPending && asked !== null) {
    asked.textContent = "Checking your other devices…";
    asked.setAttribute("aria-disabled", "true");
    announce("Checking your other devices.");
  }
  while (devicesPending) await devicesRead;
  if (!menu.hidden && asked?.isConnected === true) askPurge(i, anchor);
}

/** A row's ⋯: Delete for good, the one thing besides Restore. */
function openBinMenu(i: BinItem, anchor: HTMLElement): void {
  hideToast();
  menuReturn = anchor;
  const name = binName(i);
  // Read again as the options open; what the question says never changes once it is asked.
  readDevices();
  showMenu([el("p", { class: "lib-menu-h", text: name }), item("Delete for good…", "purge", () => void askWhenKnown(i, anchor), { class: "lib-item danger" })], "Options for " + name, anchor);
}

/** The open question's guard against the tap that opened it (tap-settle.ts), or null. */
let settling: TapSettle | null = null;

/**
 * Asks once, in plain words, what goes: Keep it has the focus, so Enter or a slip keeps everything; Escape keeps it too.
 * The question is an alert dialog in the menu's place, and the focus goes back to the row's ⋯ when it closes.
 *
 * A second tap of the tap that asked can never delete: Keep it lies where the tapped row was, and until every pointer is
 * let go and the page has been quiet a moment (menu data-settled) no tap answers at all.
 */
function askPurge(i: BinItem, anchor: HTMLElement): void {
  const row = menu.querySelector<HTMLElement>('[data-act="purge"]')?.getBoundingClientRect() ?? anchor.getBoundingClientRect();
  const name = binName(i);
  const lines = purgeWords(i.kind === "note" ? { kind: "note", strokes: i.page.strokes, removed: i.page.removed } : { kind: "project" }, { devices, now: Date.now() });
  const words = el("div", { class: "lib-purge-words", attrs: { id: "lib-purge-words" } }, lines.map((l) => el("p", { text: l })));
  const keep = el("button", { class: "btn", text: "Keep it", attrs: { type: "button", "data-act": "purge-keep" } });
  const yes = el("button", { class: "btn danger", text: "Delete for good", attrs: { type: "button", "data-act": "purge-yes", "aria-disabled": "true" } });
  const settled = (): boolean => settling?.settled === true;
  keep.addEventListener("click", (e) => {
    // A key's press counts at once (detail 0): it only ever keeps.
    if (e.detail === 0 || settled()) closeMenu();
  });
  yes.addEventListener("click", () => {
    if (!settled()) return;
    yes.disabled = true;
    keep.disabled = true;
    void purgeItem(i, yes);
  });
  const head = el("p", { class: "lib-menu-h lib-purge-h", text: "Delete " + name + " for good?", attrs: { id: "lib-purge-h" } });
  const buttons = el("div", { class: "lib-purge-btns" }, [yes, keep]);
  showMenu([head, el("div", { class: "lib-purge" }, [words, buttons])], "Delete " + name + " for good?", anchor);
  menu.setAttribute("role", "alertdialog");
  menu.removeAttribute("aria-label");
  menu.setAttribute("aria-labelledby", "lib-purge-h");
  menu.setAttribute("aria-describedby", "lib-purge-words");
  if (!isPhone()) {
    const box = menu.getBoundingClientRect();
    const k = keep.getBoundingClientRect();
    const at = questionTop({ row, keepAt: k.top + k.height / 2 - box.top, height: box.height, viewport: innerHeight });
    if (at !== null) menu.style.top = at.top + "px";
  }
  // Wherever it could open: never the deleting button under the tap that asked.
  const y = yes.getBoundingClientRect();
  if (y.top < row.bottom && y.bottom > row.top) buttons.replaceChildren(keep, yes);
  menu.dataset.settled = "false";
  settling = settleTaps(document, () => {
    menu.dataset.settled = "true";
    yes.removeAttribute("aria-disabled");
  });
  keep.focus({ preventScroll: true });
}

/**
 * Deletes for good on the Mac (only the Mac does it), then takes the row away here; the focus goes to the next row. It
 * takes its turn among the Library's writes: behind one the Mac has not answered the question makes way, and the row says
 * that it waits. asked: the question's button, for as long as the question stands.
 */
async function purgeItem(i: BinItem, asked: HTMLElement): Promise<void> {
  const name = binName(i);
  const key = binKey(i);
  const at = binItems().findIndex((x) => binKey(x) === key);
  const answered = oneByOne({ path: i.kind === "note" ? purgePagePath(i.page.id) : purgeProjectPath(i.id), body: "{}", about: binId(i), purge: true });
  if (line.open().length > 1) {
    closeMenu();
    announce(name + ": waiting for your Mac.");
  }
  const answer = await answered;
  // The question still open is this one; the options of another row, opened meanwhile, stay.
  if (asked.isConnected) closeMenu(false);
  if (answer === null) return;
  /** The focus is on nothing, on the question just closed, or on a row: what the person moved to since keeps it. */
  const free = (): boolean => {
    const on = document.activeElement;
    return binOpen && menu.hidden && (on === null || on === document.body || menu.contains(on) || binList.contains(on));
  };
  if (!ok(answer)) {
    await refresh();
    // With no answer in time the Mac may have done it all the same: the list it gives now says.
    if (answer.status !== null || loadFailed !== null || binItems().some((x) => binKey(x) === key)) {
      const code = typeof answer.body === "object" && answer.body !== null && typeof (answer.body as { error?: unknown }).error === "string" ? ((answer.body as { error: string }).error) : null;
      // After the list, which clears the line as it is drawn.
      say(purgeFailWords(answer.status, code));
      if (free()) binList.querySelector<HTMLElement>('[data-key="' + CSS.escape(key) + '"]')?.focus();
      return;
    }
  }
  purgedHere.add(key);
  paint();
  // Inside ro: the purge comes back by sync, so this device drops the note's data too.
  await pullNow();
  await refresh();
  announce(name + " was deleted for good.");
  if (!free()) return;
  const rows = binList.querySelectorAll<HTMLElement>(".lib-bin-row [data-act$='-restore']");
  (rows[Math.min(Math.max(0, at), rows.length - 1)] ?? title).focus({ preventScroll: true });
}

async function restoreProject(id: string, name: string): Promise<void> {
  if (projects === null || (await writeProject(bringBack(projects, id))) === null) return void paint();
  hideToast();
  paint();
  announce(name + " is back, with its notes.");
  binList.querySelector<HTMLElement>("button")?.focus();
}

/** Opens Recently deleted in place of a project's notes. */
function openBin(): void {
  if (found !== null) {
    searchInput.value = "";
    found = null;
  }
  binOpen = true;
  readDevices();
  binLimit = BIN_PAGE;
  const phone = isPhone();
  const href = "/?deleted=1";
  if (phone && !inside) {
    history.pushState({ lib: "deleted" }, "", href);
    pushed = true;
  } else history.replaceState(history.state, "", href);
  inside = true;
  paint();
  title.focus({ preventScroll: true });
  announce("Recently deleted: " + (binItems().length === 0 ? "nothing." : binItems().length + (binItems().length === 1 ? " item." : " items.")));
}
binButton.addEventListener("click", () => openBin());

function paintMain(): void {
  const s = projects;
  const searching = found !== null;
  app.dataset.screen = isPhone() && !inside ? "projects" : "notes";
  backButton.hidden = !isPhone();
  title.textContent = binOpen ? "Recently deleted" : searching ? "Search" : placeName(place, s);
  tools.hidden = binOpen;
  bin.hidden = !binOpen;
  grid.hidden = binOpen;
  const shown = shownNotes();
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
  if (binOpen) {
    paintBin();
    empty.hidden = true;
    return;
  }
  const focusId = grid.contains(document.activeElement) ? ((document.activeElement as HTMLElement).closest<HTMLElement>("[data-note]")?.dataset.note ?? null) : null;
  const snippets = new Map((found ?? []).map((f) => [f.note.id, f.snippet] as const));
  const next = nextNote();
  grid.replaceChildren(...shown.map((n, i) => tile(n, i === 0 && !searching && n.id === next, snippets.get(n.id) ?? null)));
  if (current === null || !shown.some((n) => n.id === current)) current = shown[0]?.id ?? null;
  rove();
  empty.hidden = shown.length > 0 || searching;
  // "No notes in Notes" would say the word twice: the project called Notes says it as the whole Library does.
  const placeWords = place === ALL ? null : placeName(place, s);
  empty.textContent = emptyWords(placeWords === "Notes" ? null : placeWords);
  if (focusId !== null) focusTile(focusId);
  paintWaits();
  watchThumbs();
}

// ---- a tile ----------------------------------------------------------------------------------------

function tile(n: Note, isNext: boolean, snippet: string | null): HTMLLIElement {
  const paper = n.thumb?.paper ?? "auto";
  const thumb = el("span", { class: "lib-thumb", attrs: { "data-paper": paper === "auto" ? "auto" : "own", "data-for": n.id } });
  if (paper !== "auto") thumb.style.setProperty("--tile-paper", paper);
  // Nothing on it yet: a calm blank page with a quiet pencil, not a white box that looks broken.
  const blank = isBlankNote(n);
  if (blank) {
    thumb.classList.add("blank");
    thumb.append(canvasIcon("pencil"));
  }
  const where = [snippet !== null ? snippet : changedWords(n.updated, Date.now())];
  // In All notes and in search, the note's project on a line of its own, so neither line is cut on a narrow tile.
  const inProject = (place === ALL || found !== null) && projects !== null && projects.view.projects.length > 1 ? projectById(projects, n.project) : null;
  const project = inProject?.name ?? null;
  // A pinned note says so by a pin before the line, not a word, so a narrow tile keeps "Changed just now" whole.
  const pinned = n.pinned && snippet === null;
  const cap = el("span", { class: "lib-cap" }, [
    ...(isNext ? [el("span", { class: "lib-next", text: "Continue" })] : []),
    el("b", { class: "lib-name", text: n.title }),
    el("span", { class: "lib-when" }, [...(pinned ? [pinIcon()] : []), where.join(" · ")]),
    ...(project === null ? [] : [el("span", { class: "lib-when lib-where" }, [projectIcon(inProject!, true), project])]),
    ...(blank ? [el("span", { class: "sr", text: "Nothing written yet." })] : []),
  ]);
  const body = [thumb, cap];
  const open: HTMLElement = selecting
    ? el("button", { class: "lib-open", attrs: { type: "button", role: "checkbox", "aria-checked": String(chosen.has(n.id)) } }, body)
    : el("a", { class: "lib-open", attrs: { href: noteHref(n.id) } }, body);
  open.dataset.open = n.id;
  const said = (pinned ? "Pinned. " : "") + [...where, ...(project === null ? [] : [project])].join(", ") + (blank ? ". Nothing written yet." : "");
  if (isNext && !selecting) open.setAttribute("aria-label", "Continue: " + n.title + ". " + said);
  else if (pinned) open.setAttribute("aria-label", n.title + ". " + said);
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
    // Opened from here: the next Library opens with Continue on it (the notebook keeps it too, as it opens).
    lastNote = n.id;
    void deviceKeep.set(LAST_PAGE_KEY, n.id);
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

/** A small pin, drawn in the line's own colour; the tile's name says "Pinned". */
function pinIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "lib-pin");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M9 3h6l-1 6 3.5 3.5V14H13v6l-1 1.5L11 20v-6H6.5v-1.5L10 9z");
  svg.append(path);
  return svg;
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
    void deleteNotes([n.id]);
  } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
    e.preventDefault();
    openNoteMenu(n.id, e.currentTarget as HTMLElement);
  }
}

// ---- previews: only for tiles in sight --------------------------------------------------------------

let watcher: IntersectionObserver | null = null;
const drawQueue: string[] = [];
let drawing = 0;
/** Kept previews being fetched and loaded. */
let fetching = 0;
/** Tiles the watcher has not yet reported on: until it does, whether each starts a fetch is not known, so the page is busy. */
const unseen = new Set<Element>();
/** Previews drawn here this visit, by note, as an address an image can show. */
const drawn = new Map<string, string>();

function watchThumbs(): void {
  watcher?.disconnect();
  unseen.clear();
  const seen = (box: HTMLElement): void => {
    watcher?.unobserve(box);
    void showThumb(box);
  };
  if (typeof IntersectionObserver === "undefined") {
    for (const box of grid.querySelectorAll<HTMLElement>(".lib-thumb")) seen(box);
    return;
  }
  watcher = new IntersectionObserver((items) => {
    for (const it of items) {
      unseen.delete(it.target);
      if (it.isIntersecting) seen(it.target as HTMLElement);
    }
    busy();
  }, { rootMargin: "200px" });
  for (const box of grid.querySelectorAll<HTMLElement>(".lib-thumb")) {
    unseen.add(box);
    watcher.observe(box);
  }
  busy();
}

async function showThumb(box: HTMLElement): Promise<void> {
  const id = box.dataset.for ?? "";
  const n = pages.find((x) => x.id === id);
  if (n === undefined) return;
  const had = drawn.get(id);
  if (had !== undefined) {
    put(box, had);
    return;
  }
  if (n.thumb !== null && !needsThumb(n)) {
    fetching++;
    busy();
    const src = await mediaSrc(thumbPath(n.thumb.blob)).catch(() => null);
    if (src !== null && put(box, src, true)) return;
    fetching--;
    busy();
    if (src !== null) return;
  }
  // No preview yet (a note made before previews, or written on another device since): drawn here, from its ink.
  if (n.strokes === 0 && n.thumb === null) return;
  if (!drawQueue.includes(id)) drawQueue.push(id);
  pump();
}

/** Shows a preview in its tile; counted: the fetch it ends is done once the picture has loaded (or failed). Whether it was put. */
function put(box: HTMLElement, src: string, counted = false): boolean {
  if (box.querySelector("img")) return false;
  const img = el("img", { attrs: { alt: "", decoding: "async", draggable: "false" } });
  img.addEventListener("load", () => box.classList.add("shown"), { once: true });
  if (counted) {
    const done = (): void => {
      fetching--;
      busy();
    };
    img.addEventListener("load", done, { once: true });
    img.addEventListener("error", done, { once: true });
  }
  img.src = src;
  box.append(img);
  return true;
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
  busy();
}

/** Said on the page while previews are being drawn, kept or fetched, or tiles wait for the watcher's first report, so a test can wait for the quiet before it leaves. */
function busy(): void {
  document.documentElement.toggleAttribute("data-library-drawing", drawing > 0 || drawQueue.length > 0 || fetching > 0 || unseen.size > 0);
}

const localText = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const localJson = (key: string): unknown => {
  try {
    return JSON.parse(localText(key) ?? "null");
  } catch {
    return null;
  }
};

/** A page's paper and its sections' show choices as the notebook on this device takes them (ink-page.ts paperOf, shownAs). */
function pageLook(id: string): { paper: ReturnType<typeof paperOf>; shown: ReturnType<typeof parseShowModes> } {
  const forNew = paperForNew(parsePaperChoice(deviceKeep.get(PAPER_NEW_KEY)), parseSettings(localJson(SETTINGS_KEY)).paper);
  return { paper: paperOf(parsePaperChoice(localText(paperKey(id))), forNew, parsePaper(localText(PAPER_KEY))), shown: parseShowModes(localText(SHOW_KEY)) };
}

/** A note's preview drawn from its ink and sections, shown, and kept for every device. */
async function drawFromInk(id: string): Promise<void> {
  const [strokesAnswer, canvasAnswer] = await Promise.all([getJson(API_STROKES + "?page=" + encodeURIComponent(id)), getJson(canvasPath(id))]);
  if (!ok(strokesAnswer)) return;
  const strokes = parseStrokeList(strokesAnswer.body).strokes;
  const regions = ok(canvasAnswer) ? (parseCanvas(canvasAnswer.body, id)?.regions ?? []) : [];
  const cs = getComputedStyle(document.documentElement);
  const colours = canvasColours((t) => cs.getPropertyValue(t));
  const look = pageLook(id);
  const snap: ThumbSnapshot = { strokes, regions, paper: paperBg(look.paper.colour), pattern: look.paper.style, show: (r) => shownAs(r, look.shown[r.id]), ink: (c) => inkColour(c, colours) };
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
  await pageWork(sendJson("PUT", API_LIBRARY_THUMB, JSON.stringify({ of: id, png: t.png, paper: t.paper, strokes: t.strokes })));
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

/** A question's guard ends with it: the menu is a menu again. */
function stopSettling(): void {
  settling?.stop();
  settling = null;
  delete menu.dataset.settled;
}

function closeMenu(returnFocus = true): void {
  if (menu.hidden) return;
  stopSettling();
  menu.hidden = true;
  scrim.hidden = true;
  menu.replaceChildren();
  viewButton.setAttribute("aria-expanded", "false");
  const back = menuReturn;
  menuReturn = null;
  if (returnFocus && back?.isConnected) back.focus({ preventScroll: true });
  // A delete for good whose question was closed before the Mac answered.
  paintWaits();
}

function item(label: string, act: string, run: () => void, extra: Readonly<Record<string, string>> = {}): HTMLButtonElement {
  const b = el("button", { class: "lib-item", text: label, attrs: { type: "button", role: "menuitem", "data-act": act, tabindex: "-1", ...extra } });
  b.addEventListener("click", run);
  return b;
}

function showMenu(nodes: Node[], label: string, anchor: HTMLElement, at?: { x: number; y: number }): void {
  if (menu.hidden) menuOpens++;
  stopSettling();
  menu.replaceChildren(...nodes);
  // A menu, unless a question stands in its place (askPurge).
  menu.setAttribute("role", "menu");
  menu.removeAttribute("aria-labelledby");
  menu.removeAttribute("aria-describedby");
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
scrim.addEventListener("click", () => {
  // The second tap of the one that asked may land beside the question: it leaves it open.
  if (settling === null || settling.settled) closeMenu();
});

function noteById(id: string): Note | undefined {
  return pages.find((n) => n.id === id);
}

function openNoteMenu(id: string, anchor: HTMLElement, at?: { x: number; y: number }, start: "rename" | "move" | null = null): void {
  const n = noteById(id);
  if (n === undefined) return;
  // Another note's options are the one thing in front now: the last act's Undo note goes (a delete stays in Recently
  // deleted, a move can be made again), so the two never stand on the screen together.
  hideToast();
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
        void deleteNotes([n.id]);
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
    void wrote(postJson(renamePath(n.id), renameBody(t))).then((answer) => {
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
  const openedAt = menuOpens;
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
  showToast(moves.length === 1 ? "Moved " + (noteById(ids[0]!)?.title ?? "the note") + " to " + name + "." : "Moved " + moves.length + " notes to " + name + ".", undo, undefined, openedAt);
}

async function duplicate(n: Note): Promise<void> {
  closeMenu(false);
  const answer = await wrote(pageWork(postJson(duplicatePath(n.id), "{}")));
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
  const answer = await oneByOne({ path: API_LIBRARY_PIN, body: JSON.stringify({ of: n.id, pinned }), about: n.id });
  if (answer === null) return;
  if (!ok(answer)) return say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : "That did not work. Try again.");
  library = parseLibrary(answer.body);
  library = { thumbs: new Map([...pages].filter((p) => p.thumb !== null).map((p) => [p.id, p.thumb!])), pins: library.pins };
  pages = pages.map((p) => ({ ...p, pinned: library.pins.includes(p.id) }));
  paint();
  focusTile(n.id);
  announce(pinned ? n.title + " is pinned to the top." : n.title + " is not pinned.");
}

// ---- delete, with Undo -----------------------------------------------------------------------------

/**
 * Deletes notes at once, as the notebook does (page.remove, carrying what it has seen, so a write made unseen on
 * another device keeps the note); Undo restores them (page.restore). They stay under Recently deleted until restored.
 * Deleting the last note of a project leaves it empty: the Library makes no note in its place.
 */
async function deleteNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const shown = shownNotes();
  const firstAt = Math.max(0, shown.findIndex((x) => ids.includes(x.id)));
  const after = shown.slice(firstAt).find((n) => !ids.includes(n.id))?.id ?? shown.find((n) => !ids.includes(n.id))?.id ?? null;
  const names = new Map(ids.map((id) => [id, noteById(id)?.title ?? "the note"] as const));
  const openedAt = menuOpens;
  const answers = await Promise.all(ids.map((id) => wrote(postJson(removePagePath(id), "{}"))));
  const done = ids.filter((_, i) => ok(answers[i]!));
  if (done.length < ids.length) {
    say(answers.some((a) => a.status === 404) ? "Lära on your Mac cannot delete notes yet." : answers.some((a) => a.status === null) ? "Lära on your Mac is not answering. Try again when it is back." : "A note was not deleted. Try again.");
  }
  if (done.length === 0) return;
  selecting = false;
  chosen = new Set();
  pages = pages.filter((n) => !done.includes(n.id));
  current = after;
  await reloadPages();
  paint();
  const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-delete" } });
  undo.addEventListener("click", () => {
    hideToast();
    undo.disabled = true;
    void (async () => {
      const back = await Promise.all(done.map((id) => wrote(postJson(restorePagePath(id), "{}"))));
      if (back.some((a) => !ok(a))) say("A note was not brought back. It is under Recently deleted.");
      await reloadPages();
      paint();
      const first = done.find((id, i) => ok(back[i]!));
      if (first !== undefined) focusTile(first);
      announce(done.length === 1 ? names.get(done[0]!) + " is back." : done.length + " notes are back.");
    })();
  });
  showToast(done.length === 1 ? "Deleted " + names.get(done[0]!) + "." : "Deleted " + done.length + " notes.", undo, undefined, openedAt);
}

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
  const openedAt = menuOpens;
  if (projects === null || (await writeProject(archiveProject(projects, p.id, to))) === null) return;
  if (to && place === p.id) setPlace(ALL);
  paint();
  if (openedAt === menuOpens) (projectList.querySelector<HTMLElement>('[aria-current="true"]') ?? title).focus();
  announce(to ? "Archived " + p.name + ". It is kept, under Archived." : p.name + " is back in the list.");
}

async function projectDelete(p: Project): Promise<void> {
  closeMenu(false);
  const openedAt = menuOpens;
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
  showToast("Deleted " + p.name + ".", undo, undefined, openedAt);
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
  const answer = await pageWork(postJson(API_PAGES, JSON.stringify({ title: newNoteTitle(new Date()) })));
  const made = ok(answer) ? parsePageReply(answer.body) : undefined;
  if (made === undefined) {
    newNote.disabled = false;
    return say(answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : "The new note was not made. Try again.");
  }
  // It lands in the project in view; if that write fails, it is in Notes and opens all the same.
  if (projects !== null && place !== ALL && place !== DEFAULT_PROJECT) {
    const behind = line.open().length > 0;
    const filed = writeProject(movePage(projects, made.id, place));
    // Behind a write the Mac has not answered, it goes as the page is left: the note opens now.
    if (!behind) await filed;
  }
  lastNote = made.id;
  await deviceKeep.set(LAST_PAGE_KEY, made.id);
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
      el("p", { class: "lib-menu-h lib-sec-h", text: "Show as", attrs: { id: "lib-show-h" } }),
      el("div", { attrs: { role: "group", "aria-labelledby": "lib-show-h" } }, (["tiles", "list"] as Layout[]).map((l) => choice(LAYOUT_WORDS[l], prefs.layout === l, "layout-" + l, () => setPrefs({ ...prefs, layout: l })))),
      el("p", { class: "lib-menu-h lib-sec-h", text: "Order by", attrs: { id: "lib-sort-h" } }),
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
deleteChosen.addEventListener("click", () => void deleteNotes([...chosen]));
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
  binOpen = false;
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
  binOpen = false;
  history.replaceState(history.state, "", "/");
  paint();
  (projectList.querySelector<HTMLElement>('[aria-current="true"]') ?? projectList.querySelector<HTMLElement>("button"))?.focus();
});
addEventListener("popstate", () => {
  const { project, deleted } = readAddress();
  pushed = false;
  binOpen = deleted;
  if (deleted) readDevices();
  inside = project !== null || deleted;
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
  const { project, from, deleted } = readAddress();
  if (deleted) {
    place = placeOf(deviceKeep.get(PLACE_KEY), projects);
    binOpen = true;
    readDevices();
    inside = true;
  } else if (from !== null) {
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
