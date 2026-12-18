/**
 * The side list of pages: from GET /api/pages, a new page, a rename, and a drawer on a narrow
 * screen. Each page is a plain link to ?page=<id>, so switching pages is a normal navigation.
 * A server without these endpoints still shows the current page, with a plain note.
 */
import { API_PAGES, type PageInfo, pageLabel, parsePageList, parsePageReply, renameBody, renamePath } from "./api.ts";
import { announce, el, getJson, must, ok, postJson } from "./dom.ts";

const NARROW = "(max-width: 760px)";
const COLLAPSED_KEY = "lara-pages-collapsed";

export function initPages(options: { readonly page: string }): void {
  const { page } = options;
  const nav = must<HTMLElement>("#pages");
  const toggle = must<HTMLButtonElement>("#pages-toggle");
  const close = must<HTMLButtonElement>("#pages-close");
  const list = must<HTMLUListElement>("#page-list");
  const note = must<HTMLElement>("#pages-note");
  const newButton = must<HTMLButtonElement>("#page-new");
  const title = must<HTMLElement>("#page-title");
  const renameButton = must<HTMLButtonElement>("#page-rename");
  const form = must<HTMLFormElement>("#rename-form");
  const input = must<HTMLInputElement>("#rename-input");
  const cancel = must<HTMLButtonElement>("#rename-cancel");
  const narrow = globalThis.matchMedia?.(NARROW);

  let pages: PageInfo[] = [{ id: page, title: "", created: "", updated: "", strokes: 0 }];

  const current = (): PageInfo => pages.find((p) => p.id === page) ?? { id: page, title: "", created: "", updated: "", strokes: 0 };

  function paint(): void {
    list.replaceChildren(
      ...pages.map((p) => {
        const a = el("a", { text: pageLabel(p), attrs: { href: "?page=" + encodeURIComponent(p.id) } });
        if (p.id === page) a.setAttribute("aria-current", "page");
        return el("li", {}, [a]);
      }),
    );
    const label = pageLabel(current());
    title.textContent = label;
    document.title = "Lära: " + label;
  }

  // ---- open and closed: a collapsible column on a wide screen, a drawer on a narrow one ----

  const readCollapsed = (): boolean => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  };
  let open = narrow?.matches ? false : !readCollapsed();

  function setOpen(next: boolean, focus: boolean): void {
    open = next;
    nav.hidden = !open;
    document.body.classList.toggle("drawer-open", open && narrow?.matches === true);
    toggle.setAttribute("aria-expanded", String(open));
    if (!narrow?.matches) {
      try {
        localStorage.setItem(COLLAPSED_KEY, open ? "0" : "1");
      } catch {
        // The choice lasts until the page closes.
      }
    }
    if (focus) (open ? (list.querySelector<HTMLElement>("[aria-current]") ?? newButton) : toggle).focus();
  }
  setOpen(open, false);
  toggle.addEventListener("click", () => setOpen(!open, true));
  close.addEventListener("click", () => setOpen(false, true));
  nav.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && narrow?.matches) {
      e.preventDefault();
      setOpen(false, true);
    }
  });
  narrow?.addEventListener("change", () => setOpen(narrow.matches ? false : !readCollapsed(), false));

  // ---- the list, a new page, a rename ----

  async function load(): Promise<void> {
    const answer = await getJson(API_PAGES);
    if (ok(answer)) {
      const got = parsePageList(answer.body);
      pages = got.some((p) => p.id === page) ? got : [current(), ...got];
      note.textContent = "";
    } else {
      note.textContent = answer.status === null ? "The page list cannot be reached right now." : "This server does not keep a list of pages yet.";
    }
    paint();
  }

  newButton.addEventListener("click", async () => {
    newButton.disabled = true;
    const answer = await postJson(API_PAGES, "{}");
    const made = ok(answer) ? parsePageReply(answer.body) : undefined;
    newButton.disabled = false;
    if (made) {
      location.assign("?page=" + encodeURIComponent(made.id));
      return;
    }
    announce(answer.status === 404 ? "This server cannot make new pages yet." : "The new page was not made. Try again.");
  });

  renameButton.addEventListener("click", () => {
    form.hidden = false;
    renameButton.hidden = true;
    input.value = current().title;
    input.focus();
    input.select();
  });
  const endRename = (): void => {
    form.hidden = true;
    renameButton.hidden = false;
    renameButton.focus();
  };
  cancel.addEventListener("click", endRename);
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      endRename();
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const answer = await postJson(renamePath(page), renameBody(input.value));
    const renamed = ok(answer) ? parsePageReply(answer.body) : undefined;
    if (renamed) {
      pages = pages.map((p) => (p.id === renamed.id ? renamed : p));
      paint();
      announce("Renamed to " + pageLabel(renamed) + ".");
    } else {
      announce(answer.status === 404 ? "This server cannot rename pages yet." : "The page was not renamed. Try again.");
    }
    endRename();
  });

  paint();
  void load();
}
