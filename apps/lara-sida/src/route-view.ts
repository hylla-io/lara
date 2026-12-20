/**
 * A line that says where something goes, with its route behind a closed "Where it goes" (route-words.ts): the
 * line names the model; OpenRouter and the companies that serve it open on request.
 */
import { el } from "./dom.ts";
import { routeApart } from "./route-words.ts";

/** The closed disclosure: a summary 44 points tall, reached by Tab, opened by Enter or Space. */
export function routeDetails(route: string): HTMLDetailsElement {
  return el("details", { class: "route" }, [el("summary", { text: "Where it goes" }), el("p", { class: "small muted", text: route })]);
}

/**
 * A live line and its disclosure: set() writes the line without its route, and the route into the disclosure after
 * it, hidden when the line names none. The caller places details right after the line.
 */
export function routeLine(line: HTMLElement): { readonly details: HTMLDetailsElement; set(text: string, route?: string | null): void } {
  const details = routeDetails("");
  const said = details.lastElementChild as HTMLElement;
  details.hidden = true;
  return {
    details,
    set(text, extra = null) {
      const a = routeApart(text);
      line.textContent = a.head;
      const route = a.route ?? extra;
      said.textContent = route ?? "";
      details.hidden = route === null || line.hidden;
      if (route === null) details.open = false;
    },
  };
}
