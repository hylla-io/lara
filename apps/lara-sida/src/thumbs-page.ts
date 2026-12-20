/**
 * The notebook's one hook for the Library (library-thumbs.ts): `thumbnails.settled` when the page's
 * edits have settled and `thumbnails.pageLeft` when it is left. A preview drawn is sent with PUT
 * /api/library/thumb (answered on the device inside ro, so it is kept with the Mac off); one sent while
 * the page is being left goes with keepalive so it outlives the page. A send that fails forgets the
 * signature, so the next settle tries again.
 */
import { deviceKeep } from "./device-keep.ts";
import { API_LIBRARY_THUMB, LAST_NOTE_KEY } from "./library-data.ts";
import { createThumbs, makeThumb, sigKey, type ThumbSnapshot, type Thumbs } from "./library-thumbs.ts";
import { send } from "./transport.ts";

export type { ThumbSnapshot };

const local = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // A private window keeps nothing: the preview is drawn again next time.
    }
  },
};

/** Sends a drawn preview; resolves whether the server (or the device, inside ro) kept it. */
export async function sendThumb(page: string, s: ThumbSnapshot, leaving: boolean): Promise<boolean> {
  const t = makeThumb(s);
  if (t === null) return false;
  try {
    const res = await send(API_LIBRARY_THUMB, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ of: page, png: t.png, paper: t.paper, strokes: t.strokes }),
      ...(leaving ? { keepalive: true } : {}),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export const thumbnails: Thumbs = createThumbs({
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  kept: { get: local.get, set: local.set },
  make: (page, s, leaving) => {
    void sendThumb(page, s, leaving).then((kept) => {
      if (!kept && !leaving) local.set(sigKey(page), null);
    });
  },
  remember: (page) => void deviceKeep.set(LAST_NOTE_KEY, page),
});
