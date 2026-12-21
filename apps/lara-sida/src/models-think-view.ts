/**
 * Two small parts of a chat job's row in Settings › Models: the quiet "Let it think" switch (a model through
 * OpenRouter; none for Claude Code), and the reading row's self-check through the Mac (reader-check-view.ts).
 */
import { el, sendJson } from "./dom.ts";
import type { JobView } from "./models-data.ts";
import { API_MODELS_READ_CHECK, type CheckView, parseCheck } from "./reader-check-data.ts";
import { readCheckBox } from "./reader-check-view.ts";

/** The switch, or null where thinking does not apply. It turns at once, as the row's lists and choices do; change gets the new state. */
export function thinkSwitch(j: JobView, id: string, change: (on: boolean) => void): HTMLElement | null {
  if (j.think === null) return null;
  const on = j.think.on;
  // The page's one switch look (lara.css .mk-switch, as an explainer's voice): the track, then its name.
  const button = el("button", { class: "mk-switch m-think", attrs: { type: "button", role: "switch", "aria-checked": String(on), id: id + "-think", "aria-describedby": id + "-price" } }, [
    el("span", { class: "switch", attrs: { "aria-hidden": "true" } }),
    el("span", { text: "Let it think" }),
  ]);
  button.addEventListener("click", () => {
    const next = button.getAttribute("aria-checked") !== "true";
    button.setAttribute("aria-checked", String(next));
    change(next);
  });
  return el("div", { class: "m-line" }, [button]);
}

/** The price line with what thinking does to cost and time, when thinking is on: "Price not known. Thinking is on: …". */
export function withThinkWords(price: string, j: Pick<JobView, "think">): string {
  if (j.think?.on !== true || j.think.words === null) return price;
  return price + (/[.!?]$/.test(price) ? " " : ". ") + j.think.words;
}

/** The reading row's Test: through the Mac, with this device's own choices when it keeps them. */
export function macReadCheck(id: string): HTMLElement {
  return readCheckBox(id, async (): Promise<CheckView | string> => {
    const answer = await sendJson("POST", API_MODELS_READ_CHECK, "{}");
    if (answer.status === null) return "Lära on your Mac is not answering, so nothing was tested.";
    const view = parseCheck(answer.body);
    if (view !== null) return view;
    const message = (answer.body as { message?: unknown } | null)?.message;
    return typeof message === "string" ? message.slice(0, 300) : "The test did not finish. Try again.";
  });
}
