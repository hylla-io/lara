/**
 * One "Agent" in the notebook's ≡ menu, two ways to answer: Do (the page agent, agent-page.ts, which acts on the
 * page) and Explain (the tutor beside the page, note-tutor.ts, which explains and gives a hint first). A quiet
 * two-way switch at the top of each sheet moves between them; both back ends are used as they are.
 * Opened from the menu, it is Do when something on the page is selected, else Explain.
 */
import { el } from "./dom.ts";

export type AgentMode = "do" | "explain";

/** The mode the menu's Agent opens in: Do on a selection, else Explain. */
export const defaultAgentMode = (selected: boolean): AgentMode => (selected ? "do" : "explain");

export const MODE_WORDS: Readonly<Record<AgentMode, string>> = { do: "Do", explain: "Explain" };

export interface ModeSwitch {
  readonly element: HTMLElement;
  /** Marks the mode shown. */
  set(mode: AgentMode): void;
  /** Puts the focus on the mode shown. */
  focus(): void;
}

/** The switch for one sheet: two pressed-or-not buttons in a group, 44 points tall (lara.css .seg). */
export function modeSwitch(id: string, onPick: (mode: AgentMode) => void): ModeSwitch {
  const buttons = (["do", "explain"] as const).map((m) => {
    const b = el("button", { text: MODE_WORDS[m], attrs: { type: "button", "data-mode": m, id: id + "-" + m, "aria-pressed": "false" } });
    b.addEventListener("click", () => {
      if (b.getAttribute("aria-pressed") !== "true") onPick(m);
    });
    return b;
  });
  const element = el("div", { class: "seg agent-mode", attrs: { role: "group", "aria-label": "What the agent does: act on the page, or explain it", id } }, buttons);
  let now: AgentMode = "explain";
  return {
    element,
    set(mode) {
      now = mode;
      for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    },
    focus() {
      buttons.find((b) => b.dataset.mode === now)?.focus({ preventScroll: true });
    },
  };
}
