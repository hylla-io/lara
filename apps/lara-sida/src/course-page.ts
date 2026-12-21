/**
 * The course: one page, the level in the hash (course-data.ts). Today (the one next thing,
 * reviews, tracks) leads to a track, a concept, a problem or a game; the trail goes back up.
 * Each level is read once; its views (content-views.ts) draw that same answer, chosen in the
 * shell's "View" slot and remembered. Nothing on the page is a control that does nothing: the
 * tutor is asked whether it is on before any page offers to ask it.
 */
import { buildingNext, type Screen, viewById, type ViewContext } from "./content-views.ts";
import {
  API_TUTOR, asConcept, asCourse, asGame, asProblem, asTrack, COURSE_PAGE, failureWords, GAME_WORDS, hashView, hashWithView, parseRoute, parseView, type Route, routeHash, routePath,
  sentence, shownView, viewKeyOf, viewKind, viewLabel, type ViewId, viewsFor,
} from "./course-data.ts";
import { asTutorState } from "./tutor-data.ts";
import { problemTail } from "./course-work.ts";
import { drawGame, drawProblem } from "./course-work.ts";
import { type Answer, announce, el, getJson, must } from "./dom.ts";
import { createReads } from "./fresh-reads.ts";
import { mountShell, type TrailStep } from "./shell.ts";

const shell = mountShell({ place: "course", trail: [{ label: "Course" }] });
const main = must<HTMLElement>("#course");
const scroller = must<HTMLElement>("#main");

// ---- reading, once per level ---------------------------------------------------------------------

const cache = new Map<string, Promise<Answer>>();
/** A level asked for before an answer or a grade was kept is asked for again, so it is shown with it (fresh-reads.ts). */
const reads = createReads();
const get = (path: string): Promise<Answer> => {
  let a = cache.get(path);
  if (!a) {
    a = reads.fresh(() => getJson(path));
    cache.set(path, a);
    // A failed read is not kept, so "Ask again" asks again.
    void a.then((x) => {
      if (x.status === null || x.status >= 500) cache.delete(path);
    });
  }
  return a;
};

/** The view the person chose: kept on this device, and named in the address so a link opens it. */
// One for each kind of level: a view chosen on a concept is not forced on a track.
const views = new Map<string, ViewId>();
const viewOf = (kind: string): ViewId => {
  const had = views.get(kind);
  if (had !== undefined) return had;
  let v: ViewId = "learn";
  try {
    v = parseView(localStorage.getItem(viewKeyOf(kind)));
  } catch {
    // none kept
  }
  views.set(kind, v);
  return v;
};
const keepView = (kind: string, id: ViewId): void => {
  views.set(kind, id);
  try {
    localStorage.setItem(viewKeyOf(kind), id);
  } catch {
    // kept for this visit only
  }
};
/** The kind of level shown now, whose view a pick changes. */
let kindNow = "today";

/** Whether the tutor can be asked: read once, before any level is drawn. */
const tutorOn: Promise<boolean> = getJson(API_TUTOR).then((a) => (a.status === 200 ? (asTutorState(a.body)?.on ?? false) : false));
let tutorIsOn = false;

const pickView = (id: ViewId): void => {
  const v = parseView(id);
  keepView(kindNow, v);
  if (current) paint(current);
  announce("Shown as " + viewLabel(v, current?.screen ?? null) + ".");
};

const ctx: ViewContext = {
  now: Date.now(),
  say: announce,
  changed: () => {
    reads.wrote();
    cache.clear();
  },
  get tutorOn() {
    return tutorIsOn;
  },
  useView: (id) => {
    pickView(id);
    main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  },
  random: Math.random,
};

// ---- the levels ----------------------------------------------------------------------------------

const HOME: TrailStep = { label: "Course", href: COURSE_PAGE + "#/" };
const at = (r: Route): string => COURSE_PAGE + routeHash(r);

type Drawn = { nodes: readonly Node[]; trail: readonly TrailStep[]; title: string; screen: Screen | null };

function notice(words: string, retry: boolean): Node[] {
  const p = el("p", { text: words });
  const box = el("div", { class: "note bad sect", attrs: { role: "alert" } }, [el("div", {}, [p])]);
  if (retry) {
    const b = el("button", { class: "btn", text: "Ask again", attrs: { type: "button" } });
    b.addEventListener("click", () => void show());
    box.firstElementChild!.append(b);
  } else box.firstElementChild!.append(el("a", { class: "btn", text: "Back to today", attrs: { href: "#/" } }));
  return [el("div", { class: "head" }, [el("h1", { text: "Course", attrs: { tabindex: "-1" } })]), box];
}

const failure = (a: Answer, what: string): Drawn => ({ nodes: notice(failureWords(a.status, what), a.status !== 404), trail: [HOME, { label: "Not found" }], title: "Course", screen: null });

/** The calm page for a level the course cannot show yet: one sentence, and the one way on from it. */
const calm = (reason: string | null): Drawn => ({
  nodes: [el("div", { class: "head" }, [el("h1", { text: "Course", attrs: { tabindex: "-1" } }), el("p", { class: "lede", text: sentence(reason ?? "The course is still being built from your books") })]), buildingNext()],
  trail: [{ label: "Course" }],
  title: "Course",
  screen: null,
});

async function courseTracks(): Promise<Map<string, string>> {
  const c = asCourse((await get(routePath({ kind: "today" }))).body);
  return new Map((c?.tracks ?? []).map((t) => [t.id, t.name]));
}

async function read(r: Route): Promise<Drawn> {
  switch (r.kind) {
    case "today": {
      const a = await get(routePath(r));
      const course = a.status === 200 ? asCourse(a.body) : null;
      if (!course) return failure(a, "course");
      if (!course.ready) return calm(course.reason);
      // With one track the map starts at its units, so that one track is read too.
      const one = course.tracks.length === 1 ? course.tracks[0]! : null;
      const t = one ? await get(routePath({ kind: "track", id: one.id })) : null;
      const only = t && t.status === 200 ? (asTrack(t.body)?.track ?? null) : null;
      return { nodes: [], trail: [{ label: "Course" }], title: "Today", screen: { kind: "today", course, only } };
    }
    case "track": {
      const a = await get(routePath(r));
      const t = a.status === 200 ? asTrack(a.body) : null;
      if (!t) return failure(a, "track");
      if (!t.track) return calm(t.reason);
      const unit = r.unit !== undefined && r.unit < t.track.units.length ? r.unit : null;
      // A contest's or a book's unit is named by its title ("IMO 1976"), as its row says; a teaching unit by its number.
      const u = unit === null ? null : t.track.units[unit]!;
      const unitLabel = u === null ? "" : u.group !== undefined ? u.title : "Unit " + (unit! + 1);
      const trail: TrailStep[] = unit === null ? [HOME, { label: t.track.name }] : [HOME, { label: t.track.name, href: at({ kind: "track", id: t.track.id }) }, { label: unitLabel }];
      return { nodes: [], trail, title: t.track.name, screen: { kind: "track", track: t.track, unit } };
    }
    case "concept": {
      const [a, names] = await Promise.all([get(routePath(r)), courseTracks()]);
      const c = a.status === 200 ? asConcept(a.body) : null;
      if (!c) return failure(a, "concept");
      if (!c.concept) return calm(c.reason);
      const tr = c.concept.track;
      const name = tr ? (names.get(tr.id) ?? null) : null;
      // Its track, for Walk and Surprise: read once and kept, like every level.
      const ta = tr ? await get(routePath({ kind: "track", id: tr.id })) : null;
      const track = ta && ta.status === 200 ? (asTrack(ta.body)?.track ?? null) : null;
      const trail: TrailStep[] = [HOME];
      if (tr && name) trail.push({ label: name, href: at({ kind: "track", id: tr.id }) });
      trail.push({ label: c.concept.title });
      return { nodes: [], trail, title: c.concept.title, screen: { kind: "concept", concept: c.concept, trackName: name, track } };
    }
    case "problem": {
      const a = await get(routePath(r));
      const p = a.status === 200 ? asProblem(a.body) : null;
      if (!p) return failure(a, "problem");
      if (!p.problem) return calm(p.reason);
      const first = p.problem.concepts[0];
      const trail: TrailStep[] = [HOME];
      const pl = p.problem.place;
      // A set problem is found by its contest and year, so its trail is its track and unit: "Olympiad problems › IMO 1990 › Problem 6".
      if (pl !== undefined) {
        trail.push({ label: pl.trackName, href: at({ kind: "track", id: pl.track }) }, { label: pl.unitTitle, href: at({ kind: "track", id: pl.track, unit: pl.unit }) });
        trail.push({ label: problemTail(p.problem.title, pl.unitTitle) });
      } else {
        if (first) trail.push({ label: first.title, href: at({ kind: "concept", id: first.id }) });
        trail.push({ label: "Problem" });
      }
      return { nodes: drawProblem(p.problem, ctx), trail, title: pl !== undefined ? p.problem.title : "Problem", screen: null };
    }
    case "game": {
      const a = await get(routePath(r));
      const g = a.status === 200 ? asGame(a.body) : null;
      if (!g) return failure(a, "game");
      if (!g.game) return calm(g.reason);
      // The server names the next game of the same kind, so a game leads on without the list of every game.
      return { nodes: drawGame(g.game, ctx, typeof g.next === "string" ? g.next : null), trail: [HOME, { label: GAME_WORDS[g.game.form] }], title: GAME_WORDS[g.game.form], screen: null };
    }
  }
}

// ---- drawing -------------------------------------------------------------------------------------

let shown = 0;
let current: Drawn | null = null;

function paint(d: Drawn): void {
  const now = Date.now();
  const offered = d.screen ? viewsFor(d.screen, now) : [];
  if (d.screen) kindNow = viewKind(d.screen);
  const shown = shownView(d.screen ? viewOf(viewKind(d.screen)) : "learn", offered);
  const nodes = d.screen ? viewById(shown).draw(d.screen, { ...ctx, now }) : d.nodes;
  main.classList.toggle("wide", d.screen !== null && (shown === "atlas" || d.screen.kind === "today"));
  main.dataset.view = d.screen ? shown : "";
  main.replaceChildren(...nodes);
  // The address names the view shown, so the link opens it again; the level's history is kept.
  if (d.screen) history.replaceState(history.state, "", hashWithView(parseRoute(location.hash), shown));
  shell.views(
    d.screen
      ? {
          items: offered.map((id) => ({ id, label: viewLabel(id, d.screen) })),
          current: shown,
          pick: (id) => pickView(parseView(id)),
        }
      : null,
  );
}

async function show(): Promise<void> {
  const route = parseRoute(location.hash);
  // A link's view wins and is kept; "#/map", the old address of the map, is the course in Map.
  const named = route.kind === "today" && route.map ? "atlas" : hashView(location.hash);
  const mine = ++shown;
  const slow = setTimeout(() => {
    if (mine === shown) main.setAttribute("aria-busy", "true");
  }, 150);
  tutorIsOn = await tutorOn;
  const d = await read(route);
  clearTimeout(slow);
  if (mine !== shown) return;
  main.removeAttribute("aria-busy");
  // Kept for the kind of level it is, known once it is read: a fun track is its own kind.
  // A view the level does not offer (an old Map link to a fun track) is not kept: the level opens in its own.
  if (named !== null && (d.screen === null || viewsFor(d.screen, Date.now()).includes(named))) keepView(d.screen ? viewKind(d.screen) : route.kind, named);
  current = d;
  shell.trail(d.trail);
  document.title = d.title + " · Lära";
  paint(d);
  if (mine > 1) {
    scroller.scrollTop = 0;
    main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }
}

// Only a level's hash moves the page; the skip link's "#main" does not.
addEventListener("hashchange", () => {
  if (location.hash === "" || location.hash.startsWith("#/")) void show();
});
void show();
