/**
 * A section's text written back in the person's hand, with two sliders: how clean (0 as loose
 * as their own samples, 1 their ideal letters) and, for a reading, spelling as written or as
 * corrected. The sliders are made once and only the picture is redrawn, so the focus stays on a
 * slider while it moves. The picture is SVG built as nodes; no text is ever set as HTML.
 */
import { BUILTIN_HAND, type Hand, write } from "handstil";
import { el } from "./dom.ts";
import { handSeed, handText } from "./hand.ts";
import { strokesSvg } from "./hand-svg.ts";
import { blocksOf, cleanSettings, cleanWords, type Spelling } from "./sections-data.ts";
import { myHand } from "./stored-hand.ts";

const MAX_CHARS = 2000;

/** A text section's text as a hand writes it: math between $ signs in its plain reading. */
export function writableText(text: string): string {
  return blocksOf(text, [])
    .map((b) => (b.kind === "math" ? handText({ latex: b.latex ?? "" }) : (b.text ?? "")))
    .join("");
}

export interface HandViewOptions {
  /** Unique within the page, for the controls' ids. */
  readonly id: string;
  /** Names the picture: "Section 2 in your hand". */
  readonly name: string;
  /** The text to write; for a reading, as written or corrected. */
  readonly text: (spelling: Spelling) => string;
  /** Offer the spelling slider only where there is a correction to choose. */
  readonly spelling: boolean;
  /** Where the sliders start, as kept with the section; and the seed of its jitter. */
  readonly initial?: { readonly clean: number; readonly spelling: Spelling; readonly seed: number } | undefined;
  /** A slider moved: the section keeps the choice. */
  readonly onChange?: (choice: { readonly clean: number; readonly spelling: Spelling; readonly seed: number }) => void;
}

export interface HandView {
  readonly element: HTMLElement;
  /** Draws the picture again, after the text changed. */
  redraw(): void;
}

let uid = 0;

export function handView(options: HandViewOptions): HandView {
  uid += 1;
  const base = "hv-" + uid + "-" + options.id;
  let clean = options.initial?.clean ?? 0;
  let spelling: Spelling = options.initial?.spelling ?? "corrected";
  const seed = options.initial?.seed ?? handSeed(options.id);
  const changed = (): void => options.onChange?.({ clean, spelling, seed });
  let hand: Hand | null = null;
  let frame: number | null = null;

  const cleanInput = el("input", { attrs: { type: "range", id: base + "-clean", min: "0", max: "100", step: "5", value: String(Math.round(clean * 100)), "aria-valuetext": cleanWords(clean) } });
  const cleanOut = el("output", { text: cleanWords(clean), attrs: { for: base + "-clean" } });
  const controls = el("div", { class: "hand-sliders" }, [
    el("label", { attrs: { for: base + "-clean" } }, ["How clean: 0 is as loose as your samples, 1 is your ideal letters"]),
    cleanInput,
    cleanOut,
  ]);
  const spellWords = (): string => (spelling === "as-written" ? "As written" : "As corrected");
  const spellInput = el("input", { attrs: { type: "range", id: base + "-spell", min: "0", max: "1", step: "1", value: spelling === "as-written" ? "0" : "1", "aria-valuetext": spellWords() } });
  const spellOut = el("output", { text: spellWords(), attrs: { for: base + "-spell" } });
  if (options.spelling) {
    controls.append(el("label", { attrs: { for: base + "-spell" } }, ["Spelling: as written, or as corrected"]), spellInput, spellOut);
  }
  const picture = el("div", { class: "hand-picture" });
  const element = el("div", { class: "hand-view" }, [controls, picture]);

  function paint(): void {
    frame = null;
    const text = writableText(options.text(spelling)).slice(0, MAX_CHARS);
    if (text.trim() === "") {
      picture.replaceChildren(el("p", { class: "note", text: "There is no text here to write yet." }));
      return;
    }
    const h = hand ?? BUILTIN_HAND;
    const written = write(text, h, { seed, x: 0, y: 28, size: 28, idPrefix: "hv-", settings: cleanSettings(h.settings, clean) });
    const label = options.name + (hand ? "" : " (the built-in hand; make your own on the My hand page)");
    picture.replaceChildren(strokesSvg({ strokes: written.strokes, label, className: "hand" }));
  }

  const redraw = (): void => {
    frame ??= requestAnimationFrame(paint);
  };

  cleanInput.addEventListener("input", () => {
    clean = Number(cleanInput.value) / 100;
    const words = cleanWords(clean);
    cleanInput.setAttribute("aria-valuetext", words);
    cleanOut.textContent = words;
    redraw();
    changed();
  });
  spellInput.addEventListener("input", () => {
    spelling = spellInput.value === "0" ? "as-written" : "corrected";
    spellInput.setAttribute("aria-valuetext", spellWords());
    spellOut.textContent = spellWords();
    redraw();
    changed();
  });

  void myHand().then((h) => {
    hand = h;
    redraw();
  });
  redraw();
  return { element, redraw };
}
