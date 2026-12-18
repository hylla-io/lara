/**
 * The course: one page, the level in the hash (course-data.ts). Today (the one next thing,
 * reviews, tracks) leads to a track, a concept, a problem or a game; the trail goes back up.
 * Each level is read once; its views (content-views.ts) draw that same answer, chosen in the
 * shell's "View" slot and remembered. Nothing on the page is a control that does nothing: the
 * tutor is asked whether it is on before any page offers to ask it.
 */
import { CONTENT_VIEWS, type Screen, viewById, type ViewContext } from "./content-views.ts";
import {
  API_TUTOR, asConcept, asCourse, asGame, asProblem, asTrack, COURSE_PAGE, failureWords, GAME_WORDS, parseRoute, parseView, type Route, routeHash, routePath, sentence,
  VIEW_KEY, type ViewId,
} from "./course-data.ts";
import { asTutorState } from "./tutor-data.ts";
import { drawGame, drawProblem } from "./course-work.ts";
import { type Answer, announce, el, getJson, must } from "./dom.ts";
import { mountShell, type TrailStep } from "./shell.ts";

const shell = mountShell({ place: "course", trail: [{ label: "Course" }] });
const main = must<HTMLElement>("#course");
const scroller = must<HTMLElement>("#main");

// ---- reading, once per level ---------------------------------------------------------------------

const cache = new Map<string, Promise<Answer>>();
const get = (path: string): Promise<Answer> => {
  let a = cache.get(path);
  if (!a) {
    a = getJson(path);
    cache.set(path, a);
    // A failed read is not kept, so "Ask again" asks again.
    void a.then((x) => {
      if (x.status === null || x.status >= 500) cache.delete(path);
    });
  }
  return a;
};

let view: ViewId = (() => {
  try {
    return parseView(localStorage.getItem(VIEW_KEY));
  } catch {
    return "read";
  }
})();

/** Whether the tutor can be asked: read once, before any level is drawn. */
const tutorOn: Promise<boolean> = getJson(API_TUTOR).then((a) => (a.status === 200 ? (asTutorState(a.body)?.on ?? false) : false));
let tutorIsOn = false;

const pickView = (id: ViewId): void => {
  view = parseView(id);
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // kept for this visit only
  }
  if (current) paint(current);
  announce(view === "map" ? "Shown as a map." : "Shown for reading.");
};

const ctx: ViewContext = {
  now: Date.now(),
  say: announce,
  changed: () => cache.clear(),
  get tutorOn() {
    return tutorIsOn;
  },
  useView: (id) => {
    pickView(id);
    main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  },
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

/** The calm page for a level the course cannot show yet: one sentence, nothing to press. */
const calm = (reason: string | null): Drawn => ({
  nodes: [el("div", { class: "head" }, [el("h1", { text: "Course", attrs: { tabindex: "-1" } }), el("p", { class: "lede", text: sentence(reason ?? "The course is still being built from your books") })])],
  trail: [{ label: "Course" }],
  title: "Course",
  screen: null,
});

/** The game after this one of the same kind, so a game leads on; null when it is the only one. */
async function anotherGame(id: string): Promise<string | null> {
  const c = asCourse((await get(routePath({ kind: "today" }))).body);
  const g = c?.games.find((x) => x.id === id);
  if (!c || !g) return null;
  const same = c.games.filter((x) => x.form === g.form);
  const next = same[(same.indexOf(g) + 1) % same.length];
  return next && next.id !== id ? next.id : null;
}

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
      const trail: TrailStep[] = unit === null ? [HOME, { label: t.track.name }] : [HOME, { label: t.track.name, href: at({ kind: "track", id: t.track.id }) }, { label: "Unit " + (unit + 1) }];
      return { nodes: [], trail, title: t.track.name, screen: { kind: "track", track: t.track, unit } };
    }
    case "concept": {
      const [a, names] = await Promise.all([get(routePath(r)), courseTracks()]);
      const c = a.status === 200 ? asConcept(a.body) : null;
      if (!c) return failure(a, "concept");
      if (!c.concept) return calm(c.reason);
      const tr = c.concept.track;
      const name = tr ? (names.get(tr.id) ?? null) : null;
      const trail: TrailStep[] = [HOME];
      if (tr && name) trail.push({ label: name, href: at({ kind: "track", id: tr.id }) });
      trail.push({ label: c.concept.title });
      return { nodes: [], trail, title: c.concept.title, screen: { kind: "concept", concept: c.concept, trackName: name } };
    }
    case "problem": {
      const a = await get(routePath(r));
      const p = a.status === 200 ? asProblem(a.body) : null;
      if (!p) return failure(a, "problem");
      if (!p.problem) return calm(p.reason);
      const first = p.problem.concepts[0];
      const trail: TrailStep[] = [HOME];
      if (first) trail.push({ label: first.title, href: at({ kind: "concept", id: first.id }) });
      trail.push({ label: "Problem" });
      return { nodes: drawProblem(p.problem, ctx), trail, title: "Problem", screen: null };
    }
    case "game": {
      const a = await get(routePath(r));
      const g = a.status === 200 ? asGame(a.body) : null;
      if (!g) return failure(a, "game");
      if (!g.game) return calm(g.reason);
      const another = await anotherGame(g.game.id);
      return { nodes: drawGame(g.game, ctx, another), trail: [HOME, { label: GAME_WORDS[g.game.form] }], title: GAME_WORDS[g.game.form], screen: null };
    }
  }
}

// ---- drawing -------------------------------------------------------------------------------------

let shown = 0;
let current: Drawn | null = null;

function paint(d: Drawn): void {
  const nodes = d.screen ? viewById(view).draw(d.screen, { ...ctx, now: Date.now() }) : d.nodes;
  main.classList.toggle("wide", d.screen !== null && (view === "map" || d.screen.kind === "today"));
  main.replaceChildren(...nodes);
  shell.views(
    d.screen
      ? {
          items: CONTENT_VIEWS.map((v) => ({ id: v.id, label: v.label })),
          current: view,
          pick: (id) => pickView(parseView(id)),
        }
      : null,
  );
}

async function show(): Promise<void> {
  const route = parseRoute(location.hash);
  if (route.kind === "today" && route.map) {
    view = "map";
    try {
      localStorage.setItem(VIEW_KEY, "map");
    } catch {
      // kept for this visit only
    }
  }
  const mine = ++shown;
  const slow = setTimeout(() => {
    if (mine === shown) main.setAttribute("aria-busy", "true");
  }, 150);
  tutorIsOn = await tutorOn;
  const d = await read(route);
  clearTimeout(slow);
  if (mine !== shown) return;
  main.removeAttribute("aria-busy");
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
