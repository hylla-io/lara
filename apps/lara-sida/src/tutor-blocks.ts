/**
 * A tutor reply's pieces drawn as DOM, shared by the Tutor page and the notebook's tutor sheet: text and inline
 * mathematics through the shared renderer (never set as HTML), hints and answers set apart, and pointers that
 * open an idea in the course. Model output is text only.
 */
import type { TutorBlockView } from "lara-delat";
import { courseHref } from "./course-data.ts";
import { el } from "./dom.ts";
import { inlineMathNodes } from "./math-inline.ts";
import { mathSvg } from "./math-view.ts";
import { proseOfMath, type TutorPiece } from "./tutor-data.ts";

/** The names a page knows: a concept's title and a book's, by id. */
export interface ReplyNames {
  readonly concept: (id: string) => string | undefined;
  readonly book: (id: string) => string | undefined;
}

/** One small line that opens an idea in the course, with where the books say it when they do. */
export function pointerLine(conceptId: string | null, text: string, where: string | null): HTMLElement {
  if (conceptId === null) return el("p", { class: "ref small muted", text: "In your books: " + text });
  const link = el("a", { text, attrs: { href: courseHref({ kind: "concept", id: conceptId }) } });
  return el("p", { class: "ref small" }, where === null ? [link] : [link, el("span", { class: "muted", text: " · " + where })]);
}

export function blockNode(b: TutorBlockView, hints: number, names: ReplyNames): HTMLElement {
  switch (b.kind) {
    case "text":
      return el("p", {}, inlineMathNodes(b.text));
    case "math": {
      // A sentence sent as mathematics reads as a sentence, its symbols set inline.
      const prose = proseOfMath(b.latex);
      if (prose !== null) return el("p", {}, inlineMathNodes(prose));
      const svg = mathSvg({ latex: b.latex, em: 19 });
      return el("div", { class: "bmath" }, [svg ?? el("code", { text: b.latex })]);
    }
    case "concept":
      return pointerLine(b.conceptId, b.text && b.text.trim() !== "" ? b.text : (names.concept(b.conceptId) ?? "Open the idea"), null);
    case "section":
      return pointerLine(null, [names.book(b.source) ?? b.source, b.chapter, b.section].filter((x) => x).join(", ") + (b.text ? ". " + b.text : ""), null);
    case "hint": {
      // The line above already says it is a hint; a number shows only when there are several.
      const text = el("p", {}, inlineMathNodes(b.text));
      return el("div", { class: "hint" }, hints > 1 ? [el("p", { class: "hint-n", text: "Hint " + b.level }), text] : [text]);
    }
    case "answer":
      return el("div", { class: "answer" }, [el("p", {}, inlineMathNodes(b.text))]);
    case "next": {
      const p = el("p", {}, ["Next: ", ...inlineMathNodes(b.text)]);
      return b.conceptId ? el("div", {}, [p, pointerLine(b.conceptId, names.concept(b.conceptId) ?? "Open the idea", null)]) : p;
    }
    case "check": {
      const parts: Node[] = [el("p", {}, inlineMathNodes(b.question))];
      if (b.answer) parts.push(el("details", { class: "more" }, [el("summary", { text: "Show the answer" }), el("div", { class: "body" }, [el("p", {}, inlineMathNodes(b.answer))])]));
      return el("div", { class: "check" }, parts);
    }
    case "unsure":
      return el("p", { class: "muted" }, inlineMathNodes(b.text));
    case "remember":
      return el("p", { class: "small muted" }, ["Noted: ", ...inlineMathNodes(b.text)]);
  }
}

export function pieceNode(p: TutorPiece, hints: number, names: ReplyNames): HTMLElement {
  return p.kind === "pointer" ? pointerLine(p.conceptId, p.text, p.where) : blockNode(p.block, hints, names);
}
