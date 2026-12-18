/**
 * "Check my steps" in the reading panel: the button under a reading of math lines, the check's
 * state per reading, and the quiet mark beside each line. A result belongs to the exact lines it
 * checked, so an edited reading shows no old marks.
 */
import { announce, el, ok, postJson } from "./dom.ts";
import { API_CHECK_STEPS, checkStepsBody, checkStepsFailure, markText, type StepMark, stepMarks, type StepsCheck, stepsAnnouncement } from "./steps-check.ts";

type CheckState = { readonly lines: string; readonly busy: boolean; readonly check?: StepsCheck; readonly note?: string };

const SYMBOLS: Readonly<Record<StepMark, string>> = { first: "", follows: "✓", "does-not-follow": "✗", unknown: "?" };

export interface StepsChecker {
  /** The finished check of exactly these lines, if any. */
  result(reading: string, lines: readonly string[]): StepsCheck | undefined;
  /** The button and its note, for a reading of math lines. */
  bar(reading: string, lines: readonly string[]): HTMLElement;
}

/** The mark beside a line: a symbol and words, so it is not told by colour alone. */
export function stepMarkView(mark: StepMark, line: number): HTMLElement | null {
  if (mark === "first") return null;
  return el("span", { class: "step-mark step-" + mark, attrs: { "aria-label": "Line " + line + ": " + markText(mark) } }, [
    el("span", { text: SYMBOLS[mark], attrs: { "aria-hidden": "true" } }),
    el("span", { text: " " + markText(mark), attrs: { "aria-hidden": "true" } }),
  ]);
}

export function createStepsChecker(options: { readonly rerender: (focusKey: string) => void }): StepsChecker {
  const states = new Map<string, CheckState>();
  const joined = (lines: readonly string[]): string => lines.join("\n");

  async function run(reading: string, lines: readonly string[]): Promise<void> {
    const key = joined(lines);
    states.set(reading, { lines: key, busy: true });
    options.rerender(reading + ":steps");
    const answer = await postJson(API_CHECK_STEPS, checkStepsBody(lines));
    const check = ok(answer) ? stepMarks(answer.body, lines.length) : null;
    const note = check ? undefined : ok(answer) ? "The math service's answer could not be read." : checkStepsFailure(answer.status);
    states.set(reading, { lines: key, busy: false, ...(check ? { check } : {}), ...(note ? { note } : {}) });
    options.rerender(reading + ":steps");
    announce(check ? stepsAnnouncement(check) : note ?? "");
  }

  return {
    result(reading, lines) {
      const s = states.get(reading);
      return s && s.lines === joined(lines) ? s.check : undefined;
    },
    bar(reading, lines) {
      const s = states.get(reading);
      const current = s && s.lines === joined(lines) ? s : undefined;
      const button = el("button", {
        text: current?.busy ? "Checking…" : "Check my steps",
        attrs: { type: "button", "data-focus": reading + ":steps", "aria-disabled": String(current?.busy === true) },
      });
      button.addEventListener("click", () => {
        if (!current?.busy) void run(reading, lines);
      });
      const parts: HTMLElement[] = [button];
      if (current?.note) parts.push(el("p", { class: "note", text: current.note }));
      else if (current?.check) {
        const failed = current.check.marks.filter((m) => m === "does-not-follow").length;
        parts.push(el("p", { class: "note", text: failed === 0 ? "No line was found that does not follow." : "Marked beside each line. The right line is yours to find." }));
      }
      return el("div", { class: "steps-bar", attrs: { role: "group", "aria-label": "Check my steps" } }, parts);
    },
  };
}
