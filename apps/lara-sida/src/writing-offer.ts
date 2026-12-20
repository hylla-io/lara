/**
 * What a change to how the person writes did, in one line, and the one offer after it (a plain .btn):
 * "Only on this device" right after a shared change, "Use everywhere" while this device keeps its
 * own. Shared by the notebook (≡ › More › Pen) and "My hand" (Pen and tip, all caps).
 */
import { el } from "./dom.ts";
import type { WritingSaid, WritingStore } from "./writing-settings.ts";

export interface WritingOffer {
  readonly element: HTMLElement;
  /** Shows what a change did. */
  said(s: WritingSaid): void;
}

let n = 0;

export function writingOffer(store: WritingStore, after: () => void): WritingOffer {
  const id = "writing-said-" + ++n;
  const line = el("p", { class: "small", attrs: { id, role: "status", tabindex: "-1" } });
  const offer = el("button", { class: "btn", attrs: { type: "button", "data-writing-offer": "" } });
  offer.hidden = true;
  const element = el("div", { class: "writing-said" }, [line, offer]);
  const said = (s: WritingSaid): void => {
    line.textContent = s.words;
    offer.hidden = s.offer === null;
    if (s.offer !== null) {
      offer.textContent = s.offer === "only-here" ? "Only on this device" : "Use everywhere";
      offer.dataset.offer = s.offer;
    }
  };
  offer.addEventListener("click", () => {
    const go = offer.dataset.offer === "only-here" ? store.onlyHere() : store.everywhere();
    void go.then((s) => {
      said(s);
      after();
      (offer.hidden ? line : offer).focus();
    });
  });
  return { element, said };
}
