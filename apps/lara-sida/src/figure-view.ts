/**
 * A book's figure in course text: its picture inline, as wide as the text at most, on a light plate so the book's
 * black line art stays readable in dark mode, its number and caption under it ("Figure 3. The graph of f."). The
 * picture is a button: pressed, it opens large in a dialog (Escape or Close closes it, focus goes back to the
 * picture; pinch-zoom works as on the page). A figure whose picture is not on the Mac, or does not load, is the quiet
 * note "Figure not shown here. See the book." Inside the applet the picture comes through the host (mediaSrc).
 */
import type { CourseBlock, CreditView } from "lara-delat";
import { figureName, figureOpenLabel, figurePath, FIGURES_CREDIT } from "./course-data.ts";
import { el } from "./dom.ts";
import { mediaSrc } from "./transport.ts";

type FigureBlock = Extract<CourseBlock, { kind: "figure" }>;

/** The caption under a figure, its formulas drawn: "Figure 3." then the book's caption; null when it has neither. */
function captionOf(b: FigureBlock, textNodes: (t: string) => Node[], cls: string): HTMLElement | null {
  const name = b.number !== undefined && b.number.trim() !== "" ? figureName(b) : null;
  const cap = b.caption?.trim() ?? "";
  if (name === null && cap === "") return null;
  return el("figcaption", { class: cls }, [...(name !== null ? [el("b", { text: name + (cap !== "" ? ". " : "") })] : []), ...(cap !== "" ? textNodes(cap) : [])]);
}

/** Opens the picture large: a modal dialog, Close and Escape close it, focus returns to the opener. */
function openLarge(b: FigureBlock, src: string, opener: HTMLElement, textNodes: (t: string) => Node[]): void {
  const close = el("button", { class: "btn fig-close", text: "Close", attrs: { type: "button" } });
  const img = el("img", { attrs: { src, alt: b.alt } });
  const zoom = el("div", { class: "fig-zoom", attrs: { tabindex: "0", role: "region", "aria-label": figureName(b) + ", larger" } }, [img]);
  const caption = captionOf(b, textNodes, "small fig-cap");
  const dialog = el("dialog", { class: "fig-dialog", attrs: { "aria-label": figureName(b) } }, [el("div", { class: "fig-bar" }, [close]), zoom, ...(caption !== null ? [caption] : [])]);
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    dialog.remove();
    opener.focus();
  });
  // A press on the dim ground around it closes it too.
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}

/** Marks the credit on the page with "Figures from the book." once, when a figure is shown. */
function creditFigures(from: Element): void {
  const credit = from.closest("main, body")?.querySelector("details.credit");
  if (credit === null || credit === undefined || credit.querySelector(".credit-figures") !== null) return;
  credit.append(el("p", { class: "credit-figures", text: FIGURES_CREDIT }));
}

/**
 * A figure block as DOM. note: the quiet note for a figure not shown (content-views.ts figureNote, with the book's
 * address). textNodes: course text with its formulas drawn.
 */
export function figureView(b: FigureBlock, note: () => HTMLElement, textNodes: (t: string) => Node[]): HTMLElement {
  const path = figurePath(b.src);
  const missing = (): HTMLElement => el("p", { class: "figure-missing" }, [note()]);
  if (path === null) return missing();
  const img = el("img", { attrs: { alt: b.alt, decoding: "async" } });
  const open = el("button", { class: "fig-open", attrs: { type: "button", "aria-label": figureOpenLabel(b), "aria-haspopup": "dialog" } }, [img]);
  const caption = captionOf(b, textNodes, "small muted fig-cap");
  const fig = el("figure", { class: "bfigure", attrs: { "data-state": "loading" } }, [open, ...(caption !== null ? [caption] : [])]);
  let shown: string | null = null;
  const fail = (): void => {
    fig.dataset.state = "missing";
    fig.replaceChildren(missing());
  };
  img.addEventListener("load", () => {
    fig.dataset.state = "shown";
    creditFigures(fig);
  });
  img.addEventListener("error", fail);
  open.addEventListener("click", () => {
    if (shown !== null) openLarge(b, shown, open, textNodes);
  });
  void mediaSrc(path).then((src) => {
    if (src === null) return fail();
    shown = src;
    img.src = src;
  });
  return fig;
}
