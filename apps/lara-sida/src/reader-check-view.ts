/**
 * The reader's self-check on a page: a quiet "Test" button, one plain line of what it sends, and when it is done one
 * line of the outcome ("Works: …" or "Could not read it: …"), with each call waiting in a closed "Each attempt" list
 * (reader-check-data.ts). Used by Settings › Models' reading row (through the Mac) and by "When the Mac is off" (on
 * this device, device-check.ts). The button runs one check at a time.
 */
import { el } from "./dom.ts";
import { CHECK_RUNNING, CHECK_SENDS, type CheckView, checkWords, stepLine } from "./reader-check-data.ts";

/** The box: run gives the check's view, or plain words when it could not run. */
export function readCheckBox(id: string, run: () => Promise<CheckView | string>): HTMLElement {
  const button = el("button", { class: "btn", text: "Test", attrs: { type: "button", id: id + "-test", "aria-describedby": id + "-test-sends" } });
  const said = el("p", { class: "small", attrs: { id: id + "-test-said", role: "status" } });
  const steps = el("ol", { class: "m-steps small", attrs: { id: id + "-test-steps", "aria-label": "Each attempt of the test" } });
  const attempts = el("details", { class: "more m-attempts", attrs: { id: id + "-test-attempts" } }, [el("summary", { text: "Each attempt" }), el("div", { class: "body" }, [steps])]);
  attempts.hidden = true;
  button.addEventListener("click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    // aria-disabled, not disabled: the focus stays on the button while it runs.
    button.setAttribute("aria-disabled", "true");
    said.textContent = CHECK_RUNNING;
    attempts.hidden = true;
    try {
      const got = await run();
      if (typeof got === "string") said.textContent = got;
      else {
        said.textContent = checkWords(got);
        steps.replaceChildren(...got.steps.map((s, i) => el("li", { text: stepLine(s, i + 1) })));
        attempts.hidden = got.steps.length === 0;
      }
    } catch {
      said.textContent = "The test did not finish. Try again.";
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
  return el("div", { class: "m-check" }, [el("p", { class: "small muted", text: CHECK_SENDS, attrs: { id: id + "-test-sends" } }), button, said, attempts]);
}
