/**
 * Settings › Storage: the original ink kept against "Keep at most", when the next goes, the two choices (how long, and
 * how much), and what notes, pictures, previews and explainers take, each with what it is. The choices are settings of
 * every device (PUT /api/settings); the sizes are the Mac's (GET /api/storage). With the Mac off the choices still
 * change, and one line says the sizes come from the Mac.
 */
import { API_SETTINGS, DEFAULT_INK_CAP, INK_CAPS, type InkCap, type InkOriginal, parseSettings, settingsBody } from "./canvas-api.ts";
import { el, getJson, must, ok, sendJson } from "./dom.ts";
import { ORIGINAL_CHOICES } from "./section-objects.ts";
import { API_STORAGE, capPages, capWords, keepsLess, keepsLessWords, keptLine, keptShare, keptWords, parseStorage, storageRows } from "./storage-data.ts";

export function mountStorage(): { load(): Promise<void> } {
  const original = must<HTMLSelectElement>("#ink-original");
  const cap = must<HTMLInputElement>("#ink-cap");
  const capWordsEl = must<HTMLElement>("#ink-cap-words");
  const said = must<HTMLElement>("#storage-said");
  const kept = must<HTMLElement>("#storage-kept");
  const away = must<HTMLElement>("#storage-away");
  const rows = must<HTMLElement>("#storage-rows");
  original.replaceChildren(...ORIGINAL_CHOICES.map(([id, label]) => el("option", { text: label, attrs: { value: id } })));
  let capNow: InkCap = DEFAULT_INK_CAP;
  let originalNow: InkOriginal = "30d";
  const ask = must<HTMLElement>("#ink-confirm");
  const askWords = must<HTMLElement>("#ink-confirm-words");
  const askYes = must<HTMLButtonElement>("#ink-confirm-yes");
  const askNo = must<HTMLButtonElement>("#ink-confirm-no");
  /** The answer to the open question: true to make the choice. */
  let answer: ((yes: boolean) => void) | null = null;
  let askedFrom: HTMLElement | null = null;
  const close = (yes: boolean): void => {
    ask.hidden = true;
    const a = answer;
    answer = null;
    askedFrom?.focus();
    a?.(yes);
  };
  askYes.addEventListener("click", () => close(true));
  askNo.addEventListener("click", () => close(false));
  ask.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close(false);
  });
  /**
   * A choice that keeps less is asked once, with what it removes now (the Mac's preview); one that keeps more, or one
   * that removes nothing now, is made at once.
   */
  const confirmed = async (patch: { original?: InkOriginal; cap?: InkCap }, from: HTMLElement): Promise<boolean> => {
    if (!keepsLess({ original: originalNow, cap: capNow }, patch)) return true;
    const q = new URLSearchParams();
    if (patch.original !== undefined) q.set("original", patch.original);
    if (patch.cap !== undefined) q.set("cap", String(patch.cap));
    const got = await getJson(API_STORAGE + "?" + q.toString());
    const preview = ok(got) ? (parseStorage(got.body)?.preview ?? null) : null;
    if (preview !== null && preview.sections === 0) return true;
    answer?.(false);
    askWords.textContent = keepsLessWords(preview);
    ask.hidden = false;
    askedFrom = from;
    askNo.focus();
    return new Promise((resolve) => (answer = resolve));
  };

  const showCap = (c: InkCap): void => {
    const words = capWords(c) + ", " + capPages(c);
    capWordsEl.textContent = words;
    cap.setAttribute("aria-valuetext", words);
  };
  const save = async (patch: { original?: InkOriginal; cap?: InkCap }, words: string): Promise<boolean> => {
    const answer = await sendJson("PUT", API_SETTINGS, settingsBody({ ink: patch }));
    said.textContent = ok(answer) ? words : answer.status === null ? "Lära on your Mac is not answering, so this did not change." : "This did not change. Try again.";
    return ok(answer);
  };

  original.addEventListener("change", () => {
    const pick = ORIGINAL_CHOICES.find(([id]) => id === original.value);
    if (pick === undefined) return;
    void (async () => {
      if (!(await confirmed({ original: pick[0] }, original))) {
        original.value = originalNow;
        said.textContent = "Nothing changed.";
        return;
      }
      await save({ original: pick[0] }, pick[0] === "forever" ? "Original ink is kept, within Keep at most." : pick[0] === "0d" ? "Original ink is removed once converted, from a day from now." : "Original ink is kept for " + pick[1] + " after converting.");
      await load();
    })();
  });
  // The words follow the thumb; the choice is kept when it is let go.
  cap.addEventListener("input", () => showCap(INK_CAPS[Number(cap.value)] ?? DEFAULT_INK_CAP));
  // Changes are kept one after another, so two quick presses (50, then 100, then 200) cannot land out of order and
  // leave an older stop kept; while one waits, a load does not move the slider back under the person's hand.
  let capChain: Promise<void> = Promise.resolve();
  let capWaiting = 0;
  cap.addEventListener("change", () => {
    const next = INK_CAPS[Number(cap.value)] ?? DEFAULT_INK_CAP;
    capWaiting += 1;
    capChain = capChain.then(async () => {
      try {
        if (next === capNow) return;
        const yes = await confirmed({ cap: next }, cap);
        const done = yes && (await save({ cap: next }, next === "none" ? "No limit: original ink goes only by time." : "Keeping at most " + capWords(next) + " of original ink."));
        if (!yes) said.textContent = "Nothing changed.";
        if (done) capNow = next;
        if (capWaiting === 1) {
          if (!done) cap.value = String(INK_CAPS.indexOf(capNow));
          showCap(capNow);
        }
      } finally {
        capWaiting -= 1;
      }
      if (capWaiting === 0) await load();
    });
  });

  async function load(): Promise<void> {
    const [settingsAnswer, storageAnswer] = await Promise.all([getJson(API_SETTINGS), getJson(API_STORAGE)]);
    if (ok(settingsAnswer)) {
      const s = parseSettings(settingsAnswer.body);
      originalNow = s.ink.original ?? "30d";
      original.value = originalNow;
      capNow = s.ink.cap ?? DEFAULT_INK_CAP;
      if (capWaiting === 0) {
        cap.value = String(INK_CAPS.indexOf(capNow));
        showCap(capNow);
      }
    }
    const f = ok(storageAnswer) ? parseStorage(storageAnswer.body) : null;
    kept.hidden = f === null;
    rows.hidden = f === null;
    away.hidden = f !== null;
    if (f === null) {
      away.textContent = "How much is kept comes from Lära on your Mac, and it is not answering now.";
      return;
    }
    must<HTMLElement>("#storage-kept-size").textContent = keptWords(f.keptInk);
    must<HTMLElement>("#storage-fill").style.setProperty("--v", keptShare(f.keptInk) + "%");
    must<HTMLElement>("#storage-share").textContent = f.keptInk.cap === "none" ? "" : keptShare(f.keptInk) + "% of Keep at most";
    must<HTMLElement>("#storage-kept-line").textContent = keptLine(f.keptInk, Date.now(), new Date().getTimezoneOffset());
    rows.replaceChildren(...storageRows(f).flatMap((r) => [el("dt", { text: r.title }), el("dd", { attrs: { id: "storage-" + r.id } }, [r.size, el("span", { text: r.note })])]));
  }
  return { load };
}
