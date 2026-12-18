/**
 * "Ask the agent": the person says what to change; POST /api/hand/advise proposes adjustments.
 * Each is listed in plain words with the agent's reason and a before and after preview drawn by
 * handstil, and is applied only when the person accepts it. The request carries the hand the page
 * holds, so the agent judges the letters as they are now, not a copy still waiting to be saved. The last accepted change can be undone once.
 */
import type { Adjustment, Hand } from "handstil";
import { accepted, type AdviceState, adviceState, previewPair, refusedOnApply, rejected, undone } from "./advice.ts";
import { announce, el, must, ok, postJson } from "./dom.ts";
import { adviseBody, API_HAND_ADVISE, handFailure, parseAdvice } from "./hand-api.ts";
import { strokesSvg } from "./hand-svg.ts";

export interface AdviseTarget {
  hand(): Hand;
  /** Applies one adjustment; throws handstil's HandError when the hand refuses it. */
  apply(a: Adjustment): void;
  /** Takes the last applied adjustment back. */
  undo(): void;
}

const PREVIEW_SEED = 20_261;

export function initAdvise(target: AdviseTarget): void {
  const form = must<HTMLFormElement>("#advise-form");
  const say = must<HTMLTextAreaElement>("#advise-say");
  const ask = must<HTMLButtonElement>("#advise-ask");
  const status = must<HTMLElement>("#advise-status");
  const explain = must<HTMLElement>("#advise-explain");
  const list = must<HTMLUListElement>("#advise-list");
  const undoBtn = must<HTMLButtonElement>("#advise-undo");
  let state: AdviceState | null = null;
  let busy = false;

  function preview(a: Adjustment): HTMLElement {
    const pair = previewPair(target.hand(), a, PREVIEW_SEED);
    if ("problem" in pair) return el("p", { class: "note", text: "No preview: " + pair.problem });
    return el("div", { class: "advise-preview" }, [
      el("figure", {}, [strokesSvg({ strokes: pair.before.strokes, profile: pair.before.widthProfile, label: pair.names.before, className: "hand" }), el("figcaption", { text: "Before" })]),
      el("figure", {}, [strokesSvg({ strokes: pair.after.strokes, profile: pair.after.widthProfile, label: pair.names.after, className: "hand" }), el("figcaption", { text: "After" })]),
    ]);
  }

  function render(focusKey?: string): void {
    undoBtn.setAttribute("aria-disabled", String(state?.lastAccepted === null || state === null));
    if (!state) {
      list.replaceChildren();
      explain.textContent = "";
      return;
    }
    explain.textContent = state.explain;
    const s = state;
    list.replaceChildren(...s.items.map((it, i) => {
      const parts: (Node | string)[] = [el("p", { class: "advise-words", text: it.words })];
      if (it.why !== "") parts.push(el("p", { class: "note advise-why", text: "Why: " + it.why }));
      if (it.status === "proposed") {
        parts.push(preview(it.adjustment));
        const yes = el("button", { text: "Accept", attrs: { type: "button", "data-focus": "a" + i + ":yes" } });
        const no = el("button", { text: "Reject", attrs: { type: "button", "data-focus": "a" + i + ":no" } });
        yes.addEventListener("click", () => {
          try {
            target.apply(it.adjustment);
            state = accepted(s, i);
            announce("Accepted: " + it.words);
          } catch (e) {
            state = refusedOnApply(s, i, e instanceof Error ? e.message.replace(/^handstil: /, "") : "it cannot apply");
            announce("This change cannot be applied to your hand.");
          }
          render("a" + i);
        });
        no.addEventListener("click", () => {
          state = rejected(s, i);
          render("a" + i);
        });
        parts.push(el("div", { class: "hand-row", attrs: { role: "group", "aria-label": "Change " + (i + 1) } }, [yes, no]));
      } else {
        const words = it.status === "accepted" ? "Accepted." : it.status === "rejected" ? "Rejected." : "Cannot be applied: " + (it.problem ?? "") + ".";
        parts.push(el("p", { class: "note advise-state", text: words }));
      }
      return el("li", { class: "advise-item advise-" + it.status, attrs: { tabindex: "-1", "data-focus": "a" + i } }, parts);
    }));
    if (focusKey) {
      const t = list.querySelector<HTMLElement>('[data-focus="' + CSS.escape(focusKey) + '"]') ?? list.querySelector<HTMLElement>('[data-focus="' + CSS.escape(focusKey.split(":")[0]!) + '"]');
      t?.focus();
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    if (say.value.trim() === "") {
      status.textContent = "Say what should change first, for example: the tail of y is too long.";
      return;
    }
    busy = true;
    ask.setAttribute("aria-disabled", "true");
    status.textContent = "Asking the agent…";
    const answer = await postJson(API_HAND_ADVISE, adviseBody(say.value, target.hand()));
    busy = false;
    ask.setAttribute("aria-disabled", "false");
    const advice = ok(answer) ? parseAdvice(answer.body) : undefined;
    if (!advice) {
      status.textContent = ok(answer) ? "The agent's answer could not be read." : handFailure(answer.status, answer.body, "advise");
      return;
    }
    state = adviceState({ proposals: advice.proposals, explain: advice.explain, hand: target.hand() });
    const n = state.items.length;
    status.textContent = n === 0 ? "The agent proposed no changes." : "The agent proposed " + n + (n === 1 ? " change" : " changes") + ". Each is listed below with a before and after.";
    render();
  });

  undoBtn.addEventListener("click", () => {
    if (!state || state.lastAccepted === null) return;
    const i = state.lastAccepted;
    target.undo();
    state = undone(state);
    announce("Undone: " + state.items[i]!.words);
    render("a" + i + ":yes");
  });
  render();
}
