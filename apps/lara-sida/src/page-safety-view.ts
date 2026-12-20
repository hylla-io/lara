/**
 * The notebook's safety nets for pages, as DOM (the data is page-safety.ts):
 *
 * - "Recently deleted", inside ≡ › More: pages deleted in the last 30 days, each with Restore. Hidden while none is.
 *   (The Library lists the same under its own Recently deleted.)
 * - "Erased ink", inside ≡ › More: this page's ink hidden by undo or the eraser, by time ("2 strokes, 3 minutes ago"),
 *   each with Bring back. Read when opened.
 * - The deleted page's banner: a page opened by its link after it was deleted says so, with Restore, and takes no ink.
 *
 * Nothing here is on the canvas at rest: the banner shows only on a deleted page.
 */
import { el, type Answer } from "./dom.ts";
import { pageLabel } from "./api.ts";
import { type DeletedPage, deletedPageWords, erasedPath, erasedWords, parseErased, recentlyDeletedPages, restorePagePath, showPath } from "./page-safety.ts";

export interface PageSafetyDeps {
  readonly page: string;
  /** The way back to the Library from the deleted page's banner. */
  readonly library: string;
  readonly get: (path: string) => Promise<Answer>;
  readonly post: (path: string, body: string) => Promise<Answer>;
  readonly announce: (words: string) => void;
  readonly say: (words: string) => void;
  readonly now: () => number;
  /** Opens a page (a restored one). */
  readonly open: (id: string) => void;
  /** Ink brought back is in the log: the page reads it in. */
  readonly pull: () => Promise<void>;
}

export interface PageSafety {
  /** Recently deleted, for More. */
  readonly deleted: HTMLDetailsElement;
  /** Erased ink, for More. */
  readonly erased: HTMLDetailsElement;
  /** The deleted page's banner, for the page; hidden unless this page is deleted. */
  readonly banner: HTMLElement;
  /** The deleted pages as GET /api/pages gave them; the banner shows when this page is one. */
  setDeleted(list: readonly DeletedPage[]): void;
  /** Whether this page is deleted now: no ink is taken. */
  readonly gone: boolean;
}

const ok = (a: Answer): boolean => a.status !== null && a.status >= 200 && a.status < 300;

export function mountPageSafety(deps: PageSafetyDeps): PageSafety {
  // ---- Recently deleted ----
  const deletedList = el("ul", { class: "rows", attrs: { id: "deleted-pages-list", "aria-label": "Pages deleted in the last 30 days" } });
  const deletedNote = el("span", { class: "muted small" });
  const deleted = el("details", { class: "more", attrs: { id: "deleted-pages" } }, [
    el("summary", {}, [el("span", { class: "t" }, [el("b", { text: "Recently deleted" }), deletedNote])]),
    el("div", { class: "body" }, [el("p", { class: "small muted", text: "Deleted pages stay here for 30 days, with their ink. Restore puts one back." }), deletedList]),
  ]);
  deleted.hidden = true;

  // ---- the banner ----
  const restoreHere = el("button", { class: "btn primary", text: "Restore", attrs: { type: "button", "data-act": "page-restore-here" } });
  const banner = el("section", { class: "page-gone", attrs: { id: "page-gone", role: "region", "aria-labelledby": "page-gone-h" } }, [
    el("div", { class: "t" }, [el("b", { text: "This page was deleted.", attrs: { id: "page-gone-h" } }), el("span", { class: "small muted", text: "Its ink is kept. Restore it to write here." })]),
    el("div", { class: "btns" }, [restoreHere, el("a", { class: "btn quiet", text: "Library", attrs: { href: deps.library, "data-act": "page-gone-library" } })]),
  ]);
  banner.hidden = true;
  let gone = false;

  async function restore(id: string, title: string): Promise<void> {
    const answer = await deps.post(restorePagePath(id), "{}");
    if (!ok(answer)) {
      deps.say(answer.status === 404 ? "That page is not in Recently deleted any more." : "The page was not restored. Try again.");
      return;
    }
    deps.announce(title + " is back.");
    deps.open(id);
  }
  restoreHere.addEventListener("click", () => void restore(deps.page, "This page"));

  function setDeleted(list: readonly DeletedPage[]): void {
    const shown = recentlyDeletedPages(list, deps.now());
    deleted.hidden = shown.length === 0;
    deletedNote.textContent = shown.length === 1 ? "1 page" : shown.length + " pages";
    deletedList.replaceChildren(
      ...shown.map((p) => {
        const label = pageLabel(p);
        const back = el("button", { class: "btn", text: "Restore", attrs: { type: "button", "data-act": "page-restore", "aria-label": "Restore " + label } });
        back.addEventListener("click", () => void restore(p.id, label));
        return el("li", {}, [el("div", { class: "row" }, [el("span", { class: "t" }, [el("b", { text: label }), el("span", { text: deletedPageWords(p, deps.now()) })]), back])]);
      }),
    );
    const was = gone;
    gone = list.some((p) => p.id === deps.page);
    banner.hidden = !gone;
    document.documentElement.toggleAttribute("data-page-gone", gone);
    if (gone && !was) deps.announce("This page was deleted. Restore it to write here.");
  }

  // ---- Erased ink ----
  const erasedList = el("ul", { class: "rows", attrs: { id: "erased-list", "aria-label": "Ink erased on this page, newest first" } });
  const erasedSaid = el("p", { class: "small muted", attrs: { role: "status" } });
  const erased = el("details", { class: "more", attrs: { id: "erased-ink" } }, [
    el("summary", {}, [el("span", { class: "t" }, [el("b", { text: "Erased ink" }), el("span", { class: "muted small", text: "bring back what undo or the eraser took" })])]),
    el("div", { class: "body" }, [erasedSaid, erasedList]),
  ]);

  async function loadErased(): Promise<void> {
    erasedSaid.textContent = "Looking…";
    const answer = await deps.get(erasedPath(deps.page));
    if (!ok(answer)) {
      erasedList.replaceChildren();
      erasedSaid.textContent = answer.status === 404 ? "Lära on your Mac cannot list erased ink yet." : "Erased ink could not be read. Try again.";
      return;
    }
    const groups = parseErased(answer.body);
    erasedSaid.textContent = groups.length === 0 ? "No ink erased on this page in the last 30 days." : "Erased in the last 30 days, newest first.";
    erasedList.replaceChildren(
      ...groups.map((g) => {
        const words = erasedWords(g, deps.now());
        const back = el("button", { class: "btn", text: "Bring back", attrs: { type: "button", "data-act": "erased-back", "aria-label": "Bring back " + words } });
        back.addEventListener("click", async () => {
          back.disabled = true;
          const answer = await deps.post(showPath(deps.page), JSON.stringify({ ids: g.ids }));
          if (!ok(answer)) {
            back.disabled = false;
            deps.say(answer.status === 409 ? "This page was deleted. Restore it first." : "The ink was not brought back. Try again.");
            return;
          }
          await deps.pull();
          deps.announce("Brought back " + (g.ids.length === 1 ? "1 stroke." : g.ids.length + " strokes."));
          await loadErased();
          (erasedList.querySelector<HTMLElement>("button") ?? erased.querySelector<HTMLElement>("summary"))?.focus();
        });
        return el("li", {}, [el("div", { class: "row" }, [el("span", { class: "t" }, [el("b", { text: words })]), back])]);
      }),
    );
  }
  erased.addEventListener("toggle", () => {
    if (erased.open) void loadErased();
  });

  return {
    deleted,
    erased,
    banner,
    setDeleted,
    get gone() {
      return gone;
    },
  };
}
