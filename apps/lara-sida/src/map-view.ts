/**
 * The concept map: the graph from GET /api/graph laid out in layers by prerequisite depth, each
 * concept a button that opens it, mastered ones and the frontier from GET /api/next marked by
 * shape and words. The map pans by drag and by scroll. A list of the same concepts in study
 * order is the other way to see it, for the keyboard and for a screen reader.
 */
import { el, getJson, must, ok, reducedMotion } from "./dom.ts";
import { type LayoutSize, layoutMap, mapSizeFor, studyOrderOf } from "./graph-layout.ts";
import { API_GRAPH, API_NEXT, conceptHref, type ConceptRef, EMPTY_GRAPH_NOTE, type MapGraph, mapFailure, needsText, parseGraphReply, parseNext } from "./map-data.ts";
import { createDragPan } from "./map-pan.ts";
import { initPlan } from "./plan-view.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const VIEW_KEY = "lara-map-view";

type State = "mastered" | "next" | "open";
const STATE_WORDS: Readonly<Record<State, string>> = { mastered: "✓ Mastered", next: "→ Next", open: "" };

function stateOf(id: string, graph: MapGraph, next: ReadonlySet<string>): State {
  return graph.mastered.has(id) ? "mastered" : next.has(id) ? "next" : "open";
}

function nodeButton(c: ConceptRef, state: State, at: { x: number; y: number }, size: LayoutSize): HTMLButtonElement {
  const parts: HTMLElement[] = [el("span", { class: "node-title", text: c.title })];
  if (c.one_line !== "") parts.push(el("span", { class: "node-line", text: c.one_line }));
  if (state !== "open") parts.push(el("span", { class: "node-state", text: STATE_WORDS[state] }));
  const b = el("button", { class: "node node-" + state, attrs: { type: "button", "data-id": c.id } }, parts);
  // The height is a floor, so text the person enlarged is never cut off.
  Object.assign(b.style, { left: at.x + "px", top: at.y + "px", width: size.nodeW + "px", minHeight: size.nodeH + "px" });
  b.addEventListener("click", () => location.assign(conceptHref(c.id)));
  return b;
}

export function initMap(): void {
  const note = must<HTMLElement>("#map-note");
  const legend = must<HTMLElement>("#map-legend");
  const region = must<HTMLElement>("#map-region");
  const canvas = must<HTMLElement>("#map-canvas");
  const listSection = must<HTMLElement>("#map-list");
  const list = must<HTMLOListElement>("#study-list");
  const showMap = must<HTMLButtonElement>("#show-map");
  const showList = must<HTMLButtonElement>("#show-list");
  const switcher = must<HTMLElement>("#map-switch");

  let asList = (() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "list";
    } catch {
      return false;
    }
  })();
  let hasGraph = false;

  function paintSwitch(): void {
    showMap.setAttribute("aria-pressed", String(!asList));
    showList.setAttribute("aria-pressed", String(asList));
    region.hidden = !hasGraph || asList;
    legend.hidden = !hasGraph || asList;
    listSection.hidden = !hasGraph || !asList;
  }
  const choose = (list: boolean): void => {
    asList = list;
    try {
      localStorage.setItem(VIEW_KEY, list ? "list" : "map");
    } catch {
      // The choice lasts until the page closes.
    }
    paintSwitch();
  };
  showMap.addEventListener("click", () => choose(false));
  showList.addEventListener("click", () => choose(true));

  // ---- panning: drag with a mouse or the Pencil; a finger and the wheel scroll natively ----
  const pan = createDragPan();
  const feed = (kind: "down" | "move" | "up" | "cancel") => (e: PointerEvent): void => {
    const step = pan.handle({ kind, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY });
    if (!step) return;
    if (!region.hasPointerCapture(e.pointerId)) region.setPointerCapture(e.pointerId);
    region.classList.add("panning");
    region.scrollBy(step.dx, step.dy);
  };
  region.addEventListener("pointerdown", feed("down"));
  region.addEventListener("pointermove", feed("move"));
  for (const [type, kind] of [["pointerup", "up"], ["pointercancel", "cancel"]] as const) {
    region.addEventListener(type, (e) => {
      feed(kind)(e);
      region.classList.remove("panning");
    });
  }
  // A drag ends with a click on the button under it; that click is not a press.
  region.addEventListener("click", (e) => {
    if (!pan.dragged()) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function draw(graph: MapGraph, next: ReadonlySet<string>): void {
    const ids = graph.concepts.map((c) => c.id);
    const byId = new Map(graph.concepts.map((c) => [c.id, c]));
    const fontPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const size = mapSizeFor(fontPx);
    const map = layoutMap(ids, graph.prereqs, size);
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", String(map.width));
    svg.setAttribute("height", String(map.height));
    for (const e of map.edges) {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", e.d);
      svg.append(p);
    }
    canvas.style.width = map.width + "px";
    canvas.style.height = map.height + "px";
    canvas.replaceChildren(svg, ...map.nodes.map((n) => nodeButton(byId.get(n.id)!, stateOf(n.id, graph, next), n, size)));

    list.replaceChildren(
      ...studyOrderOf(ids, graph.prereqs).map((id) => {
        const c = byId.get(id)!;
        const state = stateOf(id, graph, next);
        const parts: (Node | string)[] = [el("a", { text: c.title, attrs: { href: conceptHref(id) } })];
        if (c.one_line !== "") parts.push(": " + c.one_line);
        if (state !== "open") parts.push(" ", el("strong", { class: "state", text: state === "mastered" ? "(mastered)" : "(next)" }));
        parts.push(el("span", { class: "needs", text: needsText(id, graph.prereqs, (x) => byId.get(x)?.title ?? x) }));
        return el("li", {}, parts);
      }),
    );

    const first = canvas.querySelector<HTMLElement>(".node-next");
    if (first) first.scrollIntoView({ block: "center", inline: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  }

  async function load(): Promise<void> {
    const [graphAnswer, nextAnswer] = await Promise.all([getJson(API_GRAPH), getJson(API_NEXT)]);
    if (!ok(graphAnswer)) {
      note.textContent = mapFailure(graphAnswer.status, "map", graphAnswer.body);
      switcher.hidden = true;
      return paintSwitch();
    }
    const graph = parseGraphReply(graphAnswer.body);
    if (graph.concepts.length === 0) {
      note.textContent = EMPTY_GRAPH_NOTE;
      switcher.hidden = true;
      return paintSwitch();
    }
    const frontier: ConceptRef[] = ok(nextAnswer) ? parseNext(nextAnswer.body) : [];
    const notes = [graph.concepts.length + (graph.concepts.length === 1 ? " concept, " : " concepts, ") + graph.mastered.size + " mastered."];
    if (!ok(nextAnswer)) notes.push(nextAnswer.status === null || nextAnswer.status === 404 || nextAnswer.status === 503 ? "What to learn next is not known on this server." : mapFailure(nextAnswer.status, "map", nextAnswer.body));
    // One line speaks on load: the note's status line, with what to learn next in it.
    if (frontier.length > 0) notes.push("Next to learn: " + frontier.map((f) => f.title).join(", ") + ".");
    note.textContent = notes.join(" ");
    hasGraph = true;
    paintSwitch();
    draw(graph, new Set(frontier.map((f) => f.id)));
    initPlan(graph);
  }

  paintSwitch();
  void load();
}
