/**
 * Whether a finger draws, and whether one finger moves the page while writing: the one view of these two choices, kept
 * on this device. The notebook's ≡ › Pen and fingers and Settings › Pen and fingers both mount it; the notebook passes
 * its own host (it acts on the choice at once), Settings the stored one. Two rows, each a 44-point switch named by
 * its title and described by its note.
 */
import { el } from "./dom.ts";
import { deviceKeep } from "./device-keep.ts";
import { FINGER_KEY, fingerDraws, ONE_FINGER_PAN_KEY, parseFinger, parseOneFingerPan } from "./canvas-prefs.ts";

export interface FingerHost {
  finger(): boolean;
  setFinger(on: boolean): void;
  oneFinger(): boolean;
  setOneFinger(on: boolean): void;
}

/** What each switch says when pressed, for the page's live region. */
export const fingerSaid = (on: boolean): string => (on ? "One finger draws; two fingers move the page." : "Fingers move the page; the pen draws.");
export const oneFingerSaid = (on: boolean): string => (on ? "One finger moves the page, even while writing." : "While writing, two fingers move the page.");

function row(id: string, title: string, note: string): { row: HTMLElement; button: HTMLButtonElement } {
  const button = el("button", { class: "switch", attrs: { type: "button", id, role: "switch", "aria-checked": "false", "aria-labelledby": id + "-t", "aria-describedby": id + "-n" } });
  return { row: el("div", { class: "set" }, [el("span", { class: "t" }, [el("b", { text: title, attrs: { id: id + "-t" } }), el("span", { text: note, attrs: { id: id + "-n" } })]), button]), button };
}

/** The two rows and paint(), which sets each switch from the host (call it after a change made elsewhere). */
export function mountFingerSwitches(host: FingerHost, say: (words: string) => void): { readonly rows: readonly HTMLElement[]; paint(): void } {
  // One name for this switch everywhere: the finger hint's offer and the help say "Draw with a finger" too.
  const finger = row("finger-draws", "Draw with a finger", "Off: fingers move the page; the pen draws");
  const one = row("one-finger-pan", "One finger moves the page while writing", "Off: a resting hand cannot push it; two fingers still move it");
  const paint = (): void => {
    finger.button.setAttribute("aria-checked", String(host.finger()));
    one.button.setAttribute("aria-checked", String(host.oneFinger()));
  };
  finger.button.addEventListener("click", () => {
    host.setFinger(!host.finger());
    paint();
    say(fingerSaid(host.finger()));
  });
  one.button.addEventListener("click", () => {
    host.setOneFinger(!host.oneFinger());
    paint();
    say(oneFingerSaid(host.oneFinger()));
  });
  paint();
  return { rows: [finger.row, one.row], paint };
}

/** The choices as kept on this device: the finger in deviceKeep (the host's kv inside ro; load FINGER_KEY first), one finger in localStorage. */
export function storedFingerHost(): FingerHost {
  const local = (): Storage | null => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  return {
    finger: () => fingerDraws(parseFinger(deviceKeep.get(FINGER_KEY))),
    setFinger: (on) => void deviceKeep.set(FINGER_KEY, on ? "on" : "off"),
    oneFinger: () => parseOneFingerPan(local()?.getItem(ONE_FINGER_PAN_KEY) ?? null),
    setOneFinger: (on) => {
      try {
        if (on) local()?.setItem(ONE_FINGER_PAN_KEY, "on");
        else local()?.removeItem(ONE_FINGER_PAN_KEY);
      } catch {
        // A device that keeps nothing: the switch shows what it holds.
      }
    },
  };
}
