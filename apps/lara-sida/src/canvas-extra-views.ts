/**
 * The browser side of the canvas's extra parts, built as nodes (no text is ever set as HTML, and
 * model output only through textContent or kvot): the quiet marks of "Check my steps" between
 * lines, the optional "why did it change" beside a correction, a section written in the person's
 * hand with its two sliders, and a typed text block with its highlights and inline math.
 */
import { type Hand, write } from "handstil";
import { el } from "./dom.ts";
import { type CanvasSteps, splitAtRelation, stepRows } from "./canvas-steps.ts";
import { type CorrectionReason, pickReason, REASON_CHOICES } from "./canvas-correct.ts";
import { cleanSettings, cleanWords, type HandChoice, handSource, type Spelling, spellingOffered, spellingWords, writableText } from "./canvas-hand.ts";
import { textRuns } from "./canvas-text.ts";
import { handSeed } from "./hand.ts";
import { strokesSvg } from "./hand-svg.ts";
import { latexSpeech } from "./latex-speech.ts";
import { mathSvg } from "./math-view.ts";

/**
 * The lines of a checked section, each drawn by kvot, with its mark in a narrow gutter to its left
 * (a symbol in a shaped mark, never colour alone), so a mark never covers the mathematics however
 * narrow the section; under a line that does not follow, one line of why. The words of each mark
 * are its name for a screen reader and its tooltip; the card's summary says them in a sentence.
 */
export function stepsList(steps: CanvasSteps, em: number): HTMLElement {
  const list = el("ol", { class: "lines checked-lines", attrs: { "aria-label": "Your steps, checked" } });
  for (const row of stepRows(steps)) {
    const item = el("li", row.tone ? { class: row.tone } : {});
    // The mark and the line sit side by side at their own sizes, never squeezed onto each other.
    const line = el("span", { class: "step-line" });
    if (row.tone) {
      const symbol = row.tone === "ok" ? "=" : row.tone === "bad" ? "≠" : "?";
      line.append(el("span", { class: "mark between gutter " + row.tone, attrs: { role: "img", "aria-label": row.label, title: row.label } }, [el("span", { text: symbol, attrs: { "aria-hidden": "true" } })]));
    } else line.append(el("span", { class: "gutter", attrs: { "aria-hidden": "true" } }));
    // Cut at its relation, each side drawn alone, so the lines' "=" stand under one another (canvas.css's columns).
    const cut = splitAtRelation(row.line);
    const left = cut ? mathSvg({ latex: cut.left, em }) : null;
    const right = cut ? mathSvg({ latex: cut.right, em }) : null;
    if (cut && left && right) {
      // Two pictures for the eye; one formula for a screen reader.
      left.setAttribute("aria-hidden", "true");
      right.setAttribute("aria-hidden", "true");
      line.append(el("span", { class: "tex lhs" }, [left]), el("span", { class: "tex rhs" }, [right]), el("span", { class: "sr", text: "Formula: " + latexSpeech(row.line) }));
    }
    else line.append(el("span", { class: "tex whole" }, [mathSvg({ latex: row.line, em }) ?? el("code", { text: row.line })]));
    item.append(line);
    if (row.why) item.append(el("span", { class: "why", text: row.why }));
    list.append(item);
  }
  return list;
}

export interface ReasonAsk {
  readonly element: HTMLElement;
  readonly reason: () => CorrectionReason | null;
  /** Shown once the text differs from what was there; hidden again if it is put back. */
  show(on: boolean): void;
}

/** The two answers, none chosen; a second press takes an answer back. Nothing waits on it. */
export function reasonAsk(id: string): ReasonAsk {
  let chosen: CorrectionReason | null = null;
  const label = el("p", { class: "note", text: "Why did it change? You may leave this.", attrs: { id: id + "-why" } });
  const buttons = REASON_CHOICES.map((c) => {
    const b = el("button", { text: c.label, attrs: { type: "button", "aria-pressed": "false", "data-reason": c.reason } });
    b.addEventListener("click", () => {
      chosen = pickReason(chosen, c.reason);
      for (const x of buttons) x.setAttribute("aria-pressed", String(x.dataset.reason === chosen));
    });
    return b;
  });
  const element = el("div", { class: "why", attrs: { role: "group", "aria-labelledby": id + "-why" } }, [label, el("div", { class: "row" }, buttons)]);
  element.hidden = true;
  return {
    element,
    reason: () => (element.hidden ? null : chosen),
    show(on) {
      element.hidden = !on;
    },
  };
}

export interface HandBoxOptions {
  readonly id: string;
  /** Names the picture: "Section 2 in your hand". */
  readonly name: string;
  readonly text: string;
  /** The reader's first text, when the person has corrected it since. */
  readonly asRead: string | undefined;
  readonly choice: HandChoice;
  readonly hand: Promise<Hand | null>;
  /** Where the picture goes when it is shown apart from the sliders, in place of the ink; else in the box above them. */
  readonly pictureHost?: HTMLElement;
  readonly onChange: (choice: HandChoice) => void;
}

/**
 * The text in the person's stored hand with its two sliders: how clean, and (where a correction
 * was made) spelling as written or corrected. The sliders are made once and only the picture is
 * drawn again, so the focus stays on a slider while it moves. With no hand stored, a plain link.
 */
export function handBox(o: HandBoxOptions): HTMLElement {
  const base = "hand-" + o.id;
  let { clean, spelling } = o.choice;
  const box = el("div", { class: "hand-box" }, [el("p", { class: "note", text: "Finding your hand…" })]);
  void o.hand.then((hand) => {
    if (!hand) {
      box.replaceChildren(el("p", { class: "note", text: "No hand is stored yet." }), el("a", { text: "Make yours in My hand", attrs: { href: "/hand.html" } }));
      return;
    }
    const picture = el("div", { class: "hand-picture" });
    let frame: number | null = null;
    const paint = (): void => {
      frame = null;
      const text = writableText(handSource(o.text, o.asRead, spelling)).slice(0, 2000);
      if (text.trim() === "") return picture.replaceChildren(el("p", { class: "note", text: "There is no text here to write." }));
      const written = write(text, hand, { seed: handSeed(o.id), x: 0, y: 28, size: 28, idPrefix: "cv-", settings: cleanSettings(hand.settings, clean) });
      picture.replaceChildren(strokesSvg({ strokes: written.strokes, label: o.name + " in your hand", className: "hand" }));
    };
    const redraw = (): void => {
      frame ??= requestAnimationFrame(paint);
    };
    const cleanInput = el("input", { attrs: { type: "range", id: base + "-clean", min: "0", max: "100", step: "5", value: String(Math.round(clean * 100)), "aria-valuetext": cleanWords(clean) } });
    const cleanOut = el("output", { text: cleanWords(clean), attrs: { for: base + "-clean" } });
    cleanInput.addEventListener("input", () => {
      clean = Number(cleanInput.value) / 100;
      cleanInput.setAttribute("aria-valuetext", cleanWords(clean));
      cleanOut.textContent = cleanWords(clean);
      redraw();
      o.onChange({ clean, spelling });
    });
    const sliders = el("div", { class: "hand-sliders" }, [el("label", { text: "How clean", attrs: { for: base + "-clean" } }), cleanInput, cleanOut]);
    if (spellingOffered(o.text, o.asRead)) {
      const spellInput = el("input", { attrs: { type: "range", id: base + "-spell", min: "0", max: "1", step: "1", value: spelling === "as-written" ? "0" : "1", "aria-valuetext": spellingWords(spelling) } });
      const spellOut = el("output", { text: spellingWords(spelling), attrs: { for: base + "-spell" } });
      spellInput.addEventListener("input", () => {
        spelling = (spellInput.value === "0" ? "as-written" : "corrected") satisfies Spelling;
        spellInput.setAttribute("aria-valuetext", spellingWords(spelling));
        spellOut.textContent = spellingWords(spelling);
        redraw();
        o.onChange({ clean, spelling });
      });
      sliders.append(el("label", { text: "Spelling", attrs: { for: base + "-spell" } }), spellInput, spellOut);
    }
    if (o.pictureHost) {
      o.pictureHost.replaceChildren(picture);
      box.replaceChildren(sliders);
    } else box.replaceChildren(picture, sliders);
    paint();
  });
  return box;
}

/** A typed block's text: highlights as marked text, math between $ signs drawn by kvot in the line. */
export function textBlockContent(text: string, em: number): HTMLElement {
  const p = el("p", { class: "text typed" });
  for (const r of textRuns(text)) {
    let node: Node;
    if (r.math) {
      const svg = mathSvg({ latex: r.text, em });
      if (svg) svg.classList.add("inline");
      node = svg ?? el("code", { text: r.text });
    } else node = document.createTextNode(r.text);
    p.append(r.highlight ? el("mark", {}, [node]) : node);
  }
  if (p.childNodes.length === 0) p.append(el("span", { class: "note", text: "Empty" }));
  return p;
}
