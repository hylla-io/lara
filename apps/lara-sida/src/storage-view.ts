/**
 * Settings › Storage: the original ink kept against "Keep at most", when the next goes, the two choices (how long, and
 * how much), and what notes, pictures, previews and explainers take, each with what it is. The choices are settings of
 * every device (PUT /api/settings); the sizes are the Mac's (GET /api/storage). With the Mac off the choices still
 * change, and one line says the sizes come from the Mac.
 */
import { API_SETTINGS, DEFAULT_INK_CAP, INK_CAPS, type InkCap, type InkOriginal, parseSettings, settingsBody } from "./canvas-api.ts";
import { el, getJson, must, ok, sendJson } from "./dom.ts";
import { ORIGINAL_CHOICES } from "./section-objects.ts";
import { API_STORAGE, capPages, capWords, keptLine, keptShare, keptWords, parseStorage, storageRows } from "./storage-data.ts";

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
    void save({ original: pick[0] }, pick[0] === "forever" ? "Original ink is kept, within Keep at most." : "Original ink is kept for " + pick[1] + " after converting.").then(() => load());
  });
  // The words follow the thumb; the choice is kept when it is let go.
  cap.addEventListener("input", () => showCap(INK_CAPS[Number(cap.value)] ?? DEFAULT_INK_CAP));
  cap.addEventListener("change", () => {
    const next = INK_CAPS[Number(cap.value)] ?? DEFAULT_INK_CAP;
    if (next === capNow) return;
    void save({ cap: next }, next === "none" ? "No limit: original ink goes only by time." : "Keeping at most " + capWords(next) + " of original ink.").then((done) => {
      if (done) capNow = next;
      else cap.value = String(INK_CAPS.indexOf(capNow));
      showCap(capNow);
      void load();
    });
  });

  async function load(): Promise<void> {
    const [settingsAnswer, storageAnswer] = await Promise.all([getJson(API_SETTINGS), getJson(API_STORAGE)]);
    if (ok(settingsAnswer)) {
      const s = parseSettings(settingsAnswer.body);
      original.value = s.ink.original ?? "30d";
      capNow = s.ink.cap ?? DEFAULT_INK_CAP;
      cap.value = String(INK_CAPS.indexOf(capNow));
      showCap(capNow);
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
