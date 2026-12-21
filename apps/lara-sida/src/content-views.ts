/**
 * Rule 4: one content, many views. Each level of the course (today, a track, a concept) is read
 * once as compact JSON; a view is a function that draws that same data, and viewsFor (course-data)
 * says which views a level offers. They follow the explainer pages (.hylla/explain/site):
 * - Learn (option 1, the clear path): the gist first, one primary action, the rest opened on request.
 * - Map (option 2, the atlas): where this sits, started high: the course as its tracks, a track as
 *   its units, a unit as its ideas, a concept between what it needs and what it opens, and every
 *   book it is in. A gist card shows the chosen node first; "More" goes in. It always fits its width.
 * - Walk (option 3, the walk): one stop at a time along the track's path, with Back and Next.
 * - Surprise (option 5, the index card): one idea in the hand, a few ways out (another, a related
 *   one, a problem), and the whole track as a shelf to slide along.
 * Option 4, the machine, plays a run through stores and readers; a course has no run, so it is left out.
 * Course text is model output: it goes in as text, never as HTML; LaTeX in it is drawn by kvot.
 */
import type { ConceptBody, CourseBlock, CourseView, CreditView, GameForm, MasteryView, TrackView } from "lara-delat";
import {
  API_COURSE_ANSWER, asAnswer, bookPlace, courseHref, DEPTHS, type Depth, fitMap, GAME_WORDS, hashWithView, knowWords, linePath, type MapNode, modelOf, masteryWords, nextAction, nextRoute,
  otherStop, percent, practiseTarget, recallNumbers, relatedOf, type Route, routeHash, type Screen, sendFailure, sentence, splitMath, stateClass, type Stop, stopsOf,
  summaryAfterGist, todayLede, splitFigures, FIGURE_NOTE, FIGURE_SEE, MORE_FROM_BOOKS, NEEDS_FIGURE, problemGroups, PROBLEM_PAGE, trackWords, tutorHref, VIEW_LABELS, type ViewId, waitingWords, walkStart, aboutWords, asTopicProblems, asUnitRows, topicCountWords, topicPath, unitPath,
} from "./course-data.ts";
import { el, getJson, postJson, reducedMotion } from "./dom.ts";
import { API_EXPLAINERS, asExplainerList, asKeptExplainer, conceptExplainersHref, explainersCount, foldKept, makeHref } from "./explainer-data.ts";
import { tutorPlaceHref } from "./tutor-data.ts";
import { mathSvg } from "./math-view.ts";
import { emSized, inlineMathNodes } from "./math-inline.ts";
import { creditBox } from "./credit-view.ts";
import { figureView } from "./figure-view.ts";
import { distinctCredits } from "./credit-data.ts";

/** The credit of a concept's books: its gist and summary are Lära's words from them. Said once a screen. */
const conceptCredit = (c: ConceptBody): HTMLElement[] => {
  const box = creditBox(distinctCredits(c.books.map((b) => b.credit)), "summary");
  return box === null ? [] : [box];
};
/** The credit of a track's books, for the gists its walk and surprise show. */
const trackCredit = (t: TrackBody): HTMLElement[] => {
  const box = creditBox(distinctCredits(t.credits ?? []), "summary");
  return box === null ? [] : [box];
};

type TrackBody = NonNullable<TrackView["track"]>;
export type { Screen };

export interface ViewContext {
  readonly now: number;
  /** Says a short change to a screen reader. */
  readonly say: (text: string) => void;
  /** Called after a write changed what the server knows, so cached answers are read again. */
  readonly changed: () => void;
  /** Whether the tutor can be asked; when not, nothing offers to ask it. */
  readonly tutorOn: boolean;
  /** Draws the same level in another view: a node's own "More" opens it to read. */
  readonly useView: (id: ViewId) => void;
  /** 0 to 1, for Surprise's picks; a test passes its own. */
  readonly random: () => number;
}

export interface ContentView {
  readonly id: ViewId;
  readonly label: string;
  readonly draw: (screen: Screen, ctx: ViewContext) => readonly Node[];
}

const link = (r: Route): string => routeHash(r);
/** A link out of a view that goes on in the same view: a level of the course opens in it (and keeps it for its kind); a problem opens as itself. */
const linkIn = (view: ViewId, r: Route): string => (r.kind === "concept" || r.kind === "track" ? hashWithView(r, view) : routeHash(r));
const SVG = "http://www.w3.org/2000/svg";

function chevron(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "i sm");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", "M9 5l7 7-7 7");
  svg.append(p);
  return svg;
}

const dot = (cls: string): HTMLElement => el("span", { class: "state" + (cls ? " " + cls : ""), attrs: { "aria-hidden": "true" } });

function rowLink(href: string, title: string, note: string, opts: { state?: string; end?: Node } = {}): HTMLLIElement {
  const parts: Node[] = [];
  if (opts.state !== undefined) parts.push(dot(opts.state));
  // A formula in a row's title sits in its line of words, sized to them (a book's problem is often named by its formula).
  const t = el("span", { class: "t" }, [el("b", {}, inlineMathNodes(title))]);
  if (note !== "") t.append(el("span", { text: note }));
  parts.push(t, opts.end ?? chevron());
  return el("li", {}, [el("a", { class: "row", attrs: { href } }, parts)]);
}

function meter(fraction: number, words: string): HTMLElement {
  const fill = el("span", { class: "fill" });
  fill.style.setProperty("--v", percent(fraction) + "%");
  return el("span", { class: "meter" }, [el("span", { class: "track", attrs: { "aria-hidden": "true" } }, [fill]), el("span", { class: "num", text: words })]);
}

function more(summary: string, note: string, body: readonly Node[]): HTMLDetailsElement {
  const s = el("summary", { text: summary });
  if (note !== "") s.append(" ", el("span", { class: "muted small", text: note }));
  return el("details", { class: "more" }, [s, el("div", { class: "body" }, body)]);
}

let ids = 0;
const uid = (p: string): string => p + "-" + ++ids;

function section(title: string, body: readonly Node[], extra?: Node): HTMLElement {
  const id = uid("sect");
  const h = el("h2", { class: "sect-h", text: title, attrs: { id } });
  if (extra) h.append(extra);
  return el("section", { class: "sect", attrs: { "aria-labelledby": id } }, [h, ...body]);
}


/** The one name for where an idea is read in the books, on every level: "In your books". */
const IN_BOOKS = "In your books";

/** Books and their places as a calm list (no row lines: they are not links), each book named once. */
function booksList(books: readonly { readonly title: string; readonly places: readonly string[] }[]): HTMLElement {
  return el("ul", { class: "books" }, books.map((b) => el("li", {}, [el("b", { text: b.title }), ...b.places.filter((p) => p !== "").map((p) => el("span", { text: p }))])));
}

/**
 * A list of problems however long: grouped under their set's name when it repeats, so a row says only "Problem 3",
 * the first PROBLEM_PAGE shown with "Show more", and a filter once there are more than a page. 1,000 rows are not
 * drawn at once.
 */
export function problemList(ps: readonly { readonly id: string; readonly title: string; readonly done: boolean; readonly figure?: boolean }[]): HTMLElement {
  const wrap = el("div", { class: "paged" });
  const box = el("div");
  let limit = PROBLEM_PAGE;
  let query = "";
  const moreButton = el("button", { class: "btn more-rows", attrs: { type: "button" } });
  const draw = (): void => {
    const { groups, matched } = problemGroups(ps, query, limit);
    box.replaceChildren(...groups.flatMap((g) => [
      ...(g.label === null ? [] : [el("p", { class: "more-h group-label", text: g.label })]),
      // A problem that leans on a figure the course does not hold says so on its row, quietly; it is listed last.
      el("ul", { class: "rows" }, g.rows.map((r) => rowLink(link({ kind: "problem", id: r.item.id }), r.title, r.item.figure === true ? NEEDS_FIGURE : "", r.item.done ? { end: el("span", { class: "mark ok", text: "done" }) } : {}))),
    ]));
    if (matched === 0) box.replaceChildren(el("p", { class: "muted", text: "No problem matches." }));
    const left = matched - Math.min(limit, matched);
    moreButton.textContent = "Show " + Math.min(PROBLEM_PAGE, left) + " more (" + left + " left)";
    moreButton.hidden = left <= 0;
  };
  moreButton.addEventListener("click", () => {
    const first = limit;
    limit += PROBLEM_PAGE;
    draw();
    // The next row to read gets the focus, so a keyboard goes on where it was.
    box.querySelectorAll<HTMLElement>("a.row")[first]?.focus({ preventScroll: false });
  });
  if (ps.length > PROBLEM_PAGE) {
    const id = uid("find");
    const input = el("input", { attrs: { id, type: "search", autocomplete: "off", placeholder: "A year, a number or a word" } });
    input.addEventListener("input", () => {
      query = input.value;
      limit = PROBLEM_PAGE;
      draw();
    });
    wrap.append(el("label", { class: "more-h", text: "Find a problem", attrs: { for: id } }), el("div", { class: "field filter" }, [input]));
  }
  draw();
  wrap.append(box, moreButton);
  return wrap;
}

// ---- blocks --------------------------------------------------------------------------------------

/**
 * Course text as nodes: its words as text, its LaTeX ($…$, \(…\)) drawn by kvot, never as raw backslashes. A display
 * formula (\[…\], $$…$$, an align) is a block of its own that scrolls sideways when wider than the page.
 */
export function textNodes(text: string): Node[] {
  return splitMath(text).map((part) => {
    if (!part.math) return document.createTextNode(part.text);
    // Sized to the words around it: a formula in a heading is as large as the heading (math-inline.ts emSized).
    if (part.display === true) {
      const svg = mathSvg({ latex: part.text, em: 20 });
      return el("span", { class: "bmath" }, [svg === null ? el("code", { text: part.text }) : emSized(svg, 17)]);
    }
    const svg = mathSvg({ latex: part.text, em: 17 });
    return svg ? el("span", { class: "imath" }, [emSized(svg, 17)]) : document.createTextNode(part.text);
  });
}

/** A figure the course does not hold: a quiet note, with the book's address when it is known. */
export function figureNote(book: CreditView | null): HTMLElement {
  const see = book?.url != null && /^https?:\/\//iu.test(book.url)
    ? el("a", { text: FIGURE_SEE, attrs: { href: book.url, target: "_blank", rel: "noopener noreferrer", "aria-label": "See the figure in " + book.title + " (opens in a new tab)" } })
    : document.createTextNode(FIGURE_SEE);
  return el("span", { class: "figure-note" }, [FIGURE_NOTE + " ", see]);
}

/** A text block's words, a figure placeholder in it said as a quiet note. */
function textWithFigures(text: string, book: CreditView | null): Node[] {
  const parts = splitFigures(text);
  return parts.flatMap((p, i) => ("figure" in p ? [...(i > 0 ? [document.createTextNode(" ")] : []), figureNote(book)] : textNodes(p.text)));
}

/** karta's blocks as DOM, every piece of text as text. book: the book they come from, for a figure's note. */
export function blocksView(blocks: readonly CourseBlock[], book: CreditView | null = null): HTMLElement[] {
  return blocks.map((b) => {
    switch (b.kind) {
      case "text":
        return el("p", {}, textWithFigures(b.text, book));
      case "list":
        return el("ul", { class: "blist" }, b.items.map((t) => el("li", {}, textNodes(t))));
      case "steps":
        return el("ol", { class: "blist" }, b.steps.map((t) => el("li", {}, textNodes(t))));
      case "table": {
        // Headers and cells hold formulas as the words do. A table wider than the page scrolls sideways in its own
        // region, which the keyboard can reach and a screen reader names.
        const head = b.header.length > 0 ? [el("thead", {}, [el("tr", {}, b.header.map((h) => el("th", { attrs: { scope: "col" } }, textNodes(h))))])] : [];
        const body = el("tbody", {}, b.rows.map((r) => el("tr", {}, r.map((c) => el("td", {}, textNodes(c))))));
        return el("div", { class: "scrollx table-wrap", attrs: { role: "region", "aria-label": "Table", tabindex: "0" } }, [el("table", { class: "table content-table" }, [...head, body])]);
      }
      case "math": {
        const svg = mathSvg({ latex: b.latex, em: 20 });
        return el("div", { class: "bmath" }, [svg ?? el("code", { text: b.latex })]);
      }
      case "quote": {
        const q = el("blockquote", { class: "bquote" }, [el("p", {}, textNodes(b.text))]);
        return b.by ? el("figure", { class: "bfig" }, [q, el("figcaption", { class: "small muted", text: b.by })]) : q;
      }
      case "scene":
        return el("p", { class: "muted", text: "A moving picture" + (b.caption ? ": " + b.caption : "") + "." });
      case "figure":
        return figureView(b, () => figureNote(book), textNodes);
      default:
        return el("p", { text: "" });
    }
  });
}

// ---- Read ----------------------------------------------------------------------------------------

/** A level's head: its heading (the trail above says where it is, so nothing over the heading says it again) and a lede. */
function headOf(title: string, lede: string | null): HTMLElement {
  const parts: Node[] = [];
  const h1 = el("h1", {}, textNodes(title));
  h1.setAttribute("tabindex", "-1");
  parts.push(h1);
  if (lede !== null) parts.push(el("p", { class: "lede", text: lede }));
  return el("div", { class: "head" }, parts);
}

function readToday(course: CourseView, ctx: ViewContext): Node[] {
  if (!course.ready) return [headOf("Course", sentence(course.reason ?? "The course is still being built from your books")), buildingNext()];
  const next = course.today.next;
  const lede = course.tracks.length === 0 && course.reason ? sentence(course.reason) : todayLede(course);
  const out: Node[] = [headOf("Today", lede)];
  const left: Node[] = [];
  if (next !== null) {
    const id = uid("next");
    left.push(
      el("section", { class: "index sect next-card", attrs: { "aria-labelledby": id } }, [
        el("p", { class: "eyebrow", text: next.why }),
        el("h2", { text: next.title, attrs: { id } }),
        el("a", { class: "btn primary lg", text: nextAction(next), attrs: { href: link(nextRoute(next)) } }),
      ]),
    );
  }
  const reviews = course.today.reviews.filter((r) => !(next?.kind === "review" && next.id === r.id));
  if (reviews.length > 0) {
    left.push(section("Reviews", [el("ul", { class: "rows" }, reviews.map((r) => rowLink(link({ kind: "concept", id: r.id }), r.title, "", { state: "due" })))], el("span", { class: "count", text: String(reviews.length) })));
  }
  const aside: Node[] = [];
  if (course.tracks.length > 0) {
    aside.push(
      section("Your tracks", [
        el("ul", { class: "rows" }, course.tracks.map((t) => {
          const li = rowLink(link({ kind: "track", id: t.id }), t.name, "");
          // Progress only once there is some: "0 of 12 learned" on every row would say nothing.
          if (t.progress > 0) li.querySelector(".t")!.append(meter(t.progress, trackWords(t)));
          return li;
        })),
      ]),
    );
  }
  // One row a kind of game, not one a game: each game page leads on to the next of its kind.
  const kinds = gameKinds(course);
  if (kinds.length > 0) {
    aside.push(more("Games", kinds.length === 1 ? "1 kind" : kinds.length + " kinds", [
      el("ul", { class: "rows" }, kinds.map((k) => rowLink(link({ kind: "game", id: k.first }), GAME_WORDS[k.form], k.count === 1 ? "1 to play" : k.count + " to play"))),
    ]));
  }
  // One quiet line for what is not here yet: the tracks waiting, else the books still being read.
  const building = course.books.filter((b) => !b.built).length;
  const later = waitingWords(course.waiting ?? 0) ?? (building > 0 ? (building === 1 ? "One book is" : building + " books are") + " still being read into the course." : null);
  if (later !== null) aside.push(el("p", { class: "small muted later", text: later }));
  out.push(aside.length > 0 && left.length > 0 ? el("div", { class: "split" }, [el("div", {}, left), el("aside", { attrs: { "aria-label": "Tracks and games" } }, aside)]) : el("div", {}, [...left, ...aside]));
  return out;
}

/** The kinds of game the course has, as the server lists them (one entry a kind), those this page can name. */
export function gameKinds(course: CourseView): { form: GameForm; first: string; count: number }[] {
  return course.games.filter((k) => GAME_WORDS[k.form] !== undefined);
}

/** The one way on from a course still being built: back to the notes, where the work goes on meanwhile. */
export function buildingNext(): HTMLElement {
  return el("p", { class: "btns next-step" }, [el("a", { class: "btn", text: "Back to your notes", attrs: { href: "/" } })]);
}

/** A track's head and its one primary action, the same in each of its views: how far, then "Continue: …". */
function trackTop(t: TrackBody): { out: Node[]; nextConcept: string | undefined } {
  // Counted and aimed by the server over every unit, so a track sent with its units closed says the same.
  const { concepts, mastered: learned, problems, done } = t.totals;
  const out: Node[] = [];
  const head = headOf(t.name, null);
  const doneWords = concepts > 0 ? learned + " of " + concepts + " learned" : done + " of " + problems + " done";
  head.append(t.progress > 0 || learned > 0 ? meter(t.progress, doneWords) : el("p", { class: "small muted", text: concepts > 0 ? (concepts === 1 ? "1 idea" : concepts + " ideas") : doneWords }));
  out.push(head);
  const target = t.next;
  if (target) out.push(el("div", { class: "btns sect" }, [el("a", { class: "btn primary lg", text: "Continue: " + target.title, attrs: { href: link({ kind: target.kind, id: target.id }) } })]));
  return { out, nextConcept: target?.kind === "concept" ? target.id : undefined };
}

function readTrack(t: TrackBody, chosen: number | null, ctx: ViewContext): Node[] {
  const { out, nextConcept } = trackTop(t);
  // Start high: every unit is one closed row, however long the track; only the unit asked for (track/<id>/<n>) opens.
  // A unit's rows are drawn the first time it opens, so a track of hundreds of concepts is a short page.
  const list = el("div", { class: "units sect" });
  const groups = new Map<string, HTMLDetailsElement>();
  type Unit = TrackBody["units"][number];
  type Rows = Pick<Unit, "ties" | "copyNote"> & { problems: NonNullable<Unit["problems"]>; readings: NonNullable<Unit["readings"]> };
  const bodyOf = (u: Unit, own: Rows): Node[] => {
    const body: Node[] = [];
    // A contest year not whole in his copy says so once, at the top of its unit.
    if (own.copyNote !== undefined) body.push(el("p", { class: "small muted copy-note", text: own.copyNote }));
    if (u.concepts.length > 0) {
      body.push(el("ol", { class: "rows" }, u.concepts.map((c) => {
        const now = c.id === nextConcept;
        const li = rowLink(link({ kind: "concept", id: c.id }), c.title, masteryWords(c.mastery, ctx.now), { state: now && stateClass(c.mastery, ctx.now) === "" ? "now" : stateClass(c.mastery, ctx.now) });
        if (now) li.querySelector("a")!.setAttribute("aria-current", "step");
        return li;
      })));
    }
    // A fun unit teaches no idea; the ideas its problems use are named once, as links into the graph.
    if (own.ties !== undefined && own.ties.length > 0) {
      body.push(el("p", { class: "small muted more-h", text: "Ideas these problems use" }), el("ul", { class: "chips" }, own.ties.map((n) => el("li", {}, [el("a", { class: "chip", text: n.title, attrs: { href: link({ kind: "concept", id: n.id }) } })]))));
    }
    if (own.problems.length > 0) {
      // A row says only what its unit and group do not: "Problem 2" inside "IMO 1976".
      const rowTitle = (title: string): string => {
        for (const p of [u.title, u.group]) if (p !== undefined && title.startsWith(p + " · ")) return title.slice(p.length + 3);
        return title;
      };
      const rows = el("ul", { class: "rows" }, own.problems.map((p) => rowLink(link({ kind: "problem", id: p.id }), rowTitle(p.title), "", p.done ? { end: el("span", { class: "mark ok", text: "done" }) } : {})));
      body.push(u.concepts.length > 0 ? more("Problems", own.problems.filter((p) => p.done).length + " of " + own.problems.length + " done", [rows]) : rows);
    }
    // One quiet way to ask the tutor about the unit as a whole, the unit shown to it as the place.
    if (ctx.tutorOn) body.push(el("p", { class: "small" }, [el("a", { text: "Ask the tutor about this unit", attrs: { href: tutorPlaceHref({ unit: u.id }) } })]));
    if (own.readings.length > 0) {
      // One row a book, its places together: the book's name is said once.
      const books = new Map<string, string[]>();
      for (const r of own.readings) books.set(r.title, [...(books.get(r.title) ?? []), bookPlace(r.section)].filter((x) => x !== ""));
      body.push(el("p", { class: "more-h", text: IN_BOOKS }), booksList([...books].map(([title, places]) => ({ title, places }))));
    }
    return body;
  };
  t.units.forEach((u, i) => {
    // The track's progress is said once, at the top; a unit says only that it is done or begun.
    const known = u.concepts.length > 0 ? u.concepts.filter((c) => c.mastery.state === "mastered").length : u.done;
    const size = u.concepts.length > 0 ? u.concepts.length : u.count;
    const note = known === 0 ? "" : known === size ? "done" : known + " of " + size;
    // A unit of a contest or a book sits in its group, named by its title alone ("IMO 1976").
    const d = more((u.group !== undefined ? "" : (i + 1) + ". ") + u.title, note, []);
    d.dataset.unit = String(i);
    let drawn = false;
    const box = d.querySelector<HTMLElement>(".body")!;
    // A closed unit's rows are read the first time it opens (the track came with counts only).
    const draw = async (): Promise<void> => {
      if (drawn) return;
      drawn = true;
      if (u.problems !== undefined && u.readings !== undefined) return void box.append(...bodyOf(u, { problems: u.problems, readings: u.readings, ...(u.ties !== undefined ? { ties: u.ties } : {}), ...(u.copyNote !== undefined ? { copyNote: u.copyNote } : {}) }));
      const status = el("p", { class: "small muted", text: "Loading this unit…", attrs: { role: "status" } });
      box.replaceChildren(status);
      const a = await getJson(unitPath(t.id, u.id));
      const got = a.status === 200 ? asUnitRows(a.body)?.unit : null;
      if (!got) {
        // Not kept as drawn: opening it again asks again.
        status.textContent = "This unit could not be shown just now. Close and open it to try again.";
        drawn = false;
        return;
      }
      box.replaceChildren(...bodyOf(u, got));
    };
    d.addEventListener("toggle", () => {
      if (d.open) void draw();
    });
    if (i === chosen) {
      void draw();
      d.open = true;
    }
    if (u.group === undefined) list.append(d);
    else {
      // Start high: a contest or a book is one closed row with its count; its units open on request.
      let g = groups.get(u.group);
      if (g === undefined) {
        const n = t.units.filter((x) => x.group === u.group).length;
        g = more(u.group, n === 1 ? "1 unit" : n + " units", []);
        g.classList.add("unit-group");
        groups.set(u.group, g);
        list.append(g);
      }
      g.querySelector(".body")!.append(d);
      if (i === chosen) g.open = true;
    }
  });
  out.push(list);
  if (chosen !== null) {
    requestAnimationFrame(() => list.querySelector<HTMLElement>('[data-unit="' + chosen + '"] > summary')?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
  }
  return out;
}

const GRADES = [
  { id: "again", label: "Again" },
  { id: "hard", label: "Hard" },
  { id: "good", label: "Good" },
  { id: "easy", label: "Easy" },
] as const;

function readConcept(c: ConceptBody, trackName: string | null, ctx: ViewContext): Node[] {
  const head = headOf(c.title, null);
  // Rule 2: the gist first; Short and Deep add to it on request, below the switch, so it never moves.
  const summary = summaryAfterGist(c.gist, c.summary);
  const depths: Depth[] = ["line", ...(summary !== "" ? (["short"] as const) : []), ...(c.deep.length > 0 ? (["deep"] as const) : [])];
  const gist = el("p", { class: "lede" }, textNodes(c.gist));
  const shortP = el("p", { class: "short" }, textNodes(summary));
  const deep = el("div", { class: "deep card" }, blocksView(c.deep));
  const set = (d: Depth): void => {
    shortP.hidden = d === "line" || summary === "";
    deep.hidden = d !== "deep";
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.depth === d));
  };
  const buttons = depths.length < 2 ? [] : DEPTHS.filter((d) => depths.includes(d.id)).map((d) => {
    const b = el("button", { attrs: { type: "button", "data-depth": d.id, "aria-pressed": "false" } }, [el("span", { class: "pip" }), d.label]);
    b.addEventListener("click", () => set(d.id));
    return b;
  });
  head.append(gist);
  if (buttons.length > 0) head.append(el("div", { class: "seg depth-seg", attrs: { role: "group", "aria-label": "How much to show" } }, buttons));
  head.append(el("div", { class: "depth" }, [shortP, deep]));
  head.append(...conceptCredit(c));
  set("line");
  const out: Node[] = [head];

  // Practise starts with a book's own problem; a puzzle or an olympiad problem only when the books have none left.
  const target = practiseTarget({ ...c, problems: [...c.problems.filter((p) => p.set === undefined), ...c.problems.filter((p) => p.set !== undefined)] });
  const acts: Node[] = [];
  if (target) acts.push(el("a", { class: "btn primary lg", text: "Practise", attrs: { href: link({ kind: "problem", id: target.id }) } }));
  if (ctx.tutorOn) acts.push(el("a", { class: "btn lg", text: "Ask the tutor", attrs: { href: tutorHref({ concept: c.id }) } }));
  // The tutor can also make an explainer of the idea; a quiet entry, since Practise is the one primary action.
  if (ctx.tutorOn) acts.push(el("a", { class: "btn link lg", text: "Explain this to me", attrs: { href: makeHref({ concept: c.id }), "data-explain": "make" } }));
  if (acts.length > 0) out.push(el("div", { class: "btns sect" }, acts));
  // "Explainers: 2" shows only once some are kept: a link that would open an empty list is not drawn.
  const kept = el("p", { class: "small xr-count", attrs: { hidden: "" } });
  out.push(kept);
  void getJson(API_EXPLAINERS + "?concept=" + encodeURIComponent(c.id)).then(async (a) => {
    // Counted as listed: copies of the same content (one made twice, alike) are one explainer to read.
    const rows = a.status === 200 ? (asExplainerList(a.body)?.explainers ?? []) : [];
    const n = (await foldKept(rows, () => "", async (id) => asKeptExplainer((await getJson(API_EXPLAINERS + "/" + encodeURIComponent(id))).body))).length;
    const words = explainersCount(n);
    if (words === null) return;
    kept.replaceChildren(el("a", { text: words, attrs: { href: conceptExplainersHref(c.id) } }));
    kept.hidden = false;
  });

  if (c.books.length > 0) out.push(section(IN_BOOKS, [booksList(c.books.map((b) => ({ title: b.title, places: [bookPlace(b.section)] })))]));

  // How well it is known, in words; the numbers wait in the closed row below.
  const know = meter(c.mastery.strength, knowWords(c.mastery, ctx.now));
  const numbers = el("p", { class: "small muted", text: recallNumbers(c.mastery) });
  const status = el("p", { class: "small muted", attrs: { role: "status" } });
  const gradeButtons = GRADES.map((g) => {
    const b = el("button", { class: "btn", text: g.label, attrs: { type: "button" } });
    b.addEventListener("click", async () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      for (const x of gradeButtons) x.setAttribute("aria-disabled", "true");
      status.textContent = "Saving…";
      const answer = await postJson(API_COURSE_ANSWER, JSON.stringify({ concept: c.id, grade: g.id }));
      for (const x of gradeButtons) x.setAttribute("aria-disabled", "false");
      const reply = asAnswer(answer.body);
      const m: MasteryView | undefined = reply?.mastery[c.id];
      if (answer.status !== 200 || !reply || !m) {
        status.textContent = sendFailure(answer.status);
        return;
      }
      ctx.changed();
      know.replaceWith(meterInto(know, m));
      recall.querySelector("summary .muted")!.textContent = recallNote(m);
      numbers.textContent = recallNumbers(m);
      status.textContent = "Saved. " + knowWords(m, ctx.now) + ".";
      ctx.say(status.textContent);
    });
    return b;
  });
  const meterInto = (old: HTMLElement, m: MasteryView): HTMLElement => {
    const fresh = meter(m.strength, knowWords(m, ctx.now));
    old.replaceChildren(...fresh.childNodes);
    return old;
  };
  // Spaced repetition is for after the work: one closed row, its state in words on the row.
  const recallNote = (m: MasteryView): string => masteryWords(m, ctx.now) || "not reviewed yet";
  const recall = more("Your recall", recallNote(c.mastery), [know, el("p", { class: "small muted more-h", text: "After you have worked with it, how well did you recall it?" }), el("div", { class: "btns", attrs: { role: "group", "aria-label": "How well did you recall it" } }, gradeButtons), status, numbers]);
  out.push(recall);

  if (c.needs.length + c.opens.length > 0) {
    const chips = (list: readonly { id: string; title: string }[]): HTMLElement =>
      el("ul", { class: "chips" }, list.map((n) => el("li", {}, [el("a", { class: "chip", text: n.title, attrs: { href: link({ kind: "concept", id: n.id }) } })])));
    const body: Node[] = [];
    if (c.needs.length > 0) body.push(el("p", { class: "small muted more-h", text: "Needs first" }), chips(c.needs));
    if (c.opens.length > 0) body.push(el("p", { class: "small muted more-h", text: "Opens next" }), chips(c.opens));
    // Only the side it has is named: a topic that opens nothing says what it needs, not "0 after".
    const label = c.opens.length === 0 ? "What it needs" : c.needs.length === 0 ? "What it opens" : "Needs and opens";
    const note = [c.needs.length > 0 ? c.needs.length + " before" : "", c.opens.length > 0 ? c.opens.length + " after" : ""].filter((x) => x !== "").join(", ");
    out.push(more(label, note, body));
  }
  // Problems that use it: the books' own first, then the books' items the course did not list (on request only), then
  // puzzles and olympiad problems, each a short closed group, its count first.
  const own = c.problems.filter((p) => p.set === undefined);
  const kinds: [string, ConceptBody["problems"]][] = [
    ["Problems from your books", own.filter((p) => p.extra !== true)], [MORE_FROM_BOOKS, own.filter((p) => p.extra === true)],
    ["Puzzles", c.problems.filter((p) => p.set === "puzzle")], ["Olympiad problems", c.problems.filter((p) => p.set === "olympiad")],
  ];
  for (const [label, ps] of kinds) {
    if (ps.length === 0) continue;
    const done = ps.filter((p) => p.done).length;
    out.push(more(label, done + " of " + ps.length + " done", [problemList(ps)]));
  }
  return out;
}

const readView: ContentView = {
  id: "learn",
  label: VIEW_LABELS.learn,
  draw(s, ctx) {
    if (s.kind === "today") return readToday(s.course, ctx);
    if (s.kind === "track") return readTrack(s.track, s.unit, ctx);
    return readConcept(s.concept, s.trackName, ctx);
  },
};

// ---- By topic ------------------------------------------------------------------------------------

type ProblemRow = NonNullable<TrackBody["units"][number]["problems"]>[number];

/**
 * A fun track's problems by the ideas they use: one closed row a topic (its name and count), most
 * problems first, then the problems tied to no topic, closed, at the end. A group's rows are drawn
 * when it first opens, read then from the server when the track came with counts only. The topic's
 * own page is one quiet link inside the opened group.
 */
function drawTopics(s: Screen, ctx: ViewContext): Node[] {
  if (s.kind !== "track" || s.track.topics === undefined) return [];
  const t = s.track;
  const topics = t.topics!;
  const { out } = trackTop(t);
  const list = el("div", { class: "units topics sect" });
  const rows = (ps: readonly ProblemRow[]): HTMLElement => problemList(ps);
  const group = (summary: string, count: number, done: number, sent: readonly ProblemRow[] | undefined, concept: string | null, lead: Node[]): HTMLDetailsElement => {
    const d = more(summary, topicCountWords(count, done), []);
    const body = d.querySelector<HTMLElement>(".body")!;
    let drawn = false;
    const draw = async (): Promise<void> => {
      if (drawn) return;
      drawn = true;
      body.replaceChildren(...lead);
      if (sent !== undefined) return void body.append(rows(sent));
      const status = el("p", { class: "small muted", text: "Loading the problems…", attrs: { role: "status" } });
      body.append(status);
      const a = await getJson(topicPath(t.id, concept));
      const got = a.status === 200 ? asTopicProblems(a.body)?.problems : null;
      if (!got) {
        // Not kept as drawn: opening it again asks again.
        status.textContent = "These problems could not be shown just now. Close and open the row to try again.";
        drawn = false;
        return;
      }
      status.replaceWith(rows(got));
    };
    d.addEventListener("toggle", () => {
      if (d.open) void draw();
    });
    return d;
  };
  for (const g of topics) {
    const about = el("p", { class: "small topic-about" }, [el("a", { text: aboutWords(g.concept.title), attrs: { href: link({ kind: "concept", id: g.concept.id }) } })]);
    list.append(group(g.concept.title, g.count, g.done, g.problems, g.concept.id, [about]));
  }
  const rest = t.topicless;
  if (rest !== undefined && rest.count > 0) {
    const d = group("Not yet tied to a topic", rest.count, rest.done, rest.problems, null, []);
    d.classList.add("topicless");
    list.append(d);
  }
  out.push(list);
  return out;
}

const topicsView: ContentView = { id: "topics", label: VIEW_LABELS.topics, draw: drawTopics };

// ---- Map -----------------------------------------------------------------------------------------

const STATE_WORDS: Readonly<Record<MapNode["state"], string>> = { learned: "Learned", due: "Due for review", now: "Next", "": "" };

export { modelOf };

function mapHead(s: Screen): HTMLElement {
  if (s.kind === "today") {
    const only = s.only !== null && s.course.tracks.length === 1;
    return headOf(only ? s.only!.name : "Your course", only ? "Its units, in order. Tap one, then go in." : "Your tracks. Tap one, then go in.");
  }
  if (s.kind === "track") return headOf(s.track.name, s.unit === null ? "Its units, in order. Tap one, then go in." : null);
  return headOf(s.concept.title, null);
}

function drawMap(s: Screen, ctx: ViewContext): Node[] {
  if (s.kind === "today" && !s.course.ready) return [headOf("Course", sentence(s.course.reason ?? "The course is still being built from your books")), buildingNext()];
  const model = modelOf(s, ctx.now);
  const head = mapHead(s);
  if (model.nodes.length === 0) return [head, el("p", { class: "muted", text: "There is nothing to map here yet." })];
  const byId = new Map(model.nodes.map((n) => [n.id, n]));

  // The gist card: the chosen node first, always shown, so the map never opens on nothing.
  const cardTitle = el("h2", { attrs: { tabindex: "-1", id: uid("card") } });
  const cardState = el("p", { class: "eyebrow" });
  const cardGist = el("p", { class: "cmap-gist" });
  const cardActs = el("div", { class: "btns" });
  const card = el("section", { class: "cmap-card", attrs: { "aria-labelledby": cardTitle.id, "aria-live": "polite" } }, [cardState, cardTitle, cardGist, cardActs]);

  const lines = document.createElementNS(SVG, "svg");
  lines.setAttribute("class", "cmap-lines");
  lines.setAttribute("aria-hidden", "true");
  const canvas = el("div", { class: "cmap-canvas" }, [lines]);
  // A line of no height across the map: its size changes only with the map's width.
  const ruler = el("div", { class: "cmap-ruler", attrs: { "aria-hidden": "true" } });
  const region = el("div", { class: "cmap", attrs: { role: "group", "aria-label": "Map of " + (head.querySelector("h1")?.textContent ?? "the course") } }, [ruler, canvas]);
  const labels = model.bands.filter((b) => b.label !== "").map((b) => {
    const p = el("p", { class: "cmap-band", text: b.label, attrs: { "aria-hidden": "true" } });
    canvas.append(p);
    return p;
  });

  let chosen: HTMLButtonElement | null = null;
  const show = (n: MapNode, b: HTMLButtonElement, focus: boolean): void => {
    chosen?.setAttribute("aria-pressed", "false");
    chosen = b;
    b.setAttribute("aria-pressed", "true");
    // The level's own node: the page's heading already names it, so its card does not again.
    // Its band above already says "This idea": the card says only how it stands, if anything.
    cardState.textContent = n.route === null ? (n.state === "learned" ? "Learned" : n.state === "due" ? "Due for review" : "") : STATE_WORDS[n.state] || (n.route.kind === "track" ? "Unit" : "Idea");
    cardState.hidden = cardState.textContent === "";
    cardTitle.replaceChildren(...textNodes(n.title));
    cardTitle.hidden = n.route === null;
    cardGist.replaceChildren(...textNodes(n.gist));
    if (n.route === null) {
      const more = el("button", { class: "btn primary", text: "More", attrs: { type: "button", "aria-label": "Read more about " + n.title } });
      more.addEventListener("click", () => ctx.useView("learn"));
      cardActs.replaceChildren(more);
    } else {
      cardActs.replaceChildren(el("a", { class: "btn primary", text: n.route.kind === "track" ? "Go in" : "More", attrs: { href: n.ownView === true ? link(n.route) : linkIn("atlas", n.route), "aria-label": "Open " + n.title } }));
    }
    if (focus) {
      cardTitle.focus({ preventScroll: true });
      const r = card.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) card.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    }
  };

  const buttons = model.nodes.map((n) => {
    const b = el("button", { class: "cnode" + (n.state ? " " + n.state : ""), attrs: { type: "button", "aria-pressed": "false", "data-id": n.id } }, [el("span", { class: "cn-t" }, textNodes(n.title))]);
    if (STATE_WORDS[n.state]) b.setAttribute("aria-description", STATE_WORDS[n.state]);
    b.addEventListener("click", () => show(n, b, true));
    canvas.append(b);
    return b;
  });

  // Placed to fit the map's own width, again whenever that width changes: nothing ever runs past it.
  let laid = -1;
  const place = (): void => {
    const w = Math.floor(ruler.clientWidth);
    if (w <= 0 || w === laid) return;
    laid = w;
    const fit = fitMap(model, w);
    const at = new Map(fit.nodes.map((p) => [p.id, p]));
    model.bands.filter((b) => b.label !== "").forEach((_, i) => {
      const l = fit.labels[i];
      if (l && labels[i]) {
        labels[i]!.style.top = l.y + "px";
      }
    });
    for (const b of buttons) {
      const p = at.get(b.dataset.id!);
      if (!p) continue;
      b.style.left = p.x + "px";
      b.style.top = p.y + "px";
      b.style.width = fit.nodeW + "px";
      b.style.height = fit.nodeH + "px";
    }
    lines.setAttribute("width", String(w));
    lines.setAttribute("height", String(fit.height));
    // A line joins only neighbouring rows, so none crosses a row of nodes; the band headings say the rest.
    const rows = [...new Set(fit.nodes.map((p) => p.y))].sort((x, y) => x - y);
    lines.replaceChildren(...model.edges.flatMap(([a, z]) => {
      const pa = at.get(a);
      const pz = at.get(z);
      if (!pa || !pz || Math.abs(rows.indexOf(pa.y) - rows.indexOf(pz.y)) > 1) return [];
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", linePath(pa, pz, fit.nodeW, fit.nodeH));
      return [path];
    }));
    canvas.style.height = fit.height + "px";
  };
  // Placed before the first paint, and again when the width changes; the ruler is watched, not
  // the map, so setting the map's height does not wake the watcher again.
  let seen = false;
  const watch = new ResizeObserver(() => {
    if (!ruler.isConnected) {
      if (seen) watch.disconnect();
      return;
    }
    seen = true;
    place();
  });
  watch.observe(ruler);
  // The page puts the map in at once: place it then too, before anything is painted.
  queueMicrotask(place);

  const first = model.nodes.find((n) => n.id === model.focus) ?? model.nodes[0]!;
  show(first, buttons[model.nodes.indexOf(first)]!, false);
  // Where a concept sits across books: every book it is in, said once under the map.
  const books = s.kind === "concept" ? s.concept.books : [];
  const where = books.length === 0 ? [] : [el("section", { class: "cmap-books", attrs: { "aria-label": "In your books" } }, [
    el("p", { class: "more-h", text: IN_BOOKS }),
    booksList(books.map((b) => ({ title: b.title, places: [bookPlace(b.section)] }))),
    ...(s.kind === "concept" ? conceptCredit(s.concept) : []),
  ])];
  return [head, el("div", { class: "cmap-wrap" }, [card, region]), ...where];
}

const mapView: ContentView = { id: "atlas", label: VIEW_LABELS.atlas, draw: drawMap };

// ---- Walk ----------------------------------------------------------------------------------------

/** "Unit 2 of 40 · Limits" and "Idea 3 of 10": where a stop stands, said once. */
function stopPlace(t: TrackBody, st: Stop): { unit: string; idea: string } {
  return { unit: "Unit " + (st.unit + 1) + " of " + t.units.length + " · " + t.units[st.unit]!.title, idea: "Idea " + (st.inUnit + 1) + " of " + st.unitSize };
}

const STOP_WORDS: Readonly<Record<Stop["state"], string>> = { learned: "learned", due: "due for review", "": "" };

/**
 * One stop at a time. On a track the walk starts at the first idea not yet known (or the unit in
 * the address) and Back and Next move along the page; on a concept the walk stands on it, and Back
 * and Next are the ideas before and after it, so a link holds the place.
 */
function drawWalk(s: Screen, ctx: ViewContext): Node[] {
  const t = s.kind === "track" ? s.track : s.kind === "concept" ? s.track : null;
  if (t === null) return [];
  const stops = stopsOf(t, ctx.now);
  const isConcept = s.kind === "concept";
  let at = s.kind === "concept" ? stops.findIndex((x) => x.id === s.concept.id) : walkStart(stops, t, s.kind === "track" ? s.unit : null);
  const head = isConcept ? headOf(s.concept.title, null) : headOf(t.name, null);

  const eyebrow = el("p", { class: "eyebrow" });
  const title = el("h2", { attrs: { tabindex: "-1", id: uid("stop") } });
  const gist = el("p", { class: "walk-gist" });
  const extra = el("div", {});
  const count = el("p", { class: "small muted walk-count" });
  const nav = el("div", { class: "btns walk-nav" });
  const card = el("section", { class: "index walk-card", attrs: { "aria-labelledby": title.id, "aria-live": "polite" } }, [eyebrow, title, gist, extra, count, nav]);

  const go = (label: string, i: number, primary: boolean): HTMLElement => {
    const st = stops[i]!;
    const cls = "btn lg" + (primary ? " primary" : "");
    const name = label + ": " + st.title;
    if (isConcept) return el("a", { class: cls, text: label, attrs: { href: linkIn("walk", { kind: "concept", id: st.id }), "aria-label": name, rel: label === "Next" ? "next" : "prev" } });
    const b = el("button", { class: cls, text: label, attrs: { type: "button", "aria-label": name } });
    b.addEventListener("click", () => {
      at = i;
      draw();
      title.focus({ preventScroll: true });
    });
    return b;
  };

  const draw = (): void => {
    const st = stops[at]!;
    const place = stopPlace(t, st);
    // Where the stop stands is said once, in the line under it; over it, only how well it is known.
    eyebrow.textContent = STOP_WORDS[st.state];
    eyebrow.hidden = eyebrow.textContent === "";
    // On a concept the page's heading names the stop; the card holds what to read there.
    title.replaceChildren(...textNodes(st.title));
    title.hidden = isConcept;
    if (isConcept) {
      const c = s.concept;
      gist.replaceChildren(...textNodes(c.gist));
      const rest = summaryAfterGist(c.gist, c.summary);
      extra.replaceChildren(...(rest !== "" ? [more("Short", "", [el("p", {}, textNodes(rest))])] : []));
    } else {
      gist.replaceChildren(...textNodes(st.gist));
      extra.replaceChildren();
    }
    count.textContent = place.unit + " · " + place.idea;
    const acts: Node[] = [];
    if (at > 0) acts.push(go("Back", at - 1, false));
    if (!isConcept) acts.push(el("a", { class: "btn lg", text: "Open", attrs: { href: linkIn("walk", { kind: "concept", id: st.id }), "aria-label": "Open " + st.title } }));
    if (at < stops.length - 1) acts.push(go("Next", at + 1, true));
    nav.replaceChildren(...acts);
  };
  draw();
  return [head, card, ...(isConcept ? conceptCredit(s.concept) : trackCredit(t))];
}

const walkView: ContentView = { id: "walk", label: VIEW_LABELS.walk, draw: drawWalk };

// ---- Surprise ------------------------------------------------------------------------------------

/**
 * One idea in the hand, a few ways out, and the whole track below as a shelf to slide along
 * (one control, however many ideas). On a concept the hand holds it; on a track, the next idea.
 */
function drawWild(s: Screen, ctx: ViewContext): Node[] {
  const t = s.kind === "track" ? s.track : s.kind === "concept" ? s.track : null;
  if (t === null) return [];
  // A numbered idea ("Theorem 8.2") says nothing by its title, so it is no surprise; the idea in hand stays.
  const stops = stopsOf(t, ctx.now).filter((x) => !x.numbered || (s.kind === "concept" && x.id === s.concept.id));
  if (stops.length === 0) return [];
  const home = s.kind === "concept" ? Math.max(0, stops.findIndex((x) => x.id === s.concept.id)) : walkStart(stops, t, null);
  let at = home;
  const head = s.kind === "concept" ? headOf(s.concept.title, null) : headOf(t.name, null);

  const eyebrow = el("p", { class: "eyebrow" });
  const title = el("h2", { attrs: { tabindex: "-1", id: uid("hand") } });
  const gist = el("p", { class: "index-gist" });
  const open = el("div", { class: "btns" });
  const card = el("section", { class: "index wild-card", attrs: { "aria-labelledby": title.id, "aria-live": "polite" } }, [eyebrow, title, gist, open]);

  const goTo = (r: Route): void => {
    location.hash = linkIn("wild", r);
  };
  const way = (label: string, pick: () => Route | null): HTMLButtonElement => {
    const b = el("button", { class: "btn", text: label, attrs: { type: "button" } });
    b.addEventListener("click", () => {
      const r = pick();
      if (r) goTo(r);
    });
    return b;
  };
  const another = way("Another idea", () => {
    const i = otherStop(stops.length, at, ctx.random());
    return i < 0 ? null : { kind: "concept", id: stops[i]!.id };
  });
  const ways: Node[] = [another];
  if (s.kind === "concept") {
    const related = relatedOf(s.concept);
    if (related.length > 0) ways.push(way("A related idea", () => ({ kind: "concept", id: related[Math.min(related.length - 1, Math.floor(ctx.random() * related.length))]!.id })));
    const todo = s.concept.problems.filter((p) => !p.done);
    const pool = todo.length > 0 ? todo : s.concept.problems;
    if (pool.length > 0) ways.push(way("A problem", () => ({ kind: "problem", id: pool[Math.min(pool.length - 1, Math.floor(ctx.random() * pool.length))]!.id })));
  }
  const waysBox = el("div", { class: "btns wild-ways", attrs: { role: "group", "aria-label": "Ways out" } }, ways);

  const shelfId = uid("shelf");
  const shelf = el("input", { class: "shelf", attrs: { type: "range", id: shelfId, min: "0", max: String(stops.length - 1), step: "1", value: String(at) } });
  const shelfWords = el("span", { class: "small muted" });
  const shelfBox = el("div", { class: "shelf-box" }, [
    el("label", { class: "small muted shelf-label", attrs: { for: shelfId } }, ["Every idea of the track, in order ", shelfWords]),
    shelf,
  ]);

  const draw = (): void => {
    const st = stops[at]!;
    const place = stopPlace(t, st);
    eyebrow.textContent = place.unit + (STOP_WORDS[st.state] ? " · " + STOP_WORDS[st.state] : "");
    const isHere = s.kind === "concept" && at === home;
    title.replaceChildren(...textNodes(st.title));
    title.hidden = isHere;
    gist.replaceChildren(...textNodes(isHere ? s.concept.gist : st.gist));
    // One primary action: Open for an idea slid to, else the surprise itself, Another idea.
    another.classList.toggle("primary", isHere);
    open.replaceChildren(...(isHere ? [] : [el("a", { class: "btn primary", text: "Open", attrs: { href: linkIn("wild", { kind: "concept", id: st.id }), "aria-label": "Open " + st.title } })]));
    shelfWords.textContent = "(" + (at + 1) + " of " + stops.length + ")";
    shelf.setAttribute("aria-valuetext", st.title + ", " + (at + 1) + " of " + stops.length);
  };
  shelf.addEventListener("input", () => {
    at = Number(shelf.value);
    draw();
  });
  draw();
  return [head, card, waysBox, shelfBox, ...(s.kind === "concept" ? conceptCredit(s.concept) : trackCredit(t))];
}

const wildView: ContentView = { id: "wild", label: VIEW_LABELS.wild, draw: drawWild };

/** Every view, in the order the menu lists them; viewsFor says which a level offers. */
export const CONTENT_VIEWS: readonly ContentView[] = [readView, topicsView, mapView, walkView, wildView];

export const viewById = (id: ViewId): ContentView => CONTENT_VIEWS.find((v) => v.id === id) ?? readView;

/** For tests and the route: the route a screen is. */
export const screenRoute = (s: Screen): Route =>
  s.kind === "today" ? { kind: "today" } : s.kind === "track" ? { kind: "track", id: s.track.id, ...(s.unit !== null ? { unit: s.unit } : {}) } : { kind: "concept", id: s.concept.id };
export { courseHref };
