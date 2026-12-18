/**
 * The stroke store the page uses through /api/strokes, folded onto the change log: a stroke the
 * page adds becomes a "stroke.add" entry from device "mac-page", a hide or show a "stroke.hide"
 * or "stroke.show" entry, so the page's strokes and the strokes that arrive by sync are one
 * history. A page's strokes are its entries folded in arrival order.
 *
 * Folders written by the earlier per-page store (data/<page>.jsonl) are read in once by
 * importLegacy, with ids derived from the file and line, so a second import adds nothing.
 */
import { join } from "node:path";
import { decodeStroke, strokeFromJson, type StrokeJson, strokeToJson } from "linje";
import { isPageId, parseIds } from "lara-sida";
import { changeOf, cursorAt, type Entry, type Json, type LoggedEntry, sha256Hex } from "lara-delat";
import type { ChangeLog, LogFiles } from "./changelog.ts";

/** The device id of the Mac's own page in the change log. */
export const MAC_PAGE_DEVICE = "mac-page";

/** A request the store refuses; the server answers 400 with the message. */
export class StoreInputError extends Error {
  override name = "StoreInputError";
}

export interface PageStrokes {
  /** Visible strokes, oldest first. */
  readonly strokes: readonly StrokeJson[];
  /** Entries that could not be read, such as a stroke linje refuses. */
  readonly skipped: number;
}

export interface StrokeStore {
  /** Stores a stroke given as linje's JSON text. A stroke id already on the page is not stored again. */
  add(page: string, body: string): Promise<{ stored: boolean; id: string }>;
  hide(page: string, body: string): Promise<number>;
  show(page: string, body: string): Promise<number>;
  list(page: string): Promise<PageStrokes>;
}

/** Folds a page's entries into its visible strokes. A repeated add keeps the first. */
export function foldEntries(entries: readonly LoggedEntry[], page: string): PageStrokes {
  const order: string[] = [];
  const strokes = new Map<string, StrokeJson>();
  const hidden = new Set<string>();
  let skipped = 0;
  for (const { entry } of entries) {
    try {
      const change = changeOf(entry);
      // Settings and the hand belong to no page.
      if (change === null || !("page" in change) || change.page !== page) continue;
      if (change.kind === "stroke.add") {
        const stroke = strokeToJson(strokeFromJson(change.stroke));
        if (!strokes.has(stroke.id)) {
          strokes.set(stroke.id, stroke);
          order.push(stroke.id);
        }
      } else if (change.kind === "stroke.hide") for (const id of change.ids) hidden.add(id);
      else if (change.kind === "stroke.show") for (const id of change.ids) hidden.delete(id);
    } catch {
      skipped += 1;
    }
  }
  return { strokes: order.filter((id) => !hidden.has(id)).map((id) => strokes.get(id)!), skipped };
}

export function createStrokeStore(options: { log: ChangeLog; now: () => number; newId: () => string }): StrokeStore {
  const { log } = options;

  const checkPage = (page: string): void => {
    if (!isPageId(page)) throw new StoreInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
  };

  const entry = (device: string, seq: number, kind: string, payload: Json): Entry => ({ id: options.newId(), device, seq, time: options.now(), kind, payload });

  const ids = (body: string): string[] => {
    try {
      return parseIds(body);
    } catch (e) {
      throw new StoreInputError((e as Error).message);
    }
  };

  // The page writes after reading the page's strokes, so it has seen the log up to its head.
  const toggle = async (page: string, body: string, kind: "stroke.hide" | "stroke.show"): Promise<number> => {
    checkPage(page);
    const list = ids(body);
    if (list.length === 0) return 0;
    await log.appendLocal((turn) => [entry(MAC_PAGE_DEVICE, turn.nextSeq(MAC_PAGE_DEVICE), kind, { v: 1, page, ids: list, meta: { seen: cursorAt(turn.head) } })]);
    return list.length;
  };

  return {
    async add(page, body) {
      checkPage(page);
      let stroke: StrokeJson;
      try {
        stroke = strokeToJson(decodeStroke(body));
      } catch (e) {
        throw new StoreInputError((e as Error).message);
      }
      const result = await log.appendLocal((turn) =>
        turn.has("stroke:" + page + "/" + stroke.id)
          ? []
          : [entry(MAC_PAGE_DEVICE, turn.nextSeq(MAC_PAGE_DEVICE), "stroke.add", { v: 1, page, stroke: stroke as unknown as Json, meta: { seen: cursorAt(turn.head) } })],
      );
      return { stored: result.added.length > 0, id: stroke.id };
    },
    hide: (page, body) => toggle(page, body, "stroke.hide"),
    show: (page, body) => toggle(page, body, "stroke.show"),
    async list(page) {
      checkPage(page);
      return foldEntries(await log.entriesOfPage(page), page);
    },
  };
}

/** A uuid made from a hash, so the same legacy line always gets the same entry id. */
async function derivedUuid(text: string): Promise<string> {
  const h = await sha256Hex(new TextEncoder().encode(text));
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-8" + h.slice(13, 16) + "-" + ((parseInt(h[16]!, 16) & 3) | 8).toString(16) + h.slice(17, 20) + "-" + h.slice(20, 32);
}

/**
 * Reads the earlier per-page files (data/<page>.jsonl) into the log as "mac-page" entries.
 * The old files stay where they are. Returns the number of entries added.
 */
export async function importLegacy(options: { dir: string; files: LogFiles; log: ChangeLog; now: () => number }): Promise<{ added: number; skipped: number }> {
  let added = 0;
  let skipped = 0;
  const decoder = new TextDecoder();
  for (const name of (await options.files.list(options.dir)).sort()) {
    const page = name.endsWith(".jsonl") ? name.slice(0, -6) : "";
    if (!isPageId(page)) continue;
    const text = decoder.decode((await options.files.readAll(join(options.dir, name))) ?? new Uint8Array());
    const records: Array<{ id: string; kind: string; payload: Json }> = [];
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.trim() === "") continue;
      try {
        const r = JSON.parse(line) as Record<string, unknown>;
        const id = await derivedUuid("lara-legacy\n" + page + "\n" + i);
        if (r.op === "add") {
          const stroke = strokeToJson(strokeFromJson(r.stroke));
          records.push({ id, kind: "stroke.add", payload: { v: 1, page, stroke: stroke as unknown as Json } });
        } else if (r.op === "hide" || r.op === "show") {
          const ids = parseIds(JSON.stringify({ ids: r.ids }));
          records.push({ id, kind: r.op === "hide" ? "stroke.hide" : "stroke.show", payload: { v: 1, page, ids } });
        } else skipped += 1;
      } catch {
        skipped += 1;
      }
    }
    const result = await options.log.appendLocal((turn) =>
      records
        .filter((r) => !turn.hasId(r.id))
        .map((r) => ({ id: r.id, device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind: r.kind, payload: r.payload })),
    );
    added += result.added.length;
  }
  return { added, skipped };
}
