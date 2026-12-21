/**
 * The notes are in a newer form than this Lära knows (lara-delat format.ts): said once, in one plain line over the page,
 * and from then on this page writes nothing but ink, which stays on this device until a newer Lära runs here or the Mac
 * takes it: in a browser in the page's own store (canvas-device.ts), inside ro in ro's log. In a browser the Mac's answers
 * name the form (transport.ts); inside ro the log itself does (log-board.ts). There is no button: what helps is a newer Lära, and nothing here can fetch one.
 */
import { LARA_FORMAT, OLDER_WORDS } from "lara-delat";

export interface NewerNotes {
  /** Whether a form above this Lära's own was met; it stays so. */
  readonly met: boolean;
  /** The form just met; null for one that was not said. */
  note(form: number | null): void;
}

export function createNewerNotes(show: (words: string) => void): NewerNotes {
  let met = false;
  return {
    get met() {
      return met;
    },
    note(form) {
      if (met || form === null || !(form > LARA_FORMAT)) return;
      met = true;
      show(OLDER_WORDS);
    },
  };
}

/** The line on the page: an alert, so it is read out when it comes. */
function showLine(words: string): void {
  const doc = globalThis.document;
  if (doc === undefined) return;
  const put = (): void => {
    const line = doc.createElement("p");
    line.id = "newer-notes";
    line.className = "newer-notes";
    line.setAttribute("role", "alert");
    line.textContent = words;
    doc.body.prepend(line);
  };
  if (doc.body !== null) put();
  else doc.addEventListener("DOMContentLoaded", put, { once: true });
}

export const newerNotes = createNewerNotes(showLine);
