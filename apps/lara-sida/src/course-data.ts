/**
 * The course page's pure parts: its addresses (one page, the level in the hash), reading the
 * server's answers (CONTRACT.md, "Course and tutor"), the words for mastery and progress, and the
 * map model every level of the course can be drawn as. No DOM here; course-page.ts and
 * content-views.ts draw from these.
 */
import type { InlinePart } from "./math-inline.ts";
import { splitMended } from "./math-repair.ts";
import type { AnswerReply, ConceptBody, ConceptView, CourseView, GameBody, GameView, GraphView, HintReply, MasteryView, NextThing, ProblemBody, ProblemView, TopicProblemsView, TrackView, UnitRowsView } from "lara-delat";

export const COURSE_PAGE = "/course.html";
export const TUTOR_PAGE = "/tutor.html";
export const API_COURSE = "/api/course";
export const API_COURSE_GRAPH = "/api/course/graph";
export const API_COURSE_ANSWER = "/api/course/answer";
export const API_COURSE_HINT = "/api/course/hint";
export const API_TUTOR = "/api/tutor";
export const API_COURSE_TOPIC = "/api/course/topic/";

/** The GET of a fun track's topic group's problems; concept null: those tied to no topic. */
export const topicPath = (track: string, concept: string | null): string =>
  API_COURSE_TOPIC + encodeURIComponent(track) + (concept === null ? "" : "/" + encodeURIComponent(concept));

export const API_COURSE_UNIT = "/api/course/unit/";
/** The GET of one unit's rows, for a track sent with its units closed. */
export const unitPath = (track: string, unit: string): string => API_COURSE_UNIT + encodeURIComponent(track) + "/" + encodeURIComponent(unit);

// ---- addresses -----------------------------------------------------------------------------------

export type Route =
  | { readonly kind: "today"; readonly map?: true }
  | { readonly kind: "track"; readonly id: string; readonly unit?: number }
  | { readonly kind: "concept" | "problem" | "game"; readonly id: string };

const LEVELS = ["track", "concept", "problem", "game"] as const;

/**
 * The level a hash names: "#/concept/c%2Flimit" is the concept "c/limit"; "#/track/t/3" is the
 * fourth unit of track "t"; "#/map" is today drawn as a map; anything else is today.
 */
export function parseRoute(hash: string): Route {
  // "?view=…" after the level names the view (hashView); it is not part of the level.
  const parts = (hash.split("?")[0] ?? "").replace(/^#\/?/, "").split("/");
  if (parts.length === 1 && parts[0] === "map") return { kind: "today", map: true };
  if (parts.length === 3 && parts[0] === "track" && /^(0|[1-9]\d{0,3})$/.test(parts[2] ?? "")) {
    const base = parseRoute("#/track/" + parts[1]);
    return base.kind === "track" ? { ...base, unit: Number(parts[2]) } : base;
  }
  const [kind, raw] = parts;
  if (parts.length !== 2 || raw === undefined || raw === "" || !(LEVELS as readonly string[]).includes(kind ?? "")) return { kind: "today" };
  try {
    return { kind: kind as (typeof LEVELS)[number], id: decodeURIComponent(raw) };
  } catch {
    return { kind: "today" };
  }
}

/** The hash of a level, the id encoded so a slash in it stays one part. */
export function routeHash(r: Route): string {
  if (r.kind === "today") return r.map ? "#/map" : "#/";
  const unit = r.kind === "track" && r.unit !== undefined ? "/" + r.unit : "";
  return "#/" + r.kind + "/" + encodeURIComponent(r.id) + unit;
}

export const courseHref = (r: Route): string => COURSE_PAGE + routeHash(r);

/** The one GET a level reads; today also reads the graph, for its map. */
export function routePath(r: Route): string {
  return r.kind === "today" ? API_COURSE : API_COURSE + "/" + r.kind + "/" + encodeURIComponent(r.id);
}

/** The tutor, asked about a concept or a problem. */
export const tutorHref = (about?: { readonly concept?: string; readonly problem?: string }): string =>
  TUTOR_PAGE + (about?.concept ? "#concept=" + encodeURIComponent(about.concept) : about?.problem ? "#problem=" + encodeURIComponent(about.problem) : "");

// ---- the views of one content --------------------------------------------------------------------

export const VIEW_KEY = "lara-course-view";
/** The view is remembered for each kind of level (today, a track, a concept), never one for all. */
export const viewKeyOf = (kind: string): string => VIEW_KEY + "." + kind;
/**
 * The views of one level, named after the explainer pages they follow (.hylla/explain/site):
 * learn (option 1, the clear path), atlas (option 2, the map), walk (option 3, one stop at a
 * time), wild (option 5, the surprise: one card in the hand, ways out, the whole shelf). Option 4,
 * the machine (a run you play through stores and readers), has no course content to run.
 */
export type ViewId = "learn" | "topics" | "atlas" | "walk" | "wild";
export const VIEW_ORDER: readonly ViewId[] = ["learn", "topics", "atlas", "walk", "wild"];
/** The plain word each view is listed under; viewLabel names Learn after a fun track's grouping. */
export const VIEW_LABELS: Readonly<Record<ViewId, string>> = { learn: "Learn", topics: "By topic", atlas: "Map", walk: "Walk", wild: "Surprise" };
/** Older names, kept so a stored choice or an old link still opens its view. */
const OLD_VIEWS: Readonly<Record<string, ViewId>> = { read: "learn", map: "atlas" };
const asViewId = (v: string | null | undefined): ViewId | null => {
  if (v === null || v === undefined) return null;
  const id = OLD_VIEWS[v] ?? v;
  return (VIEW_ORDER as readonly string[]).includes(id) ? (id as ViewId) : null;
};
export const parseView = (v: string | null | undefined): ViewId => asViewId(v) ?? "learn";
/** The view a link names ("#/concept/x?view=walk"); null when it names none, or none we know. */
export function hashView(hash: string): ViewId | null {
  const q = hash.indexOf("?");
  if (q < 0) return null;
  const m = /(?:^|&)view=([a-z]+)/.exec(hash.slice(q + 1));
  return m ? asViewId(m[1]) : null;
}
/** The address of a level shown in a view, so a link opens the same view. */
export function hashWithView(r: Route, view: ViewId): string {
  return routeHash(r.kind === "today" ? { kind: "today" } : r) + "?view=" + view;
}

/** A fun track's grouping: by contest for olympiad problems, by book for puzzles. */
export const funGroupWords = (t: { readonly contest?: boolean; readonly units: readonly { readonly problems?: readonly { readonly set?: string }[] }[] }): string =>
  t.contest === true || t.units.some((u) => (u.problems ?? []).some((p) => p.set === "olympiad")) ? "By contest" : "By book";

/** The kind of level a view is remembered for: a fun track is its own kind, so By topic there is not forced on a teaching track. */
export const viewKind = (s: Screen): string => (s.kind === "track" && s.track.group === "fun" ? "fun-track" : s.kind);

/** The word a view is listed under on this level: on a fun track Learn is its grouping ("By contest", "By book"). */
export const viewLabel = (id: ViewId, s: Screen | null): string =>
  id === "learn" && s !== null && s.kind === "track" && s.track.group === "fun" ? funGroupWords(s.track) : VIEW_LABELS[id];

/** A topic group's closed row: how many problems, and how many are done once some are. */
export function topicCountWords(count: number, done: number): string {
  const n = count === 1 ? "1 problem" : count + " problems";
  return done === 0 ? n : done === count ? (count === 1 ? "1 problem, done" : "all " + count + " done") : done + " of " + count + " done";
}

/** Words that read as a name, kept capitalised after "About": a person's name or a proper adjective. */
const NAMED_WORDS = /^(?:[A-Z]{2,}|[A-Z][a-z]*['’]s|Chinese|Euclid(?:ean)?|Euler(?:ian)?|Fermat|Pascal|Ramsey|Cauchy|Vieta|B[ée]zout|Pythagor(?:as|ean)|Pell|Wilson|Lucas|Fibonacci|Catalan|Newton|Gauss(?:ian)?|Hamilton(?:ian)?|Venn|Carroll|Latin|Egyptian|Roman|Platonic)\b/u;

/** "About pigeonhole principle": the quiet link from a topic group to its concept page. */
export function aboutWords(title: string): string {
  const t = title.trim();
  return "About " + (NAMED_WORDS.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
}

export type Depth = "line" | "short" | "deep";
export const DEPTHS: readonly { readonly id: Depth; readonly label: string }[] = [
  { id: "line", label: "One line" },
  { id: "short", label: "Short" },
  { id: "deep", label: "Deep" },
];

// ---- reading answers -----------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const head = (v: unknown): v is Record<string, unknown> & { v: 1; ready: boolean; reason: string | null } =>
  isObj(v) && v.v === 1 && typeof v.ready === "boolean" && (v.reason === null || typeof v.reason === "string");

export function asCourse(v: unknown): CourseView | null {
  if (!head(v) || !Array.isArray(v.books) || !Array.isArray(v.tracks) || !isObj(v.today) || !Array.isArray(v.games)) return null;
  const today = v.today as Record<string, unknown>;
  if (!Array.isArray(today.reviews) || (today.next !== null && !isObj(today.next))) return null;
  return v as unknown as CourseView;
}
export function asGraph(v: unknown): GraphView | null {
  return head(v) && Array.isArray(v.nodes) && Array.isArray(v.edges) ? (v as unknown as GraphView) : null;
}
export function asTrack(v: unknown): TrackView | null {
  return head(v) && (v.track === null || (isObj(v.track) && Array.isArray(v.track.units))) ? (v as unknown as TrackView) : null;
}
export function asConcept(v: unknown): ConceptView | null {
  return head(v) && (v.concept === null || (isObj(v.concept) && typeof v.concept.gist === "string" && Array.isArray(v.concept.deep))) ? (v as unknown as ConceptView) : null;
}
export function asProblem(v: unknown): ProblemView | null {
  return head(v) && (v.problem === null || (isObj(v.problem) && Array.isArray(v.problem.statement) && isObj(v.problem.answer))) ? (v as unknown as ProblemView) : null;
}
export function asGame(v: unknown): GameView | null {
  return head(v) && (v.game === null || (isObj(v.game) && typeof v.game.form === "string")) ? (v as unknown as GameView) : null;
}
export function asUnitRows(v: unknown): UnitRowsView | null {
  return head(v) && (v.unit === null || (isObj(v.unit) && Array.isArray(v.unit.problems) && Array.isArray(v.unit.readings))) ? (v as unknown as UnitRowsView) : null;
}
export function asTopicProblems(v: unknown): TopicProblemsView | null {
  return head(v) && (v.problems === null || Array.isArray(v.problems)) ? (v as unknown as TopicProblemsView) : null;
}
export function asAnswer(v: unknown): AnswerReply | null {
  return isObj(v) && (v.verdict === "right" || v.verdict === "wrong" || v.verdict === "cannot-check") && isObj(v.mastery) ? (v as unknown as AnswerReply) : null;
}
export function asHint(v: unknown): HintReply | null {
  return isObj(v) && typeof v.n === "number" && Array.isArray(v.hint) && typeof v.hintCount === "number" ? (v as unknown as HintReply) : null;
}

/** What a failed read says, in one plain line a learner can act on. */
export function failureWords(status: number | null, what: string): string {
  if (status === null) return "Lära on your Mac cannot be reached, so the " + what + " cannot be shown. Try again in a moment.";
  if (status === 404) return "There is no such " + what + " in your course.";
  return "The " + what + " could not be shown just now. Try again in a moment.";
}

/** What a failed write says: nothing technical, and whether it was kept. */
export function sendFailure(status: number | null): string {
  if (status === null) return "Lära on your Mac cannot be reached; nothing was saved.";
  if (status === 409) return "The course is still being built; try again soon.";
  return "That did not go through; nothing was saved. Try again in a moment.";
}

// ---- words ---------------------------------------------------------------------------------------

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (ms: number): string => {
  const d = new Date(ms);
  return d.getDate() + " " + MONTHS[d.getMonth()];
};

/** The dot a concept gets: learned, due for review, or plain. */
export function stateClass(m: MasteryView, now: number): "learned" | "due" | "" {
  if (m.due !== null && m.due <= now) return "due";
  return m.state === "mastered" ? "learned" : "";
}

/** One short line on how well a concept is known. */
export function masteryWords(m: MasteryView, now: number): string {
  const when = m.due === null ? "" : m.due <= now ? "review due" : m.due - now < DAY ? "review tomorrow" : "review " + shortDate(m.due);
  // A concept not met yet says nothing: "new" on every row would repeat and lead nowhere.
  if (m.state === "new" && when === "") return "";
  const state = m.state === "mastered" ? "learned" : m.state === "learning" ? "learning" : "new";
  return when === "" ? state : state + " · " + when;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A day as a learner says it: today, tomorrow, a weekday within the week, else a date. */
export function dayWords(at: number, now: number): string {
  const start = (ms: number): number => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((start(at) - start(now)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 7) return WEEKDAYS[new Date(at).getDay()]!;
  return shortDate(at);
}

/** How well a concept is known, in a learner's words; no numbers (those are in recallNumbers). */
export function knowWords(m: MasteryView, now: number): string {
  if (m.due === null) return "Not reviewed yet";
  if (m.due <= now) return "Review due now";
  const first = m.state === "mastered" ? "You know this well" : "Still learning";
  return first + ". Review due " + dayWords(m.due, now);
}

/** The numbers behind knowWords, for a closed "More" row only. */
export function recallNumbers(m: MasteryView): string {
  return "Recall strength " + m.strength.toFixed(2) + "; 0.80 or more counts as known.";
}

/** A place in a book as the plan names it, made calm: "CHAPTER 2. Logic / 2.1 Statements" reads "Chapter 2. Logic · 2.1 Statements". */
export function bookPlace(section: string | null): string {
  if (section === null) return "";
  return section.split(" / ").map((p) => p.trim().replace(/^CHAPTER\b/, "Chapter")).filter((p) => p !== "").join(" · ");
}

/** The quiet line for the tracks of the plan that have nothing in them yet; null when none wait. */
export function waitingWords(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? "One more track comes when its book is read." : n + " more tracks come when their books are read.";
}

/**
 * A statement's figure placeholders, "[image: …]" and "[Figure 3: …]", which stand where the book has a picture the
 * course does not hold: the text split around them, so a page says "Figure not shown here" instead.
 */
export function splitFigures(text: string): ({ readonly text: string } | { readonly figure: string })[] {
  const out: ({ text: string } | { figure: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(/\[(?:image|figure(?:\s+[\w.\-]+)?)\s*:\s*([^\]]*)\]/giu)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ figure: (m[1] ?? "").trim() });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out.filter((p) => !("text" in p) || p.text.trim() !== "" || out.length === 1);
}
export const FIGURE_NOTE = "Figure not shown here.";
export const FIGURE_SEE = "See the book.";
/** A problem's row when it leans on a figure the course does not hold. */
export const NEEDS_FIGURE = "Needs the book's figure";
/** A concept's closed group of its books' items the course did not list: opened only on request. */
export const MORE_FROM_BOOKS = "More from your books";
/** Whether a statement already holds its figure: a figure block (shown, or its own note) or a placeholder in its text. */
export const holdsFigure = (blocks: readonly object[]): boolean =>
  blocks.some((b) => "kind" in b && (b.kind === "figure" || (b.kind === "text" && "text" in b && typeof b.text === "string" && splitFigures(b.text).some((p) => "figure" in p))));

/** The only address a figure's picture is loaded from: the course's figure route, a book, the sha and the file's name. */
const FIGURE_PATH = /^\/api\/course\/figure\/[A-Za-z0-9._%-]{1,200}\/[0-9a-f]{16}\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(?:jpe?g|png|gif)$/iu;
/** A figure's address as the server sent it, when it is one of the course's figures; else null (the page then says the figure is not shown). */
export const figurePath = (src: string | null | undefined): string | null => (typeof src === "string" && FIGURE_PATH.test(src) && !src.includes("..") ? src : null);
/** A figure's name as the book prints it: "Figure 3"; "Figure" when it has no number. */
export const figureName = (b: { readonly number?: string | undefined }): string => (b.number !== undefined && b.number.trim() !== "" ? "Figure " + b.number.trim() : "Figure");
/** The words a figure's enlarge button says: what it does, then what the picture is. */
export const figureOpenLabel = (b: { readonly alt: string; readonly number?: string | undefined }): string =>
  "Enlarge " + figureName(b).toLowerCase() + (b.alt.trim() !== "" ? ": " + b.alt.trim() : "");
/** The line the opened credit adds when the page shows the book's figures. */
export const FIGURES_CREDIT = "Figures from the book.";

/**
 * Course text split into plain words and LaTeX between $…$, $$…$$, \(…\) or \[…\]: the pages' one splitter (kvot
 * splitInlineMath), a formula cut through its brackets mended from its neighbours and one that does not read made
 * words (math-repair.ts).
 */
export const splitMath = (text: string): InlinePart[] => splitMended(text);

export const percent = (x: number): number => Math.max(0, Math.min(100, Math.round(x * 100)));

/** Today's one sentence: what there is to do, without repeating the list below it; null when the next thing says it all. */
export function todayLede(course: CourseView): string | null {
  const n = course.today.reviews.length;
  const next = course.today.next;
  const reviews = n === 0 ? "" : n === 1 ? "one review" : n + " reviews";
  if (next === null) return n === 0 ? "Nothing is waiting. Pick a track to go on." : "Start with " + reviews + ".";
  if (n === 0 || (next.kind === "review" && n === 1)) return null;
  const first = next.kind === "review" ? "One review first" : next.kind === "problem" ? "One problem next" : "One idea next";
  const rest = next.kind === "review" ? n - 1 : n;
  return rest <= 0 ? first + "." : first + ", then " + (rest === 1 ? "one review" : rest + " reviews") + ".";
}

/** A reason from the server as one sentence. */
export const sentence = (s: string): string => (/[.!?]$/.test(s.trim()) ? s.trim() : s.trim() + ".");

/** The summary without the gist it may begin with, so Short adds to One line and never repeats it. */
export function summaryAfterGist(gist: string, summary: string): string {
  const g = gist.trim();
  const s = summary.trim();
  return g !== "" && s.startsWith(g) ? s.slice(g.length).trim() : s;
}

/** The label of the next thing's one button. */
export function nextAction(next: NextThing): string {
  return next.kind === "review" ? "Review it" : next.kind === "problem" ? "Try the problem" : "Start";
}

export function nextRoute(next: NextThing): Route {
  return next.kind === "problem" ? { kind: "problem", id: next.id } : { kind: "concept", id: next.id };
}

/** A track's line under its name: how far, in numbers. */
export function trackWords(t: { readonly group: string; readonly concepts: number; readonly mastered: number; readonly progress: number }): string {
  if (t.group === "fun") return percent(t.progress) + "% of the problems done";
  if (t.concepts === 0) return "No ideas yet";
  return t.mastered + " of " + t.concepts + " learned";
}

export const GAME_WORDS: Readonly<Record<GameBody["form"], string>> = {
  "what-does-this-need": "What does it need?",
  "match-statement-to-name": "Match each statement to its name",
  "spot-the-wrong-step": "Spot the wrong step",
  "daily-puzzle": "Puzzle of the day",
  "olympiad-of-the-week": "Problem of the week",
};

export function verdictWords(reply: AnswerReply): string {
  const why = reply.why ? " " + reply.why : "";
  if (reply.verdict === "right") return "Right." + why;
  if (reply.verdict === "wrong") return "Not yet." + why;
  return "This answer cannot be checked here." + why;
}

export function hintsLeft(count: number, shown: number): string {
  const left = count - shown;
  return left <= 0 ? "no more" : left === 1 ? "1 left" : left + " left";
}

/** The problem whose button the concept offers: the first not done, else none. */
export function practiseTarget(c: ConceptBody): { id: string; title: string } | null {
  return c.problems.find((p) => !p.done) ?? null;
}

/** The answer kinds the page can send for checking. */
export function answerInput(p: ProblemBody): "number" | "choice" | "expression" | "none" {
  const k = p.answer.kind;
  if (k === "choice" && (p.answer.options?.length ?? 0) > 0) return "choice";
  if (k === "number") return "number";
  // karta names an expression answer "expr" (karta types.ts Answer).
  if (k === "expr") return "expression";
  return "none";
}

// ---- the map model: every level as a few nodes and lines -----------------------------------------

export interface MapNode {
  readonly id: string;
  readonly title: string;
  /** The one line its card shows. */
  readonly gist: string;
  readonly state: "learned" | "due" | "now" | "";
  /** Where its card's "More" goes; null for the node the level is about (More opens it to read). */
  readonly route: Route | null;
  /** Opened in its own first view, not in Map: a fun track has no Map (a box for each contest-year would not start high). */
  readonly ownView?: true;
}

/** One band of the map, top to bottom: a heading and its nodes in order. */
export interface MapBand {
  readonly label: string;
  readonly ids: readonly string[];
}

export interface MapModel {
  readonly nodes: readonly MapNode[];
  /** Lines: from is learned, or comes, before to. */
  readonly edges: readonly (readonly [from: string, to: string])[];
  readonly bands: readonly MapBand[];
  /** The node whose card shows first. */
  readonly focus: string | null;
}

type TrackBody = NonNullable<TrackView["track"]>;
type UnitBody = TrackBody["units"][number];

const unitGist = (u: UnitBody): string =>
  [u.concepts.length === 1 ? "1 idea" : u.concepts.length + " ideas", u.count === 0 ? "" : u.count === 1 ? "1 problem" : u.count + " problems"].filter((x) => x).join(" · ");

function unitState(u: UnitBody, now: number, isNow: boolean): MapNode["state"] {
  if (u.concepts.some((c) => stateClass(c.mastery, now) === "due")) return "due";
  if (u.concepts.length > 0 && u.concepts.every((c) => c.mastery.state === "mastered")) return "learned";
  return isNow ? "now" : "";
}

/** The unit a learner is at: the first with a concept not yet known. */
function currentUnit(t: TrackBody): number {
  const i = t.units.findIndex((u) => u.concepts.some((c) => c.mastery.state !== "mastered"));
  return i < 0 ? 0 : i;
}

/** A track as a map, started high: its units as a few big nodes in order, tap one to go in. */
export function mapOfUnits(t: TrackBody, now: number, label = ""): MapModel {
  const at = currentUnit(t);
  const nodes = t.units.map((u, i): MapNode => ({
    id: u.id, title: u.title, gist: unitGist(u), state: unitState(u, now, i === at), route: { kind: "track", id: t.id, unit: i },
  }));
  return {
    nodes,
    edges: nodes.slice(1).map((n, i) => [nodes[i]!.id, n.id] as const),
    bands: [{ label, ids: nodes.map((n) => n.id) }],
    focus: nodes[at]?.id ?? null,
  };
}

/** One unit as a map: the unit before above, its ideas in order, the unit after below. */
export function mapOfUnit(t: TrackBody, index: number, now: number): MapModel {
  const u = t.units[index];
  if (u === undefined) return mapOfUnits(t, now);
  const side = (i: number): MapNode | null => {
    const o = t.units[i];
    return o === undefined ? null : { id: o.id, title: o.title, gist: unitGist(o), state: unitState(o, now, false), route: { kind: "track", id: t.id, unit: i } };
  };
  const before = side(index - 1);
  const after = side(index + 1);
  let focus: string | null = null;
  const ideas = u.concepts.map((c): MapNode => {
    const s = stateClass(c.mastery, now);
    const isNow = focus === null && c.mastery.state !== "mastered";
    if (isNow) focus = c.id;
    return { id: c.id, title: c.title, gist: c.gist, state: isNow && s === "" ? "now" : s, route: { kind: "concept", id: c.id } };
  });
  const edges: [string, string][] = ideas.slice(1).map((n, i) => [ideas[i]!.id, n.id]);
  if (before && ideas[0]) edges.unshift([before.id, ideas[0].id]);
  if (after && ideas.length > 0) edges.push([ideas[ideas.length - 1]!.id, after.id]);
  const bands: MapBand[] = [];
  if (before) bands.push({ label: "Before", ids: [before.id] });
  bands.push({ label: "Unit " + (index + 1) + " of " + t.units.length + ": " + u.title, ids: ideas.map((n) => n.id) });
  if (after) bands.push({ label: "After", ids: [after.id] });
  return { nodes: [...(before ? [before] : []), ...ideas, ...(after ? [after] : [])], edges, bands, focus: focus ?? ideas[0]?.id ?? null };
}

const GROUP_LABEL: Readonly<Record<string, string>> = { relearn: "Relearn", new: "New", fun: "For fun" };

/**
 * The whole course as a map, started high: its tracks as a few big nodes, banded by group; with
 * one track only, that track's units (a map of one node would lead nowhere). Never every concept.
 */
export function mapOfCourse(course: CourseView, only: TrackBody | null, now: number): MapModel {
  if (course.tracks.length === 1 && only !== null && only.id === course.tracks[0]!.id && only.group !== "fun") return mapOfUnits(only, now);
  const nodes = course.tracks.map((t): MapNode => ({
    id: t.id, title: t.name, gist: trackWords(t), state: t.progress >= 1 ? "learned" : course.today.next?.track === t.id ? "now" : "", route: { kind: "track", id: t.id },
    ...(t.group === "fun" ? { ownView: true as const } : {}),
  }));
  const bands = (["relearn", "new", "fun"] as const)
    .map((g) => ({ label: GROUP_LABEL[g]!, ids: course.tracks.filter((t) => t.group === g).map((t) => t.id) }))
    .filter((b) => b.ids.length > 0);
  return { nodes, edges: [], bands, focus: nodes.find((n) => n.state === "now")?.id ?? nodes[0]?.id ?? null };
}

/** One concept as a map: what it needs above, it in the middle, what it opens below. */
export function mapOfConcept(c: ConceptBody, now: number): MapModel {
  const side = (list: readonly { id: string; title: string }[], words: string): MapNode[] =>
    list.filter((n) => n.id !== c.id).map((n) => ({ id: n.id, title: n.title, gist: words, state: "", route: { kind: "concept", id: n.id } }));
  const needs = side(c.needs, "Needed before " + c.title + ".");
  const opens = side(c.opens, "Opens after " + c.title + ".").filter((o) => !needs.some((n) => n.id === o.id));
  const here: MapNode = { id: c.id, title: c.title, gist: c.gist, state: stateClass(c.mastery, now) || "now", route: null };
  const bands: MapBand[] = [];
  if (needs.length > 0) bands.push({ label: "Needs first", ids: needs.map((n) => n.id) });
  bands.push({ label: "This idea", ids: [c.id] });
  if (opens.length > 0) bands.push({ label: "Opens next", ids: opens.map((n) => n.id) });
  return {
    nodes: [...needs, here, ...opens],
    edges: [...needs.map((n) => [n.id, c.id] as const), ...opens.map((o) => [c.id, o.id] as const)],
    bands,
    focus: c.id,
  };
}

export interface Placed {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface MapFit {
  readonly nodes: readonly Placed[];
  readonly labels: readonly { readonly text: string; readonly y: number }[];
  readonly nodeW: number;
  readonly nodeH: number;
  readonly width: number;
  readonly height: number;
}

export interface FitSize {
  readonly minW: number;
  readonly maxW: number;
  readonly nodeH: number;
  readonly gap: number;
  readonly pad: number;
  readonly labelH: number;
}

export const FIT_SIZE: FitSize = { minW: 136, maxW: 240, nodeH: 76, gap: 14, pad: 14, labelH: 30 };

/**
 * Places a map's bands top to bottom inside a width, so it always fits: as many nodes a row as
 * fit at their least width, every node as wide as the row allows (up to maxW), each row centred.
 * Nothing is ever placed past the width; a long band wraps onto more rows.
 */
export function fitMap(model: MapModel, width: number, size: FitSize = FIT_SIZE): MapFit {
  const inner = Math.max(size.minW, width - 2 * size.pad);
  const longest = Math.max(1, ...model.bands.map((b) => b.ids.length));
  const perRow = Math.max(1, Math.min(longest, Math.floor((inner + size.gap) / (size.minW + size.gap))));
  const nodeW = Math.min(size.maxW, Math.floor((inner - (perRow - 1) * size.gap) / perRow));
  const nodes: Placed[] = [];
  const labels: { text: string; y: number }[] = [];
  let y = size.pad;
  for (const band of model.bands) {
    if (band.label !== "") {
      labels.push({ text: band.label, y });
      y += size.labelH;
    }
    for (let i = 0; i < band.ids.length; i += perRow) {
      const row = band.ids.slice(i, i + perRow);
      const rowW = row.length * nodeW + (row.length - 1) * size.gap;
      const x0 = size.pad + Math.max(0, (inner - rowW) / 2);
      row.forEach((id, j) => nodes.push({ id, x: Math.round(x0 + j * (nodeW + size.gap)), y }));
      y += size.nodeH + size.gap;
    }
    y += size.gap;
  }
  return { nodes, labels, nodeW, nodeH: size.nodeH, width: Math.max(width, inner + 2 * size.pad), height: Math.max(0, y - 2 * size.gap + size.pad) };
}

/** A line between two placed boxes: down from bottom to top across rows, else side to side. */
export function linePath(a: Placed, b: Placed, w: number, h: number): string {
  if (Math.abs(a.y - b.y) < 1) {
    const [x1, x2] = b.x >= a.x ? [a.x + w, b.x] : [a.x, b.x + w];
    const y = a.y + h / 2;
    return "M" + x1 + " " + y + " L" + x2 + " " + y;
  }
  const down = b.y > a.y;
  const x1 = a.x + w / 2;
  const y1 = down ? a.y + h : a.y;
  const x2 = b.x + w / 2;
  const y2 = down ? b.y : b.y + h;
  const mid = (y1 + y2) / 2;
  return "M" + x1 + " " + y1 + " C" + x1 + " " + mid + " " + x2 + " " + mid + " " + x2 + " " + y2;
}


// ---- the levels as views draw them, and which views each level offers ----------------------------

/** One level of the course, as the server sent it. A concept carries its track (read once, cached) for Walk and Surprise. */
export type Screen =
  | { readonly kind: "today"; readonly course: CourseView; readonly only: TrackBody | null }
  | { readonly kind: "track"; readonly track: TrackBody; readonly unit: number | null }
  | { readonly kind: "concept"; readonly concept: ConceptBody; readonly trackName: string | null; readonly track: TrackBody | null };

/** The map model of a screen: what the Map view draws. Always a few nodes: never every concept at once. */
export function modelOf(s: Screen, now: number): MapModel {
  if (s.kind === "today") return mapOfCourse(s.course, s.only, now);
  if (s.kind === "track") return s.unit === null ? mapOfUnits(s.track, now) : mapOfUnit(s.track, s.unit, now);
  return mapOfConcept(s.concept, now);
}

/** One stop of a track's path: an idea, in the order the track teaches it. */
export interface Stop {
  readonly id: string;
  readonly title: string;
  readonly gist: string;
  readonly state: "learned" | "due" | "";
  /** Its unit, 0-based, and where in that unit it stands. */
  readonly unit: number;
  readonly inUnit: number;
  readonly unitSize: number;
  /** The title is only the book's number ("Theorem 8.2"): not offered as a surprise. */
  readonly numbered?: boolean;
}

/** Every idea of a track as one path, unit after unit. */
export function stopsOf(t: TrackBody, now: number): Stop[] {
  return t.units.flatMap((u, unit) => u.concepts.map((c, inUnit): Stop => ({ id: c.id, title: c.title, gist: c.gist, state: stateClass(c.mastery, now), unit, inUnit, unitSize: u.concepts.length, ...(c.numbered === true ? { numbered: true } : {}) })));
}

/** Where a walk starts on a track: the unit asked for, else the first idea not yet known. */
export function walkStart(stops: readonly Stop[], t: TrackBody, unit: number | null): number {
  if (stops.length === 0) return -1;
  if (unit !== null) {
    const i = stops.findIndex((s) => s.unit === unit);
    if (i >= 0) return i;
  }
  const known = new Set(t.units.flatMap((u) => u.concepts.filter((c) => c.mastery.state === "mastered").map((c) => c.id)));
  const i = stops.findIndex((s) => !known.has(s.id));
  return i < 0 ? 0 : i;
}

/** Another stop than the one in hand, picked by rand (0 to 1); -1 when there is no other. */
export function otherStop(count: number, here: number, rand: number): number {
  if (count < 2) return -1;
  const k = Math.min(count - 2, Math.floor(Math.max(0, rand) * (count - 1)));
  return k >= here && here >= 0 ? k + 1 : k;
}

/** A concept's neighbours, each once, never itself: what "A related idea" picks from. */
export function relatedOf(c: ConceptBody): { id: string; title: string }[] {
  const seen = new Set([c.id]);
  return [...c.needs, ...c.opens].filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)));
}

/**
 * The views a level offers, in menu order. A view is listed only when it shows something the
 * others do not: a map of one node, a walk of one stop or a shelf of two cards is left out.
 */
export function viewsFor(s: Screen, now: number): ViewId[] {
  const out: ViewId[] = ["learn"];
  if (s.kind === "today") {
    if (s.course.ready && modelOf(s, now).nodes.length >= 2) out.push("atlas");
    return out;
  }
  if (s.kind === "track") {
    // A fun track's problems a second way, by the ideas they use, when the course grouped them so.
    // A fun track teaches no idea: its views are its two groupings. A map of hundreds of contest-year boxes would not start high.
    if (s.track.group === "fun") {
      if ((s.track.topics?.length ?? 0) > 0) out.push("topics");
      return out;
    }
    if (modelOf(s, now).nodes.length >= 2) out.push("atlas");
    const stops = stopsOf(s.track, now).length;
    if (stops >= 2) out.push("walk");
    if (stops >= 3) out.push("wild");
    return out;
  }
  const c = s.concept;
  if (relatedOf(c).length > 0 || c.books.length >= 2) out.push("atlas");
  const stops = s.track ? stopsOf(s.track, now) : [];
  const here = stops.some((x) => x.id === c.id);
  if (here && stops.length >= 2) out.push("walk");
  if (here && stops.length >= 3) out.push("wild");
  return out;
}

/** The view a level is drawn in: the chosen one when the level offers it, else Learn. */
export const shownView = (chosen: ViewId, offered: readonly ViewId[]): ViewId => (offered.includes(chosen) ? chosen : "learn");

/** How many problem rows a long list shows at first, and adds with each "Show more". */
export const PROBLEM_PAGE = 50;

/** A run of rows under one set's name ("Big Olympiad 1950"), each row titled without it; label null: whole titles. */
export interface RowGroup<T> {
  readonly label: string | null;
  readonly rows: { readonly item: T; readonly title: string }[];
}

/**
 * The rows a long list of problems shows: those whose title holds the query (any case), at most limit of them, in
 * order, grouped under their set's name when two problems or more share it ("Big Olympiad 1950 · Problem 3" is
 * "Problem 3" under "Big Olympiad 1950"), so no row repeats the set's name. matched counts every row that matches.
 */
export function problemGroups<T extends { readonly title: string }>(items: readonly T[], query: string, limit: number): { groups: RowGroup<T>[]; matched: number } {
  const q = query.trim().toLowerCase();
  const hits = q === "" ? items : items.filter((p) => p.title.toLowerCase().includes(q));
  const prefixOf = (t: string): string | null => {
    const i = t.lastIndexOf(" · ");
    return i <= 0 ? null : t.slice(0, i);
  };
  const counts = new Map<string, number>();
  for (const p of items) {
    const k = prefixOf(p.title);
    if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const groups: RowGroup<T>[] = [];
  for (const item of hits.slice(0, Math.max(0, limit))) {
    const k = prefixOf(item.title);
    const label = k !== null && (counts.get(k) ?? 0) > 1 ? k : null;
    const title = label === null ? item.title : item.title.slice(label.length + 3);
    const last = groups.at(-1);
    if (last !== undefined && last.label === label) last.rows.push({ item, title });
    else groups.push({ label, rows: [{ item, title }] });
  }
  return { groups, matched: hits.length };
}
