/**
 * The one credit component, used wherever course text from a book is shown: a quiet line that opens to the full
 * attribution (credit-data.ts has the words). Start high: closed, it is one small line; it is never said twice on
 * a screen, so a page draws it once for all the books its text comes from. Links open in a new tab, as every link
 * out of Lära does.
 */
import type { CreditView } from "lara-delat";
import { el } from "./dom.ts";
import { creditLine, creditPieces, type CreditUse } from "./credit-data.ts";

/** The credit of these books for this use, or null when none asks for credit. where is the place in the book, for a problem. */
export function creditBox(cs: readonly CreditView[], use: CreditUse, where: string | null = null): HTMLDetailsElement | null {
  if (cs.length === 0) return null;
  const summary = el("summary", {}, [el("span", { class: "sr", text: "Credit: " }), creditLine(cs, use, where)]);
  // The place is said once, in the line; the opened credit gives the rest.
  const body = cs.map((c) => el("p", {}, creditPieces(c, use).map((p) =>
    "href" in p ? el("a", { text: p.text, attrs: { href: p.href, target: "_blank", rel: "noopener noreferrer", "aria-label": p.label } }) : document.createTextNode(p.text))));
  return el("details", { class: "credit", attrs: { "data-credit": use } }, [summary, ...body]);
}
