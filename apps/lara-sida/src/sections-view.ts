/**
 * The notebook page as a column of sections (GET /api/sections, see sections-data.ts). The page's
 * writing surface sits in its first ink section, and the strokes drawn there join that section.
 * Under an ink section with a reading, "show as" picks my ink, typed, or in my hand. A text
 * section is typed text with highlights and $math$ drawn by kvot; an explainer shows its blocks in
 * a plain card for now. Sections are added above or below, moved, removed and changed in kind;
 * each change is sent at once, and the list is read again when the server answers otherwise. A
 * server without these endpoints keeps the page as one ink section, with a plain note. The search
 * box in the page list asks GET /api/search and links to each hit's page and section.
 */
import type { Stroke } from "linje";
import { el, announce, getJson, must, ok } from "./dom.ts";
import { handView } from "./hand-view.ts";
import { strokesSvg } from "./hand-svg.ts";
import { mathSvg } from "./math-view.ts";
import type { ReadingView } from "./reading-view.ts";
import {
  addBody, blockRuns, blocksFromReading, blocksOf, hitHref, moveOrder, oneInkSection, orderAt, parseSearch, parseSectionReply, parseSections, type Patch, patchBody,
  readingText, removePath, replacementFor, sameIds, searchPath, searchSummary, type Section, SECTION_KIND_NAMES, SECTION_KINDS, sectionPath, sectionReadings,
  type SectionKind, sectionsFailure, sectionsPath, SHOW_AS, SHOW_AS_NAMES, type ShowAs, sorted, sourceOf, type Span, STYLE_NAMES, surfaceStrokeIds, blankSection,
} from "./sections-data.ts";
import { serverMessage } from "./server-words.ts";

const TYPING_DELAY = 700;
const INK_DELAY = 800;

export interface SectionsView {
  /** The readings of the page changed: "show as" may now apply. */
  readingsChanged(): void;
  /** The page's visible ink changed: the surface's section takes the new strokes. */
  inkChanged(): void;
  /** A reading of the surface's ink was made: its section names it, so a search hit lands there. */
  readingAdded(id: string): void;
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return "s" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface Reply {
  readonly status: number | null;
  readonly body: unknown;
}

async function send(method: "POST" | "DELETE", path: string, body?: string): Promise<Reply> {
  try {
    const res = await fetch(path, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: null, body: null };
  }
}

export function initSections(options: { readonly page: string; readonly reading: ReadingView; readonly strokes: () => readonly Stroke[] }): SectionsView {
  const { page, reading } = options;
  const column = must<HTMLElement>("#sections");
  const note = must<HTMLElement>("#sections-note");
  const sheet = must<HTMLElement>(".sheet");
  const readingPanel = must<HTMLElement>("#reading");
  const showKey = "lara-show-ink:" + page;

  let sections: Section[] = oneInkSection();
  /** False until the server answers with sections; then the column and its controls show. */
  let kept = false;
  /** Sections shown here and not yet on the server (see writeUnsaved). */
  const unsaved = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Ink sections the person shows as ink alone: this device's choice, never sent. */
  const inkOnly = new Set<string>(readInkOnly());

  function readInkOnly(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(showKey) ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
    } catch {
      return [];
    }
  }
  function saveInkOnly(): void {
    try {
      localStorage.setItem(showKey, JSON.stringify([...inkOnly]));
    } catch {
      // The choice lasts until the page closes.
    }
  }

  const say = (text: string): void => {
    note.textContent = text;
    note.hidden = text === "";
  };

  // ---- the server ----

  /** After a refusal the list is read again, so the page shows what the server keeps. */
  async function settle(r: Reply): Promise<boolean> {
    if (r.status !== null && r.status >= 200 && r.status < 300) {
      say("");
      return true;
    }
    say(sectionsFailure(r.status, "save", serverMessage(r.body)));
    if (r.status !== null && r.status !== 404 && r.status !== 405) await load(false);
    return false;
  }

  const anyImplicit = (): boolean => sections.some((s) => s.implicit);

  /**
   * A page with no sections on the server is shown as one ink section that is written down only
   * when the person first changes the column; reading the server first, since ink drawn meanwhile
   * makes the server show its own implicit ink section, which is then taken instead.
   */
  async function writeUnsaved(): Promise<boolean> {
    if (unsaved.size === 0) return true;
    const a = await getJson(sectionsPath(page));
    const there = ok(a) ? parseSections(a.body) : undefined;
    if (there === undefined) {
      say(sectionsFailure(a.status, "save", serverMessage(a.body)));
      return false;
    }
    if (there.length > 0) {
      const known = new Set(there.map((s) => s.id));
      sections = sorted([...there, ...sections.filter((s) => !known.has(s.id) && !unsaved.has(s.id))]);
      unsaved.clear();
      renderKeepingFocus();
      return true;
    }
    for (const id of [...unsaved]) {
      const s = sections.find((x) => x.id === id);
      unsaved.delete(id);
      if (s === undefined) continue;
      const ink = s.kind === "ink" ? { ...s, strokeIds: surfaceStrokeIds(sections, s.id, options.strokes().map((x) => x.meta.id)) } : s;
      if (!(await settle(await send("POST", "/api/sections", addBody(page, ink))))) return false;
    }
    return true;
  }

  /** Every write waits for the one before it, so an add is on the server before a change or a remove of it. */
  let queue: Promise<unknown> = Promise.resolve();
  function serial(work: () => Promise<void>): Promise<void> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  }

  const patch = (id: string, p: Patch): Promise<void> => serial(() => patchNow(id, p));
  const add = (s: Section): Promise<void> => serial(() => addNow(s));
  const remove = (id: string): Promise<void> => serial(() => removeNow(id));

  async function patchNow(id: string, p: Patch): Promise<void> {
    if (unsaved.has(id)) {
      await writeUnsaved();
      return;
    }
    const wasImplicit = anyImplicit();
    const r = await send("POST", sectionPath(id), patchBody(page, p));
    // The first change of the page's implicit ink section writes it down as a real one.
    if ((await settle(r)) && wasImplicit) await load(false);
  }

  function patchSoon(id: string, make: () => Patch, delay: number): void {
    const key = id + ":" + ("content" in make() ? "content" : "other");
    const t = timers.get(key);
    if (t !== undefined) clearTimeout(t);
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      void patch(id, make());
    }, delay));
  }

  async function addNow(s: Section): Promise<void> {
    if (!(await writeUnsaved())) return;
    const r = await send("POST", "/api/sections", addBody(page, s));
    if (!(await settle(r))) return;
    const got = parseSectionReply(r.body);
    if (anyImplicit()) await load(false);
    else if (got) replaceLocal(s.id, got);
  }

  async function removeNow(id: string): Promise<void> {
    if (unsaved.delete(id)) return;
    await settle(await send("DELETE", removePath(page, id)));
  }

  function replaceLocal(id: string, next: Section): void {
    sections = sorted(sections.map((s) => (s.id === id ? next : s)));
  }

  // ---- changes, with the focus kept on the control that made them ----

  function change(next: Section[], focus: { readonly id: string; readonly act: string } | null, words: string): void {
    sections = sorted(next);
    render();
    if (focus) {
      const scope = column.querySelector<HTMLElement>('[data-section="' + CSS.escape(focus.id) + '"]');
      (scope?.querySelector<HTMLElement>('[data-act="' + focus.act + '"]:not([disabled])') ?? scope?.querySelector<HTMLElement>(".section-name"))?.focus();
    }
    announce(words);
  }

  const activeId = (): string | undefined => sections.find((s) => s.kind === "ink")?.id;
  const shownAs = (s: Section): ShowAs => (s.kind === "ink" && inkOnly.has(s.id) ? "ink" : s.show.as);

  // ---- one section ----

  function bar(s: Section, i: number): HTMLElement {
    const btn = (act: string, text: string, run: () => void, disabled = false): HTMLButtonElement => {
      const b = el("button", { text, attrs: { type: "button", "data-act": act } });
      b.disabled = disabled;
      b.addEventListener("click", run);
      return b;
    };
    const kind = el("select", { attrs: { "data-act": "kind", "aria-label": "Kind of section " + (i + 1) } });
    for (const k of SECTION_KINDS) kind.append(el("option", { text: SECTION_KIND_NAMES[k], attrs: { value: k } }));
    kind.value = s.kind;
    kind.addEventListener("change", () => {
      const k = kind.value as SectionKind;
      // A section keeps its kind on the server: a new one of the new kind takes its place.
      const fromReading = s.kind === "ink" ? blocksFromReading(sectionReadings(s, reading.records()).flatMap((r) => r.corrected?.blocks ?? r.reading.blocks)) : [];
      const fresh = replacementFor(sections, s.id, k, randomId(), fromReading);
      if (fresh === undefined) return;
      change([...sections.filter((x) => x.id !== s.id), fresh], { id: fresh.id, act: "kind" }, "Section " + (i + 1) + " is now " + SECTION_KIND_NAMES[k].toLowerCase() + ".");
      void add(fresh).then(() => remove(s.id));
    });
    const addAt = (where: "above" | "below"): void => {
      const fresh = blankSection(randomId(), "text", orderAt(sections, i, where));
      change([...sections, fresh], { id: fresh.id, act: "text" }, "A typed text section was added " + where + " section " + (i + 1) + ".");
      void add(fresh);
    };
    const move = (by: -1 | 1): void => {
      const order = moveOrder(sections, s.id, by);
      if (order === undefined) return;
      const to = i + by;
      const edge = by < 0 ? to === 0 : to === sections.length - 1;
      change(sections.map((x) => (x.id === s.id ? { ...x, order } : x)), { id: s.id, act: edge ? (by < 0 ? "down" : "up") : by < 0 ? "up" : "down" }, "Moved to place " + (to + 1) + ".");
      void patch(s.id, { order });
    };
    return el("div", { class: "section-bar", attrs: { role: "group", "aria-label": "Section " + (i + 1) + " controls" } }, [
      el("h2", { class: "section-name", text: "Section " + (i + 1) + ": " + SECTION_KIND_NAMES[s.kind], attrs: { id: "section-" + s.id + "-name", tabindex: "-1" } }),
      el("label", { class: "section-kind" }, ["Kind ", kind]),
      btn("above", "Add above", () => addAt("above")),
      btn("below", "Add below", () => addAt("below")),
      btn("up", "Move up", () => move(-1), i === 0),
      btn("down", "Move down", () => move(1), i === sections.length - 1),
      btn("remove", "Remove", () => {
        const neighbour = sections[i + 1] ?? sections[i - 1];
        change(sections.filter((x) => x.id !== s.id), neighbour ? { id: neighbour.id, act: "remove" } : null, "Section " + (i + 1) + " removed.");
        void remove(s.id);
      }, sections.length <= 1),
    ]);
  }

  function showAsGroup(s: Section, i: number, choices: readonly ShowAs[]): HTMLElement {
    const set = el("fieldset", { class: "show-as" }, [el("legend", { text: "Show section " + (i + 1) + " as" })]);
    for (const c of choices) {
      const input = el("input", { attrs: { type: "radio", name: "show-" + s.id, value: c, "data-act": "show-" + c } });
      input.checked = shownAs(s) === c;
      input.addEventListener("change", () => {
        if (!input.checked) return;
        if (c === "ink") {
          inkOnly.add(s.id);
          saveInkOnly();
          change(sections, { id: s.id, act: "show-ink" }, "Section " + (i + 1) + " shown as your ink.");
          return;
        }
        inkOnly.delete(s.id);
        saveInkOnly();
        const show = { ...s.show, as: c };
        change(sections.map((x) => (x.id === s.id ? { ...x, show } : x)), { id: s.id, act: "show-" + c }, "Section " + (i + 1) + " shown " + (c === "hand" ? "in your hand." : "typed."));
        void patch(s.id, { show });
      });
      set.append(el("label", {}, [input, " " + SHOW_AS_NAMES[c]]));
    }
    return set;
  }

  function handFor(s: Section, i: number, text: (spelling: "as-written" | "corrected") => string, spelling: boolean): HTMLElement {
    return handView({
      id: s.id,
      name: "Section " + (i + 1) + " in your hand",
      spelling,
      initial: s.show.hand,
      text,
      onChange: (hand) => {
        sections = sections.map((x) => (x.id === s.id ? { ...x, show: { as: "hand", hand } } : x));
        patchSoon(s.id, () => ({ show: { as: "hand", hand } }), TYPING_DELAY);
      },
    }).element;
  }

  function inkBody(s: Section, i: number): Element[] {
    const records = sectionReadings(s, reading.records());
    const show = shownAs(s);
    const body: Element[] = [];
    if (s.id === activeId()) {
      body.push(sheet);
      readingPanel.hidden = records.length > 0 && show !== "typed";
    } else {
      const held = new Set(s.strokeIds);
      const strokes = options.strokes().filter((x) => held.has(x.meta.id));
      body.push(
        el("p", { class: "note", text: "The writing surface holds the whole page's ink; it is in the first ink section." }),
        strokes.length === 0
          ? el("p", { class: "note", text: "No ink in this section." })
          : strokesSvg({ strokes, label: "Ink of section " + (i + 1) + ", " + strokes.length + (strokes.length === 1 ? " stroke" : " strokes"), className: "ink-picture" }),
      );
      if (records.length > 0 && show === "typed") body.push(el("div", { class: "typed" }, records.flatMap((r) => (r.corrected?.blocks ?? r.reading.blocks).map((b) => el("p", { text: b.text ?? b.latex ?? "" })))));
    }
    if (records.length > 0) {
      body.push(showAsGroup(s, i, SHOW_AS));
      if (show === "hand") body.push(handFor(s, i, (sp) => readingText(sectionReadings(s, reading.records()), sp), true));
    }
    return body;
  }

  function runsView(blocks: Section["blocks"]): HTMLElement {
    const out = el("div", { class: "text-view", attrs: { role: "group", "aria-label": "The text, with highlights" } });
    for (const r of blockRuns(blocks)) {
      // Math that cannot be drawn here is shown as its LaTeX, as typed.
      const node: Node = (r.math ? mathSvg({ latex: r.text, em: 20 }) : null) ?? document.createTextNode(r.text);
      out.append(r.highlight ? el("mark", {}, [node]) : node);
    }
    return out;
  }

  function textBody(s: Section, i: number): Element[] {
    const body: Element[] = [showAsGroup(s, i, ["typed", "hand"])];
    if (s.show.as === "hand") {
      body.push(handFor(s, i, () => sourceOf(sections.find((x) => x.id === s.id)?.blocks ?? []).text, false));
      return body;
    }
    const id = "text-" + s.id;
    const start = sourceOf(s.blocks);
    let spans: Span[] = start.spans;
    const area = el("textarea", { attrs: { id, rows: "4", "data-act": "text", maxlength: "20000" } });
    area.value = start.text;
    let shown = runsView(s.blocks);
    const update = (): void => {
      const blocks = blocksOf(area.value, spans);
      sections = sections.map((x) => (x.id === s.id ? { ...x, blocks } : x));
      const fresh = runsView(blocks);
      shown.replaceWith(fresh);
      shown = fresh;
      patchSoon(s.id, () => ({ content: sections.find((x) => x.id === s.id)! }), TYPING_DELAY);
    };
    // Typing changes the data and the preview only, so the caret stays where it is.
    area.addEventListener("input", update);
    const mark = el("button", { text: "Highlight selection", attrs: { type: "button", "data-act": "mark" } });
    mark.addEventListener("click", () => {
      if (area.selectionEnd <= area.selectionStart) return announce("Select some text first, then press Highlight selection.");
      spans = [...spans, { start: area.selectionStart, end: area.selectionEnd }];
      update();
      announce("Highlighted.");
    });
    const unmark = el("button", { text: "Remove highlight", attrs: { type: "button", "data-act": "unmark" } });
    unmark.addEventListener("click", () => {
      const a = area.selectionStart;
      const z = Math.max(area.selectionEnd, a + 1);
      spans = spans.filter((h) => h.end <= a || h.start >= z);
      update();
      announce("Highlight removed.");
    });
    body.push(el("label", { attrs: { for: id } }, ["Text of section " + (i + 1) + " (math between $ signs)"]), area, el("div", { class: "actions" }, [mark, unmark]), shown);
    return body;
  }

  function explainerBody(s: Section): Element[] {
    const blocks = s.blocks.map((b) => {
      const pic = b.kind === "math" ? mathSvg({ latex: b.latex ?? "", em: 20 }) : null;
      return pic ? el("div", { class: "block" }, [pic]) : el("p", { text: b.text ?? b.latex ?? "" });
    });
    return [
      el("div", { class: "explainer-card" }, [
        el("p", { class: "explainer-style", text: "Style: " + STYLE_NAMES[s.style ?? "learn"] }),
        ...(blocks.length > 0 ? blocks : [el("p", { class: "note", text: "This explainer has no blocks yet." })]),
        el("p", { class: "note", text: "The explainer styles are not built yet: this card shows the blocks plainly. The full styles come later." }),
      ]),
    ];
  }

  function render(): void {
    if (!kept) return;
    if (activeId() === undefined) {
      // No ink section is left: the surface stays above the column, so the ink is never out of reach.
      column.before(sheet);
      readingPanel.hidden = false;
    }
    column.replaceChildren(
      ...sections.map((s, i) => {
        const body = s.kind === "text" ? textBody(s, i) : s.kind === "explainer" ? explainerBody(s) : inkBody(s, i);
        return el("section", { class: "section section-" + s.kind, attrs: { id: "section-" + s.id, "data-section": s.id, "aria-labelledby": "section-" + s.id + "-name" } }, [bar(s, i), el("div", { class: "section-body" }, body)]);
      }),
    );
  }

  /** Draws the column again and puts the focus back on the control that had it, by section and act. */
  function renderKeepingFocus(): void {
    const focused = document.activeElement;
    const keep = focused instanceof HTMLElement && column.contains(focused) ? { id: focused.closest<HTMLElement>("[data-section]")?.dataset.section, act: focused.dataset.act } : null;
    const caret = focused instanceof HTMLTextAreaElement ? [focused.selectionStart, focused.selectionEnd] as const : null;
    render();
    if (!keep?.id || !keep.act) return;
    const again = column.querySelector<HTMLElement>('[data-section="' + CSS.escape(keep.id) + '"] [data-act="' + keep.act + '"]');
    again?.focus();
    if (caret && again instanceof HTMLTextAreaElement) again.setSelectionRange(caret[0], caret[1]);
  }

  function jumpToHash(): void {
    const m = /^#section-([A-Za-z0-9._-]{1,128})$/.exec(location.hash);
    if (!m) return;
    const heading = document.getElementById("section-" + decodeURIComponent(m[1]!) + "-name");
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  }

  async function load(first: boolean): Promise<void> {
    const a = await getJson(sectionsPath(page));
    const got = ok(a) ? parseSections(a.body) : undefined;
    if (got === undefined || got.length === 0) {
      // An older server, or a page with nothing on it yet: the page is one ink section, as it was.
      if (!ok(a) && first) say(sectionsFailure(a.status, "load"));
      if (ok(a) && got !== undefined) {
        const ink = blankSection(randomId(), "ink", "V");
        sections = [ink];
        unsaved.add(ink.id);
        kept = true;
        column.hidden = false;
        render();
      }
      return;
    }
    sections = sorted(got);
    kept = true;
    column.hidden = false;
    renderKeepingFocus();
    if (first) jumpToHash();
  }

  globalThis.addEventListener("hashchange", jumpToHash);
  initSearch();
  void load(true);

  return {
    readingsChanged() {
      if (kept) renderKeepingFocus();
    },
    readingAdded(id) {
      const s = sections.find((x) => x.id === activeId());
      if (!kept || s === undefined || s.implicit || unsaved.has(s.id) || s.readingId === id) return;
      sections = sections.map((x) => (x.id === s.id ? { ...x, readingId: id } : x));
      void patch(s.id, { content: sections.find((x) => x.id === s.id)! });
    },
    inkChanged() {
      if (!kept) return;
      const id = activeId();
      const s = sections.find((x) => x.id === id);
      // The implicit section already holds every visible stroke on the server; an unsaved one takes them when written.
      if (s === undefined || s.implicit || unsaved.has(s.id)) return;
      const next = surfaceStrokeIds(sections, s.id, options.strokes().map((x) => x.meta.id));
      if (sameIds(next, s.strokeIds)) return;
      sections = sections.map((x) => (x.id === s.id ? { ...x, strokeIds: next } : x));
      patchSoon(s.id, () => ({ content: sections.find((x) => x.id === s.id)! }), INK_DELAY);
    },
  };
}

/** The search box in the page list: GET /api/search, each hit a link to its page and section. */
function initSearch(): void {
  const form = must<HTMLFormElement>("#search-form");
  const input = must<HTMLInputElement>("#search-input");
  const status = must<HTMLElement>("#search-note");
  const list = must<HTMLUListElement>("#search-hits");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q === "") return;
    status.textContent = "Searching…";
    void getJson(searchPath(q)).then((a) => {
      if (!ok(a)) {
        list.replaceChildren();
        status.textContent = sectionsFailure(a.status, "search", serverMessage(a.body));
        return;
      }
      const hits = parseSearch(a.body);
      list.replaceChildren(
        ...hits.map((h) => el("li", {}, [el("a", { attrs: { href: hitHref(h) } }, [el("span", { class: "hit-title", text: "Page " + h.page }), el("span", { class: "hit-snippet", text: h.snippet })])])),
      );
      status.textContent = searchSummary(q, hits.length);
    });
  });
}
