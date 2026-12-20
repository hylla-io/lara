/**
 * The notebook's first choice, before anything is drawn: which page to open when the link names none (page-safety.ts
 * chooseStart). The link is then rewritten to name it (history.replaceState, no reload), so Back, a reload and a
 * bookmark all keep it. Inside ro the page's server is the device's own (applet-api.ts), so the choice needs no Mac.
 */
import { API_PAGES, parsePageReply } from "./api.ts";
import { appletParts } from "./applet-boot.ts";
import { deviceKeep } from "./device-keep.ts";
import { getJson, ok, postJson } from "./dom.ts";
import { chooseStart, LAST_PAGE_KEY, parsePagesAnswer } from "./page-safety.ts";

/** The longest the list of pages is waited for; then the page last opened here is opened as it is. */
const START_WAIT_MS = 4000;

const within = <T,>(p: Promise<T>, ms: number, late: T): Promise<T> => Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(late), ms))]);

/** The page id to open; the link is made to name it. "p1" only when nothing can be read nor made, and none was kept. */
export async function startPageId(params: URLSearchParams): Promise<string> {
  const asked = params.get("page");
  // Inside ro the device's own server must answer the list: it is put in place before the first call.
  if (asked === null) appletParts();
  const id = await chooseStart({
    asked,
    pages: async () => {
      const answer = await within(getJson(API_PAGES), START_WAIT_MS, { status: null, body: null });
      return ok(answer) ? { live: parsePagesAnswer(answer.body).pages } : null;
    },
    lastOpened: () => deviceKeep.load(LAST_PAGE_KEY).catch(() => null),
    make: async () => {
      const made = await postJson(API_PAGES, "{}");
      return ok(made) ? (parsePageReply(made.body)?.id ?? null) : null;
    },
  });
  const page = id ?? "p1";
  if (params.get("page") !== page) {
    params.set("page", page);
    history.replaceState(history.state, "", "?" + params.toString() + location.hash);
  }
  return page;
}
