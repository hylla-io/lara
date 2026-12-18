/**
 * A small study plan on the map page: the person picks the concepts to reach, minutes per day
 * and days; POST /api/plan answers with sessions by day, shown as a list.
 */
import { el, must, ok, postJson } from "./dom.ts";
import { type MapGraph, mapFailure } from "./map-data.ts";
import { API_PLAN, notReachedText, parsePlan, planBody, planDayTitle, planItemText, planRequest } from "./plan-data.ts";

export function initPlan(graph: MapGraph): void {
  const section = must<HTMLElement>("#plan");
  const form = must<HTMLFormElement>("#plan-form");
  const goals = must<HTMLElement>("#plan-goals");
  const minutes = must<HTMLInputElement>("#plan-minutes");
  const days = must<HTMLInputElement>("#plan-days");
  const status = must<HTMLElement>("#plan-status");
  const out = must<HTMLElement>("#plan-out");
  const submit = must<HTMLButtonElement>("#plan-make");
  const title = (id: string): string => graph.concepts.find((c) => c.id === id)?.title ?? id;

  goals.replaceChildren(
    ...graph.concepts
      .filter((c) => !graph.mastered.has(c.id))
      .map((c, i) => {
        const id = "plan-goal-" + i;
        const box = el("input", { attrs: { type: "checkbox", id, value: c.id } });
        return el("li", {}, [box, el("label", { text: c.title, attrs: { for: id } })]);
      }),
  );
  section.hidden = false;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.getAttribute("aria-disabled") === "true") return;
    const goal = [...goals.querySelectorAll<HTMLInputElement>("input:checked")].map((b) => b.value);
    const request = planRequest({ goal, minutes: minutes.value, days: days.value });
    if ("problem" in request) {
      status.textContent = request.problem;
      return;
    }
    submit.setAttribute("aria-disabled", "true");
    status.textContent = "Making the plan…";
    const answer = await postJson(API_PLAN, planBody(request));
    submit.setAttribute("aria-disabled", "false");
    const plan = ok(answer) ? parsePlan(answer.body) : undefined;
    if (!plan) {
      status.textContent = ok(answer) ? "The server's plan could not be read." : mapFailure(answer.status, "plan", answer.body);
      out.replaceChildren();
      return;
    }
    const sessions = plan.days.filter((d) => d.items.length > 0);
    status.textContent = sessions.length === 0 ? "Nothing to study: what you picked is already mastered." : "The plan has " + sessions.length + (sessions.length === 1 ? " session." : " sessions.");
    const missing = notReachedText(plan, title);
    out.replaceChildren(
      ...(missing === "" ? [] : [el("p", { class: "note", text: missing })]),
      el("ol", { class: "plan-days" }, sessions.map((d) =>
        el("li", {}, [el("h3", { text: planDayTitle(d) }), el("ul", {}, d.items.map((i) => el("li", { text: planItemText(i, title) })))]),
      )),
    );
  });
}
