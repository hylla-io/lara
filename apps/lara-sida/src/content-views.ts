/**
 * Rule 4: one content, many views. Each level of the course (today, a track, a concept) is read
 * once as compact JSON; a view is a function that draws that same data. "Read" is the reading
 * column (explainer option 1): the gist first, then a summary on request, then the deep parts.
 * "Map" is the graph you move through (explainer options 2 and 3), started high: the course as
 * its tracks or units, a track as its units, a unit as its ideas, a concept with its neighbours.
 * A gist card shows the chosen node first; "More" goes in. The map always fits its width.
 * A further template is one more entry in CONTENT_VIEWS over the same Screen.
 * Course text is model output: it goes in as text, never as HTML; LaTeX in it is drawn by kvot.
 */
import type { ConceptBody, CourseBlock, CourseView, GameForm, MasteryView, TrackView } from "lara-delat";
import {
  API_COURSE_ANSWER, asAnswer, bookPlace, courseHref, DEPTHS, type Depth, fitMap, GAME_WORDS, knowWords, linePath, type MapModel, type MapNode, mapOfConcept, mapOfCourse,
  mapOfUnit, mapOfUnits, masteryWords, nextAction, nextRoute, percent, practiseTarget, recallNumbers, type Route, routeHash, sendFailure, sentence, splitMath, stateClass,
  summaryAfterGist, todayLede, trackWords, tutorHref, type ViewId, waitingWords,
} from "./course-data.ts";
import { el, postJson, reducedMotion } from "./dom.ts";
import { mathSvg } from "./math-view.ts";

type TrackBody = NonNullable<TrackView["track"]>;

/** One level of the course, as the server sent it. */
export type Screen =
  | { readonly kind: "today"; readonly course: CourseView; readonly only: TrackBody | null }
  | { readonly kind: "track"; readonly track: TrackBody; readonly unit: number | null }
  | { readonly kind: "concept"; readonly concept: ConceptBody; readonly trackName: string | null };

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
}

export interface ContentView {
  readonly id: ViewId;
  readonly label: string;
  readonly draw: (screen: Screen, ctx: ViewContext) => readonly Node[];
}

const link = (r: Route): string => routeHash(r);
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
  const t = el("span", { class: "t" }, [el("b", {}, textNodes(title))]);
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


// ---- blocks --------------------------------------------------------------------------------------

/** Course text as nodes: its words as text, its LaTeX ($…$, \(…\)) drawn by kvot, never as raw backslashes. */
export function textNodes(text: string): Node[] {
  return splitMath(text).map((part) => {
    if (!part.math) return document.createTextNode(part.text);
    const svg = mathSvg({ latex: part.text, em: 17 });
    return svg ? el("span", { class: "imath" }, [svg]) : document.createTextNode(part.text);
  });
}

/** karta's blocks as DOM, every piece of text as text. */
export function blocksView(blocks: readonly CourseBlock[]): HTMLElement[] {
  return blocks.map((b) => {
    switch (b.kind) {
      case "text":
        return el("p", {}, textNodes(b.text));
      case "list":
        return el("ul", { class: "blist" }, b.items.map((t) => el("li", {}, textNodes(t))));
      case "steps":
        return el("ol", { class: "blist" }, b.steps.map((t) => el("li", {}, textNodes(t))));
      case "table": {
        const head = el("thead", {}, [el("tr", {}, b.header.map((h) => el("th", { text: h, attrs: { scope: "col" } })))]);
        const body = el("tbody", {}, b.rows.map((r) => el("tr", {}, r.map((c) => el("td", {}, textNodes(c))))));
        return el("div", { class: "scrollx" }, [el("table", { class: "table" }, [head, body])]);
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
      default:
        return el("p", { text: "" });
    }
  });
}

// ---- Read ----------------------------------------------------------------------------------------

function headOf(eyebrow: string, title: string, lede: string | null): HTMLElement {
  const parts: Node[] = [];
  if (eyebrow !== "") parts.push(el("p", { class: "eyebrow" }, [el("span", { class: "dot" }), eyebrow]));
  parts.push(el("h1", { text: title, attrs: { tabindex: "-1" } }));
  if (lede !== null) parts.push(el("p", { class: "lede", text: lede }));
  return el("div", { class: "head" }, parts);
}

const GROUP_WORDS: Readonly<Record<string, string>> = { relearn: "Relearn", new: "New", fun: "For fun" };

function readToday(course: CourseView, ctx: ViewContext): Node[] {
  if (!course.ready) return [headOf("", "Course", sentence(course.reason ?? "The course is still being built from your books"))];
  const next = course.today.next;
  const lede = course.tracks.length === 0 && course.reason ? sentence(course.reason) : todayLede(course);
  const out: Node[] = [headOf("Course · " + dateWords(ctx.now), "Today", lede)];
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
          li.querySelector(".t")!.append(meter(t.progress, trackWords(t)));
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

function dateWords(now: number): string {
  return new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function readTrack(t: TrackBody, chosen: number | null, ctx: ViewContext): Node[] {
  const concepts = t.units.flatMap((u) => u.concepts);
  const learned = concepts.filter((c) => c.mastery.state === "mastered").length;
  const problems = t.units.flatMap((u) => u.problems);
  const out: Node[] = [];
  const head = headOf((GROUP_WORDS[t.group] ?? t.group) + " · " + (t.units.length === 1 ? "1 unit" : t.units.length + " units"), t.name, null);
  head.append(meter(t.progress, concepts.length > 0 ? learned + " of " + concepts.length + " learned" : problems.filter((p) => p.done).length + " of " + problems.length + " done"));
  out.push(head);
  const nextConcept = concepts.find((c) => c.mastery.state !== "mastered");
  const nextProblem = problems.find((p) => !p.done);
  const target = nextConcept ? { r: { kind: "concept", id: nextConcept.id } as Route, title: nextConcept.title } : nextProblem ? { r: { kind: "problem", id: nextProblem.id } as Route, title: nextProblem.title } : null;
  if (target) out.push(el("div", { class: "btns sect" }, [el("a", { class: "btn primary lg", text: "Continue: " + target.title, attrs: { href: link(target.r) } })]));
  // Start high: every unit is one closed row, however long the track; only the unit asked for (track/<id>/<n>) opens.
  // A unit's rows are drawn the first time it opens, so a track of hundreds of concepts is a short page.
  const list = el("div", { class: "units sect" });
  const bodyOf = (u: TrackBody["units"][number]): Node[] => {
    const body: Node[] = [];
    if (u.concepts.length > 0) {
      body.push(el("ol", { class: "rows" }, u.concepts.map((c) => {
        const now = c.id === nextConcept?.id;
        const li = rowLink(link({ kind: "concept", id: c.id }), c.title, masteryWords(c.mastery, ctx.now), { state: now && stateClass(c.mastery, ctx.now) === "" ? "now" : stateClass(c.mastery, ctx.now) });
        if (now) li.querySelector("a")!.setAttribute("aria-current", "step");
        return li;
      })));
    }
    if (u.problems.length > 0) {
      const rows = el("ul", { class: "rows" }, u.problems.map((p) => rowLink(link({ kind: "problem", id: p.id }), p.title, "", p.done ? { end: el("span", { class: "mark ok", text: "done" }) } : {})));
      body.push(u.concepts.length > 0 ? more("Problems", u.problems.filter((p) => p.done).length + " of " + u.problems.length + " done", [rows]) : rows);
    }
    if (u.readings.length > 0) {
      // One row a book, its places together: the book's name is said once.
      const books = new Map<string, string[]>();
      for (const r of u.readings) books.set(r.title, [...(books.get(r.title) ?? []), bookPlace(r.section)].filter((x) => x !== ""));
      body.push(el("p", { class: "small muted more-h", text: "Read in your books" }), el("ul", { class: "rows" }, [...books].map(([title, places]) => el("li", { class: "row" }, [el("span", { class: "t" }, [el("b", { text: title }), ...places.map((p) => el("span", { text: p }))])]))));
    }
    return body;
  };
  t.units.forEach((u, i) => {
    const known = u.concepts.filter((c) => c.mastery.state === "mastered").length;
    const note = u.concepts.length > 0 ? known + " of " + u.concepts.length + " learned" : u.problems.filter((p) => p.done).length + " of " + u.problems.length + " done";
    const d = more((i + 1) + ". " + u.title, note, []);
    d.dataset.unit = String(i);
    let drawn = false;
    const draw = (): void => {
      if (drawn) return;
      drawn = true;
      d.querySelector(".body")!.append(...bodyOf(u));
    };
    d.addEventListener("toggle", () => {
      if (d.open) draw();
    });
    if (i === chosen) {
      draw();
      d.open = true;
    }
    list.append(d);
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
  const head = headOf(trackName ? "Concept · " + trackName : "Concept", c.title, null);
  // Rule 2: the gist first; Short and Deep add to it on request, below the switch, so it never moves.
  const summary = summaryAfterGist(c.gist, c.summary);
  const depths: Depth[] = ["line", ...(summary !== "" ? (["short"] as const) : []), ...(c.deep.length > 0 ? (["deep"] as const) : [])];
  const gist = el("p", { class: "lede", text: c.gist });
  const shortP = el("p", { class: "short", text: summary });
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
  set("line");
  const out: Node[] = [head];

  const target = practiseTarget(c);
  const acts: Node[] = [];
  if (target) acts.push(el("a", { class: "btn primary lg", text: "Practise", attrs: { href: link({ kind: "problem", id: target.id }) } }));
  if (ctx.tutorOn) acts.push(el("a", { class: "btn lg", text: "Ask the tutor", attrs: { href: tutorHref({ concept: c.id }) } }));
  if (acts.length > 0) out.push(el("div", { class: "btns sect" }, acts));

  if (c.books.length > 0) {
    out.push(section("In your books", [el("ul", { class: "rows" }, c.books.map((b) => el("li", { class: "row" }, [el("span", { class: "t" }, [el("b", { text: b.title }), el("span", { text: bookPlace(b.section) })])])))]));
  }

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
  out.push(section("How well you know it", [know, more("Grade your recall", "after you have worked with it", [el("div", { class: "btns", attrs: { role: "group", "aria-label": "How well did you recall it" } }, gradeButtons), status, numbers])]));

  if (c.needs.length + c.opens.length > 0) {
    const chips = (list: readonly { id: string; title: string }[]): HTMLElement =>
      el("ul", { class: "chips" }, list.map((n) => el("li", {}, [el("a", { class: "chip", text: n.title, attrs: { href: link({ kind: "concept", id: n.id }) } })])));
    const body: Node[] = [];
    if (c.needs.length > 0) body.push(el("p", { class: "small muted more-h", text: "Needs first" }), chips(c.needs));
    if (c.opens.length > 0) body.push(el("p", { class: "small muted more-h", text: "Opens next" }), chips(c.opens));
    out.push(more("Needs and opens", c.needs.length + " before, " + c.opens.length + " after", body));
  }
  if (c.problems.length > 0) {
    const done = c.problems.filter((p) => p.done).length;
    out.push(more("Problems", done + " of " + c.problems.length + " done", [
      el("ul", { class: "rows" }, c.problems.map((p) => rowLink(link({ kind: "problem", id: p.id }), p.title, "", p.done ? { end: el("span", { class: "mark ok", text: "done" }) } : {}))),
    ]));
  }
  return out;
}

const readView: ContentView = {
  id: "read",
  label: "Read",
  draw(s, ctx) {
    if (s.kind === "today") return readToday(s.course, ctx);
    if (s.kind === "track") return readTrack(s.track, s.unit, ctx);
    return readConcept(s.concept, s.trackName, ctx);
  },
};

// ---- Map -----------------------------------------------------------------------------------------

const STATE_WORDS: Readonly<Record<MapNode["state"], string>> = { learned: "Learned", due: "Due for review", now: "Next", "": "" };

/** The map model of a screen: what the Map view draws. Always a few nodes: never every concept at once. */
export function modelOf(s: Screen, now: number): MapModel {
  if (s.kind === "today") return mapOfCourse(s.course, s.only, now);
  if (s.kind === "track") return s.unit === null ? mapOfUnits(s.track, now) : mapOfUnit(s.track, s.unit, now);
  return mapOfConcept(s.concept, now);
}

function mapHead(s: Screen): HTMLElement {
  if (s.kind === "today") {
    const only = s.only !== null && s.course.tracks.length === 1;
    return headOf("Course · map", only ? s.only!.name : "Your course", only ? "Its units, in order. Tap one, then go in." : "Your tracks. Tap one, then go in.");
  }
  if (s.kind === "track") return headOf("Track · map", s.track.name, s.unit === null ? "Its units, in order. Tap one, then go in." : null);
  return headOf(s.trackName ? "Concept · " + s.trackName : "Concept", s.concept.title, null);
}

function drawMap(s: Screen, ctx: ViewContext): Node[] {
  if (s.kind === "today" && !s.course.ready) return [headOf("", "Course", sentence(s.course.reason ?? "The course is still being built from your books"))];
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
    cardState.textContent = n.route === null ? "This idea" + (n.state === "learned" ? " · learned" : n.state === "due" ? " · due for review" : "") : STATE_WORDS[n.state] || (n.route.kind === "track" ? "Unit" : "Idea");
    cardTitle.replaceChildren(...textNodes(n.title));
    cardTitle.hidden = n.route === null;
    cardGist.replaceChildren(...textNodes(n.gist));
    if (n.route === null) {
      const more = el("button", { class: "btn primary", text: "More", attrs: { type: "button", "aria-label": "Read more about " + n.title } });
      more.addEventListener("click", () => ctx.useView("read"));
      cardActs.replaceChildren(more);
    } else {
      cardActs.replaceChildren(el("a", { class: "btn primary", text: n.route.kind === "track" ? "Go in" : "More", attrs: { href: link(n.route), "aria-label": "Open " + n.title } }));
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
  return [head, el("div", { class: "cmap-wrap" }, [card, region])];
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const mapView: ContentView = { id: "map", label: "Map", draw: drawMap };

/** The views every level of the course offers, in the order the menu lists them. */
export const CONTENT_VIEWS: readonly ContentView[] = [readView, mapView];

export const viewById = (id: ViewId): ContentView => CONTENT_VIEWS.find((v) => v.id === id) ?? readView;

/** For tests and the route: the route a screen is. */
export const screenRoute = (s: Screen): Route =>
  s.kind === "today" ? { kind: "today" } : s.kind === "track" ? { kind: "track", id: s.track.id, ...(s.unit !== null ? { unit: s.unit } : {}) } : { kind: "concept", id: s.concept.id };
export { courseHref };
