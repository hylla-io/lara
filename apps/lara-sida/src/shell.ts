/**
 * The app shell: one module every page mounts. It owns the ≡ button (at the left of a thin bar
 * with the trail, or floating on a canvas and draggable to any corner), the sync dot on it, and the
 * one panel the button opens: search, a "View" slot, a tools slot and the six places. SHELL.md says
 * how a page mounts it. The pure parts (places, corners, theme, words) are exported for tests.
 */
import { pageLabel, parsePageList } from "./api.ts";
import { blobPath, type Fallback, parseSearch, searchPath } from "./canvas-api.ts";
import { courseHref } from "./course-data.ts";
import { EXPLAINERS_PAGE, keptHash } from "./explainer-data.ts";
import { API_PROJECTS, pageProjectNames, parseProjects } from "./projects-data.ts";
import { libraryHref } from "./library-data.ts";
import { inlineMathNodes } from "./math-inline.ts";
import { mathSvg } from "./math-view.ts";
import { getJson } from "./dom.ts";
import { inApplet, mediaSrc } from "./transport.ts";
import { applyTheme, store, stored, THEME_KEY } from "./theme.ts";
import { helpRow } from "./help-row.ts";

export { applyTheme, parseTheme, setTheme, THEME_KEY, type ThemeChoice, themeChoice, THEMES } from "./theme.ts";

// ---- places --------------------------------------------------------------------------------------

export type PlaceId = "notebook" | "course" | "tutor" | "hand" | "explainers" | "settings";

export interface Place {
  readonly id: PlaceId;
  readonly label: string;
  /** The address of the place's first page, on this server. */
  readonly href: string;
  /** The class that sets the place colour (--a) in lara.css. */
  readonly tone: string;
  /** False while the place has no page yet: the menu leaves it out rather than link to nothing. */
  readonly built: boolean;
}

/** The six places, always in this order. Flip built to true in the change that adds the page. */
export const PLACES: readonly Place[] = [
  // The Library (library-page.ts) is the home: every note, by project. A note itself opens at /?page=<id>.
  { id: "notebook", label: "Library", href: "/", tone: "p-notebook", built: true },
  { id: "course", label: "Course", href: "/course.html", tone: "p-course", built: true },
  { id: "tutor", label: "Tutor", href: "/tutor.html", tone: "p-tutor", built: true },
  { id: "hand", label: "My hand", href: "/hand.html", tone: "p-hand", built: true },
  { id: "explainers", label: "Explainers", href: "/paj.html", tone: "p-explain", built: true },
  { id: "settings", label: "Settings", href: "/settings.html", tone: "p-settings", built: true },
];

export const placeOf = (id: PlaceId): Place => PLACES.find((p) => p.id === id) ?? PLACES[0]!;
export const shownPlaces = (): readonly Place[] => PLACES.filter((p) => p.built);

// ---- the trail -----------------------------------------------------------------------------------

export interface TrailStep {
  readonly label: string;
  /** Every step but the last has an address; the last is the page you are on. */
  readonly href?: string;
}

/** The trail as drawn: the place alone when the page gives none; the last step never links. */
export function trailOf(place: PlaceId, given: readonly TrailStep[] | undefined): readonly TrailStep[] {
  const steps = given && given.length > 0 ? given : [{ label: placeOf(place).label }];
  return steps.map((s, i) => (i === steps.length - 1 ? { label: s.label } : s));
}

// ---- the sync dot --------------------------------------------------------------------------------

export type SyncState = "saved" | "saving" | "offline";

export const SYNC_WORDS: Readonly<Record<SyncState, string>> = {
  saved: "All saved",
  saving: "Saving",
  offline: "Offline: kept on this device",
};

/** The button's name: what it does, then the sync state when a page drives one. */
export function menuLabel(sync: string | null, canvas: boolean): string {
  const base = canvas ? "Menu: tools and places" : "Menu: places and search";
  return sync ? base + ". " + sync : base;
}

// ---- the floating button's corner ----------------------------------------------------------------

export type Corner = "top-right" | "top-left" | "bottom-left" | "bottom-right";
export const CORNER_KEY = "lara-menu-side";
const CORNERS: readonly Corner[] = ["top-right", "top-left", "bottom-left", "bottom-right"];

export const parseCorner = (v: string | null | undefined): Corner => (CORNERS as readonly string[]).includes(v ?? "") ? (v as Corner) : "top-right";

/** The corner nearest a point inside a box. */
export function nearestCorner(x: number, y: number, box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }): Corner {
  const left = x < box.left + box.width / 2;
  const bottom = y > box.top + box.height / 2;
  return bottom ? (left ? "bottom-left" : "bottom-right") : left ? "top-left" : "top-right";
}

/** An arrow key moves the button to the neighbouring corner on that side; other keys leave it. */
export function cornerAfterKey(corner: Corner, key: string): Corner {
  const left = corner.endsWith("left");
  const bottom = corner.startsWith("bottom");
  const make = (b: boolean, l: boolean): Corner => ((b ? "bottom-" : "top-") + (l ? "left" : "right")) as Corner;
  switch (key) {
    case "ArrowLeft":
      return make(bottom, true);
    case "ArrowRight":
      return make(bottom, false);
    case "ArrowUp":
      return make(false, left);
    case "ArrowDown":
      return make(true, left);
    default:
      return corner;
  }
}

/** lara.css's data-side for a corner; top right is the default and has none. */
export const sideAttr = (c: Corner): string | null => (c === "top-right" ? null : c === "top-left" ? "left" : c);

export const cornerWords = (c: Corner): string => c.replace("-", " ");

// ---- search hits ---------------------------------------------------------------------------------

export interface HitRow {
  readonly title: string;
  readonly where: string;
  readonly href: string;
  /** The page and section the row opens, for a page that goes there itself (onHit). */
  readonly page: string;
  readonly region?: string;
  /** A small picture of the region, by its address. */
  readonly thumb?: string;
}

export const HITS_SHOWN = 8;

/** The rows the panel lists for a search answer, each a link into the notebook. */
export function hitRows(answer: unknown, pages: unknown, projects: ReadonlyMap<string, string> = new Map()): readonly HitRow[] {
  // A page is named by its title; one not (yet) in the list is never named by its id.
  const names = new Map(parsePageList(pages).map((p) => [p.id, p.title.trim() === "" ? "Untitled page" : pageLabel(p)] as const));
  return parseSearch(answer)
    .hits.slice(0, HITS_SHOWN)
    .map((h) => ({
      title: h.snippet !== "" ? h.snippet : "A marked picture",
      // Found by meaning alone, the words may not be in it: the row says so.
      // The page's project, once there is more than Notes (projects-data.ts pageProjectNames).
      where: (names.get(h.page) ?? "A page of your notebook") + (projects.has(h.page) ? " · " + projects.get(h.page)! : "") + (h.by === "meaning" ? " · by meaning" : "") + (h.pictureLeftOut ? " · picture not searched" : ""),
      href: "/?page=" + encodeURIComponent(h.page) + (h.region ? "&region=" + encodeURIComponent(h.region) : ""),
      page: h.page,
      ...(h.region ? { region: h.region } : {}),
      ...(h.picture ? { thumb: blobPath(h.picture) } : {}),
    }));
}

export interface ConceptRow {
  readonly title: string;
  readonly where: string;
  readonly href: string;
}

export interface ExplainerRow {
  readonly title: string;
  readonly href: string;
}

/** The kept explainers the search found, by title alone: each opens the explainer. */
export function explainerRows(answer: unknown): readonly ExplainerRow[] {
  return parseSearch(answer).explainers.slice(0, 5).map((x) => ({ title: x.title, href: EXPLAINERS_PAGE + keptHash(x.id) }));
}

/**
 * A search row's words as the page shows them: a LaTeX line break (\\, \newline) is a space, and
 * the mathematics is drawn: each $…$ in a sentence, or the whole snippet when it is bare LaTeX (a
 * converted section's LaTeX, with no words around it). Never raw backslashes when it can be drawn.
 */
export function rowText(text: string): { readonly latex: string | null; readonly text: string } {
  // A line break between two formulas is a space in words, and a wide space in drawn maths, so "= 6" and "2" never run together.
  const lines = text.split(/\s*(?:\\\\|\\newline\b)\s*/).map((s) => s.trim()).filter((s) => s !== "");
  const flat = lines.join(" ").replace(/\s+/g, " ").trim();
  const delimited = /\$|\\\(|\\\[/.test(flat);
  const words = flat.replace(/\\[a-zA-Z]+/g, " ").match(/[A-Za-z]{3,}/g) ?? [];
  const bare = !delimited && /\\[a-zA-Z]+|[\^_]/.test(flat) && words.length <= 3;
  return { latex: bare ? lines.join(" \\qquad ").replace(/&/g, " ").replace(/\s+/g, " ") : null, text: flat };
}

/** rowText as nodes: words as text, the mathematics drawn. */
export function rowNodes(text: string): Node[] {
  const t = rowText(text);
  if (t.latex !== null) {
    const svg = mathSvg({ latex: t.latex, em: 15, inline: true });
    if (svg !== null) {
      const span = document.createElement("span");
      span.className = "imath inl";
      span.append(svg);
      return [span];
    }
  }
  return inlineMathNodes(t.text, 15);
}

/** The concepts the search found, each a link to its place in the course; the gist says what it is. */
export function conceptRows(answer: unknown): readonly ConceptRow[] {
  return parseSearch(answer).concepts.map((c) => ({ title: c.title, where: c.gist, href: courseHref({ kind: "concept", id: c.id }) }));
}

/** The one plain line when search by meaning is on but the answer is word matches alone. */
export const FALLBACK_WORDS: Readonly<Record<Fallback, string>> = {
  "not-ready": "Search by meaning is not set up on your Mac yet, so these are word matches.",
  building: "Search by meaning is still reading your notes, so these are word matches.",
  unreachable: "Search by meaning could not be reached, so these are word matches.",
  spent: "Search by meaning has reached today's spending cap, so these are word matches.",
  failed: "Search by meaning did not work this time, so these are word matches.",
};

export const conceptsWords = (n: number): string => (n === 1 ? "1 concept found." : n + " concepts found.");

export const hitsWords = (n: number): string => (n === 0 ? "Nothing found in your notebook." : n === 1 ? "1 place found." : n + " places found.");

// ---- icons (the design's sprite, drawn as DOM) ----------------------------------------------------

type Shape = readonly [tag: "path" | "rect" | "circle", attrs: Readonly<Record<string, string>>];
const ICONS: Readonly<Record<string, readonly Shape[]>> = {
  menu: [["path", { d: "M4 7h16M4 12h16M4 17h16" }]],
  search: [["circle", { cx: "11", cy: "11", r: "6.5" }], ["path", { d: "M20 20l-4.2-4.2" }]],
  notebook: [["rect", { x: "5", y: "3.5", width: "14", height: "17", rx: "2" }], ["path", { d: "M9 3.5v17M12 8h4M12 11.5h4" }]],
  course: [["path", { d: "M3 9l9-4.5L21 9l-9 4.5z" }], ["path", { d: "M7 11v4.5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V11" }], ["path", { d: "M21 9v5" }]],
  tutor: [["path", { d: "M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z" }], ["path", { d: "M8.5 11h.01M12 11h.01M15.5 11h.01" }]],
  hand: [["path", { d: "M3.5 16c2.5 0 3-9 5.5-9 2.2 0 .2 8 2.6 8 1.9 0 2-4.5 3.9-4.5 1.6 0 1.4 3 3 3 .9 0 1.6-.6 2-1.2" }], ["path", { d: "M3.5 20h17" }]],
  explainers: [["rect", { x: "3", y: "4.5", width: "18", height: "13", rx: "2" }], ["path", { d: "M10 8.5v5l4.3-2.5z" }], ["path", { d: "M8 20.5h8" }]],
  settings: [["path", { d: "M4 7h9M17 7h3M4 17h3M11 17h9" }], ["circle", { cx: "15", cy: "7", r: "2" }], ["circle", { cx: "9", cy: "17", r: "2" }]],
};

const SVG = "http://www.w3.org/2000/svg";

export function icon(name: string, small = false): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", small ? "i sm" : "i");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [tag, attrs] of ICONS[name] ?? []) {
    const shape = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, v);
    svg.append(shape);
  }
  return svg;
}

/** sessionStorage, read and written safely: a private window keeps nothing. */
function sessionStore(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function sessionKeep(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Kept for this page only.
  }
}

/** A search hit's picture: its path in a browser; inside Zephium the bytes come through the host (mediaSrc). */
function thumbImage(path: string): HTMLImageElement {
  const img = make("img", { class: "thumb", alt: "", width: "44", height: "44", loading: "lazy" });
  if (!inApplet()) img.src = path;
  else
    void mediaSrc(path).then((src) => {
      if (src === null) return;
      img.addEventListener("load", () => URL.revokeObjectURL(src), { once: true });
      img.src = src;
    });
  return img;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Readonly<Record<string, string>> = {}, children: readonly (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// ---- mounting ------------------------------------------------------------------------------------

export interface ShellOptions {
  /** Which of the six places this page belongs to. */
  readonly place: PlaceId;
  /** Bar pages: the way back up, ending with this page. Defaults to the place alone. */
  readonly trail?: readonly TrailStep[];
  /** A canvas page: no bar; the button floats and can be dragged to any corner. */
  readonly canvas?: boolean;
  /** The element the shell is put into; defaults to #app. */
  readonly root?: HTMLElement;
  /**
   * A search hit was pressed: the page may go there itself (the notebook glides to a section on
   * the same page, leaving Back) and returns true; false lets the link open as usual.
   */
  readonly onHit?: (hit: { readonly page: string; readonly region?: string }) => boolean;
}

export interface ViewChoice {
  readonly id: string;
  readonly label: string;
}

export interface ViewsSpec {
  readonly items: readonly ViewChoice[];
  readonly current: string;
  /** Called with the id the person picked; the page then shows that view of its content. */
  readonly pick: (id: string) => void;
}

export interface Shell {
  /** Sets the sync dot and the words that go with it; null takes the dot away. */
  sync(state: SyncState | null, words?: string): void;
  /** Puts the page's own tools in the panel under a heading; no nodes takes the section away. */
  tools(nodes: readonly Node[], heading?: string): void;
  /** Puts the page's own heading at the very top of the panel, above the saved line and the search (the notebook: the page's name). */
  top(nodes: readonly Node[]): void;
  /** Lists the views of the page's content in the panel's "View" slot; null takes it away. */
  views(spec: ViewsSpec | null): void;
  /** Draws the trail again, for a page that moves between levels without loading (a bar page only). */
  trail(steps: readonly TrailStep[]): void;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
  /** How many times the panel has been opened: an answer that comes late closes it only if it is still the same opening. */
  readonly opens: number;
  readonly button: HTMLButtonElement;
  readonly panel: HTMLElement;
}

let mounted = false;

export function mountShell(options: ShellOptions): Shell {
  if (mounted) throw new Error("lara-sida: the shell is mounted once per page");
  mounted = true;
  applyTheme();
  const root = options.root ?? document.getElementById("app");
  if (!root) throw new Error("lara-sida: the page has no #app for the shell");
  const canvas = options.canvas === true;
  const here = placeOf(options.place);
  root.classList.add("app", here.tone);

  // the button
  const syncDot = make("span", { class: "sync", "aria-hidden": "true" });
  syncDot.hidden = true;
  const button = make("button", { type: "button", class: canvas ? "menu-btn float" : "menu-btn", "aria-expanded": "false", "aria-controls": "shell-menu" }, [icon("menu"), syncDot]);
  let syncWords: string | null = null;
  const label = (): void => button.setAttribute("aria-label", menuLabel(syncWords, canvas));
  label();

  // the panel
  const scrim = make("div", { class: "scrim" });
  scrim.hidden = true;
  const panel = make("nav", { class: "menu", id: "shell-menu", "aria-label": "Menu", tabindex: "-1" });
  panel.hidden = true;

  const topSlot = make("div", { class: "menu-top" });
  topSlot.hidden = true;
  // The panel says the sync state in words beside the dot's shape; a screen reader hears it change.
  const syncLine = make("p", { class: "menu-sync small", role: "status" });
  syncLine.hidden = true;

  const query = make("input", { type: "search", name: "q", "aria-label": "Search your notebook", placeholder: "Search your notebook", enterkeyhint: "search", autocomplete: "off", maxlength: "200" });
  const form = make("form", { class: "field menu-search", role: "search" }, [icon("search"), query]);
  const hitNote = make("p", { class: "small muted menu-note", role: "status" });
  // Concepts first: the course is where an idea is explained; the notes follow.
  const conceptCount = make("span", { class: "count" });
  const conceptHead = make("h3", { class: "sect-h", id: "shell-concepts-h" }, ["Concepts", conceptCount]);
  const conceptRowsList = make("ul", { class: "rows", "aria-labelledby": "shell-concepts-h" });
  const conceptList = make("section", { class: "menu-concepts" }, [conceptHead, conceptRowsList]);
  conceptList.hidden = true;
  // Kept explainers the words found: sparse, a title that opens it.
  const explainerCount = make("span", { class: "count" });
  const explainerHead = make("h3", { class: "sect-h", id: "shell-explainers-h" }, ["Explainers", explainerCount]);
  const explainerRowsList = make("ul", { class: "rows", "aria-labelledby": "shell-explainers-h" });
  const explainerList = make("section", { class: "menu-explainers" }, [explainerHead, explainerRowsList]);
  explainerList.hidden = true;
  const hitCount = make("span", { class: "count" });
  const hitHead = make("h3", { class: "sect-h", id: "shell-hits-h" }, ["In your notebook", hitCount]);
  const hitRowsList = make("ul", { class: "rows", "aria-labelledby": "shell-hits-h" });
  const hitList = make("section", { class: "menu-hits" }, [hitHead, hitRowsList]);
  hitList.hidden = true;

  const viewHead = make("h2", { id: "shell-view-h" }, ["View"]);
  const viewSeg = make("div", { class: "seg", role: "group", "aria-labelledby": "shell-view-h" });
  const viewBox = make("section", { class: "menu-views" }, [viewHead, viewSeg]);
  viewBox.hidden = true;

  const toolsHead = make("h2", { id: "shell-tools-h" }, ["Tools"]);
  const toolsSlot = make("div", { class: "menu-tools" });
  const toolsBox = make("section", { class: "menu-tools-box", "aria-labelledby": "shell-tools-h" }, [toolsHead, toolsSlot]);
  toolsBox.hidden = true;

  // On a note (the canvas) the first row leads back to the Library, at the note's project; Go to then leaves the Library out.
  const fromPage = canvas ? new URLSearchParams(location.search).get("page") : null;
  const back = make("a", { class: "menu-back", id: "shell-library", href: libraryHref(fromPage === null ? {} : { from: fromPage }) }, [make("span", { class: "chev", "aria-hidden": "true" }, ["\u2039"]), "Library"]);
  const places = make(
    "ul",
    { class: "places", "aria-labelledby": "shell-go-h" },
    shownPlaces().filter((p) => !(canvas && p.id === "notebook")).map((p) => {
      const a = make("a", { href: p.href }, [icon(p.id), make("span", {}, [p.label])]);
      if (p.id === here.id) a.setAttribute("aria-current", "page");
      return make("li", { class: p.tone }, [a]);
    }),
  );
  if (canvas) panel.append(back);
  panel.append(topSlot, syncLine, form, hitNote, conceptList, explainerList, hitList, viewBox, toolsBox, make("h2", { id: "shell-go-h" }, ["Go to"]), places);
  panel.append(helpRow());

  // the live words for corner moves
  const said = make("p", { class: "sr", role: "status" });

  const ol = make("ol");
  const drawTrail = (given: readonly TrailStep[] | undefined): void => {
    const trail = trailOf(options.place, given);
    ol.replaceChildren(
      ...trail.map((s, i) => {
        const last = i === trail.length - 1;
        // A step's label may hold mathematics ("Why $\sqrt{2}$ is irrational"): drawn, never shown as raw LaTeX.
        const label = inlineMathNodes(s.label, 15);
        return last || !s.href ? make("li", last ? { "aria-current": "page" } : {}, label) : make("li", {}, [make("a", { href: s.href }, label)]);
      }),
    );
  };
  if (canvas) {
    root.append(button, scrim, panel, said);
  } else {
    drawTrail(options.trail);
    const bar = make("header", { class: "bar" }, [button, make("nav", { class: "crumbs", "aria-label": "Where you are" }, [ol])]);
    root.prepend(bar, scrim, panel, said);
  }

  // A choice made in another tab shows here too.
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY || e.key === null) applyTheme();
  });

  // open and close
  let corner: Corner = parseCorner(stored(CORNER_KEY));
  const placeButton = (): void => {
    const side = sideAttr(corner);
    if (side === null) delete button.dataset.side;
    else button.dataset.side = side;
  };
  if (canvas) {
    placeButton();
    button.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown ArrowLeft ArrowRight");
  }

  let opens = 0;
  const open = (): void => {
    if (!panel.hidden) return;
    opens++;
    panel.classList.toggle("right", canvas && corner.endsWith("right"));
    panel.classList.toggle("low", canvas && corner.startsWith("bottom"));
    panel.hidden = false;
    scrim.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const first = panel.querySelector<HTMLElement>("a[aria-current]") ?? panel;
    first.focus({ preventScroll: true });
  };
  const close = (returnFocus = true): void => {
    if (panel.hidden) return;
    panel.hidden = true;
    scrim.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (returnFocus) button.focus({ preventScroll: true });
  };

  let dragged = false;
  button.addEventListener("click", () => {
    if (dragged) {
      dragged = false;
      return;
    }
    if (panel.hidden) open();
    else close();
  });
  scrim.addEventListener("click", () => close());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      e.preventDefault();
      close();
    }
  });
  // Tabbing out of the panel closes it, as a disclosure does.
  panel.addEventListener("focusout", (e) => {
    const to = e.relatedTarget;
    if (to instanceof Node && !panel.contains(to) && to !== button) close(false);
  });

  // the floating button: drag to a corner, or arrow keys
  if (canvas) {
    const moveTo = (next: Corner): void => {
      if (next === corner) return;
      corner = next;
      store(CORNER_KEY, corner === "top-right" ? null : corner);
      placeButton();
      said.textContent = "Menu button moved to the " + cornerWords(corner) + ".";
    };
    let start: { x: number; y: number; id: number } | null = null;
    button.addEventListener("pointerdown", (e) => {
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      dragged = false;
      try {
        button.setPointerCapture(e.pointerId);
      } catch {
        // a pointer already gone
      }
    });
    button.addEventListener("pointermove", (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dragged && Math.abs(dx) + Math.abs(dy) < 8) return;
      dragged = true;
      button.classList.add("dragging");
      button.style.translate = dx + "px " + dy + "px";
    });
    const end = (e: PointerEvent): void => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      button.classList.remove("dragging");
      button.style.translate = "";
      if (dragged) {
        if (!panel.hidden) close(false);
        moveTo(nearestCorner(e.clientX, e.clientY, root.getBoundingClientRect()));
        // The click that follows this pointerup is the drag's, not a press; one that never comes must not eat the next press.
        setTimeout(() => {
          dragged = false;
        }, 0);
      }
    };
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
    button.addEventListener("keydown", (e) => {
      const next = cornerAfterKey(corner, e.key);
      if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        moveTo(next);
      }
    });
  }

  // search
  let asked = 0;
  const search = async (): Promise<void> => {
    const q = query.value.trim();
    if (q === "") return;
    const mine = ++asked;
    hitNote.textContent = "Searching…";
    // Always "both": the server sends nothing out unless search by meaning is switched on in Settings.
    // The page list each time, so a page made since the last search is named by its title too.
    const [answer, list, projectsAnswer] = await Promise.all([getJson(searchPath(q, "both")), getJson("/api/pages"), getJson(API_PROJECTS)]);
    if (mine !== asked) return;
    const pages = list.status === 200 ? list.body : null;
    if (answer.status !== 200) {
      hitList.hidden = true;
      conceptList.hidden = true;
      explainerList.hidden = true;
      hitNote.textContent =
        answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : answer.status === 400 ? "Search needs a word of letters or digits." : "The search did not answer. Try again.";
      return;
    }
    const parsed = parseSearch(answer.body);
    const rows = hitRows(answer.body, pages, pageProjectNames(projectsAnswer.status === 200 ? parseProjects(projectsAnswer.body) : null));
    const concepts = conceptRows(answer.body);
    const explainers = explainerRows(answer.body);
    const total = parsed.hits.length;
    conceptRowsList.replaceChildren(...concepts.map((c) => make("li", {}, [make("a", { class: "row", href: c.href }, [make("span", { class: "t" }, [make("b", {}, rowNodes(c.title)), make("span", {}, rowNodes(c.where))])])])));
    explainerRowsList.replaceChildren(...explainers.map((x) => make("li", {}, [make("a", { class: "row", href: x.href }, [make("span", { class: "t" }, [make("b", {}, rowNodes(x.title))])])])));
    explainerCount.textContent = String(explainers.length);
    explainerList.hidden = explainers.length === 0;
    conceptCount.textContent = String(concepts.length);
    conceptList.hidden = concepts.length === 0;
    hitRowsList.replaceChildren(
      ...rows.map((r) => {
        // The picture repeats what the row's words name, so it is hidden from a screen reader.
        const thumb = r.thumb !== undefined ? [thumbImage(r.thumb)] : [];
        const a = make("a", { class: "row", href: r.href }, [...thumb, make("span", { class: "t" }, [make("b", {}, rowNodes(r.title)), make("span", {}, [r.where])])]);
        a.addEventListener("click", (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !options.onHit) return;
          if (!options.onHit(r.region !== undefined ? { page: r.page, region: r.region } : { page: r.page })) return;
          e.preventDefault();
          close(false);
        });
        return make("li", {}, [a]);
      }),
    );
    hitCount.textContent = String(total);
    hitList.hidden = rows.length === 0;
    // The count is in the heading; the note speaks only when there is nothing, or more than is shown.
    const lines: string[] = [];
    if (parsed.fallback !== null) lines.push(FALLBACK_WORDS[parsed.fallback]);
    if (rows.length === 0 && concepts.length === 0 && explainers.length === 0) lines.push(hitsWords(0));
    else if (total > rows.length) lines.push("The best " + rows.length + " of " + total + " are shown.");
    hitNote.textContent = lines.join(" ");
    said.textContent = hitsWords(total) + (concepts.length > 0 ? " " + conceptsWords(concepts.length) : "") + (explainers.length > 0 ? " " + (explainers.length === 1 ? "1 explainer found." : explainers.length + " explainers found.") : "");
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void search();
  });

  return {
    sync(state, words) {
      if (state === null) {
        delete root.dataset.sync;
        syncDot.hidden = true;
        syncLine.hidden = true;
        syncWords = null;
      } else {
        root.dataset.sync = state;
        syncDot.hidden = false;
        syncWords = words ?? SYNC_WORDS[state];
        syncLine.replaceChildren(make("span", { class: "sync-dot", "aria-hidden": "true" }), syncWords);
        syncLine.hidden = false;
      }
      label();
    },
    top(nodes) {
      topSlot.replaceChildren(...nodes);
      topSlot.hidden = nodes.length === 0;
    },
    tools(nodes, heading = "Tools") {
      toolsHead.textContent = heading;
      toolsSlot.replaceChildren(...nodes);
      toolsBox.hidden = nodes.length === 0;
    },
    views(spec) {
      if (spec === null || spec.items.length < 2) {
        viewSeg.replaceChildren();
        viewBox.hidden = true;
        return;
      }
      const buttons = spec.items.map((v) => {
        const b = make("button", { type: "button", "aria-pressed": String(v.id === spec.current), "data-view": v.id }, [v.label]);
        b.addEventListener("click", () => {
          for (const x of buttons) x.setAttribute("aria-pressed", String(x === b));
          // The choice is made: the panel closes and the page shows it.
          close();
          spec.pick(v.id);
        });
        return b;
      });
      viewSeg.replaceChildren(...buttons);
      viewBox.hidden = false;
    },
    trail(steps) {
      if (!canvas) drawTrail(steps);
    },
    open,
    close: () => close(),
    get isOpen() {
      return !panel.hidden;
    },
    get opens() {
      return opens;
    },
    button,
    panel,
  };
}
