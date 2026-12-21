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
import { changeOf, cursorAt, cursorPosition, type Entry, foldStrokes, isPurgedStub, isRecord, type Json, type LoggedEntry, MAX_PAYLOAD_BYTES, payloadBytes, sha256Hex, writerOrder } from "lara-delat";
import type { ChangeLog, IndexRow, LogFiles } from "./changelog.ts";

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

/** The most ops one POST /api/ops may carry. */
export const MAX_OPS = 200;

/** One op's answer, in the order the ops came. */
export type OpResult = { readonly id: string; readonly ok: true; readonly already?: true } | { readonly id: string; readonly ok: false; readonly error: string; readonly message: string };

/** What a page asks for to catch up: the strokes and hides since its cursor, and the cursor to ask from next. */
export interface StrokeChanges {
  /** Visible strokes added or shown after the cursor (all visible strokes without one), oldest first. */
  readonly strokes: readonly StrokeJson[];
  /** Ids hidden after the cursor and hidden still (all hidden ids without one). */
  readonly hidden: readonly string[];
  readonly cursor: string;
  readonly skipped: number;
  /**
   * Asked with held: the ink converted sections keep out of sight, left out of strokes and counted here instead, one row
   * per section (its strokes not hidden or purged, and their bytes as the log holds them). "Show my ink" fetches it.
   */
  readonly held?: readonly HeldCount[];
}

/** One section's kept ink, left out of a page's load: how many strokes, and their bytes. */
export interface HeldCount {
  readonly region: string;
  readonly count: number;
  readonly bytes: number;
}

export interface StrokeStore {
  /** Stores a stroke given as linje's JSON text. A stroke id already on the page is not stored again. */
  add(page: string, body: string): Promise<{ stored: boolean; id: string }>;
  hide(page: string, body: string): Promise<number>;
  show(page: string, body: string): Promise<number>;
  list(page: string): Promise<PageStrokes>;
  /**
   * Applies a batch of ops in one append: each add, hide or show is answered on its own, and one
   * bad op never fails the rest. inkStored false refuses the adds ("never-store").
   */
  applyOps(page: string, ops: readonly unknown[], options: { inkStored: boolean }): Promise<OpResult[]>;
  /** The page's strokes since a cursor this store gave (null: from the start). */
  changes(page: string, since: string | null, held?: ReadonlyMap<string, string>): Promise<StrokeChanges>;
  /** The visible strokes of a page with these ids (a section's kept ink, fetched by "Show my ink"), oldest first. */
  some(page: string, ids: ReadonlySet<string>): Promise<StrokeJson[]>;
}

const STROKE_KINDS: ReadonlySet<string> = new Set(["stroke.add", "stroke.hide", "stroke.show", "stroke.purge"]);
const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;
const refused = (id: string, error: string, message: string): OpResult => ({ id, ok: false, error, message });
/** One form for comparing two strokes, whatever version or key order they came in. */
const strokeText = (stroke: StrokeJson): string => JSON.stringify(stroke);

/** A stroke op checked, or the answer that refuses it. */
type Planned = { readonly at: number; readonly kind: "stroke.add"; readonly stroke: StrokeJson; readonly text: string } | { readonly at: number; readonly kind: "stroke.hide" | "stroke.show"; readonly id: string };

function plan(op: unknown, at: number, page: string, inkStored: boolean): Planned | OpResult {
  if (!isRecord(op)) return refused("", "bad-request", "an op must be an object");
  if (op.op === "add") {
    const outline = isRecord(op.stroke) && isShortId(op.stroke.id) ? op.stroke.id : "";
    if (!inkStored) return refused(outline, "ink-not-stored", "the settings say ink is never stored on the server");
    let stroke: StrokeJson;
    try {
      stroke = strokeToJson(strokeFromJson(op.stroke));
    } catch (e) {
      return refused(outline, "bad-request", (e as Error).message);
    }
    // The log reads back no entry larger than one change may be.
    if (payloadBytes({ v: 1, page, stroke: stroke as unknown as Json, meta: { seen: cursorAt(Number.MAX_SAFE_INTEGER) } }) > MAX_PAYLOAD_BYTES) {
      return refused(stroke.id, "too-large", "this stroke is larger than one change may be (256 KB); split it");
    }
    return { at, kind: "stroke.add", stroke, text: strokeText(stroke) };
  }
  if (op.op === "hide" || op.op === "show") {
    if (!isShortId(op.id)) return refused("", "bad-request", "id must be 1 to 128 characters");
    return { at, kind: op.op === "hide" ? "stroke.hide" : "stroke.show", id: op.id };
  }
  return refused(isShortId(op.id) ? op.id : "", "bad-request", 'op must be "add", "hide" or "show"');
}

/** A row that removes a stroke for good: a stroke.purge, or a stub in an add's place (lara-delat isPurgedStubAdd). */
const isPurgeRow = (row: IndexRow | undefined): boolean => row !== undefined && (row.kind === "stroke.purge" || (row.kind === "stroke.add" && row.stub));
/** A row after which a stroke is not shown: a hide, or a purge. */
const isOutRow = (row: IndexRow | undefined): boolean => row?.kind === "stroke.hide" || isPurgeRow(row);

/** Each stroke's first add and deciding hide or show (the last writer), from the index alone. A purge is the last word: no show after it counts. */
function strokeRows(rows: readonly IndexRow[], page: string): { firstAdd: Map<string, IndexRow>; lastToggle: Map<string, IndexRow>; purged: Set<string> } {
  const firstAdd = new Map<string, IndexRow>();
  const lastToggle = new Map<string, IndexRow>();
  const purged = new Set<string>();
  const prefix = "stroke:" + page + "/";
  for (const row of rows) {
    if (row.page !== page || !STROKE_KINDS.has(row.kind)) continue;
    // Only rows with stroke kinds reach here, so their targets name strokes.
    for (const t of row.targets) {
      if (!t.startsWith(prefix)) continue;
      const id = t.slice(prefix.length);
      if (row.kind === "stroke.add" && !row.stub) {
        if (!firstAdd.has(id)) firstAdd.set(id, row);
      } else if (isPurgeRow(row)) {
        if (row.kind === "stroke.add" && !firstAdd.has(id)) firstAdd.set(id, row);
        purged.add(id);
        lastToggle.set(id, row);
      } else if (!purged.has(id)) {
        // The last writer decides, not the last to arrive (page-life.ts), so every device ends the same.
        const had = lastToggle.get(id);
        if (had === undefined || writerOrder(had, row) <= 0) lastToggle.set(id, row);
      }
    }
  }
  return { firstAdd, lastToggle, purged };
}

/** linje's reading of a stroke outline, the form every stored stroke is compared in. */
export const readLinjeStroke = (outline: Json): StrokeJson => strokeToJson(strokeFromJson(outline));

/** Folds a page's entries into its visible strokes (lara-delat's foldStrokes, read by linje). A repeated add keeps the first. */
export function foldEntries(entries: readonly LoggedEntry[], page: string): PageStrokes {
  const f = foldStrokes(entries, page, readLinjeStroke);
  return { strokes: f.strokes, skipped: f.skipped };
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
    async applyOps(page, ops, { inkStored }) {
      checkPage(page);
      const results: (OpResult | null)[] = ops.map(() => null);
      const planned: Planned[] = [];
      ops.forEach((op, i) => {
        const p = plan(op, i, page, inkStored);
        if ("ok" in p) results[i] = p;
        else planned.push(p);
      });
      /** Adds of an id the page already holds: answered from the stored stroke once the write is done. */
      const stored: { at: number; id: string; text: string }[] = [];
      await log.appendLocal((turn) => {
        const out: Entry[] = [];
        const seen = cursorAt(turn.head);
        const inBatch = new Map<string, string>();
        let added: ReadonlySet<string> | null = null;
        let purged: ReadonlySet<string> | null = null;
        let toggle: { kind: string; ids: string[] } | null = null;
        const flush = (): void => {
          if (toggle !== null) out.push(entry(MAC_PAGE_DEVICE, turn.nextSeq(MAC_PAGE_DEVICE), toggle.kind, { v: 1, page, ids: toggle.ids, meta: { seen } }));
          toggle = null;
        };
        for (const p of planned) {
          if (p.kind !== "stroke.add") {
            // Hides and shows in a row are one entry, in their order; the fold reads it the same.
            if (toggle === null || toggle.kind !== p.kind) {
              flush();
              toggle = { kind: p.kind, ids: [] };
            }
            toggle.ids.push(p.id);
            results[p.at] = { id: p.id, ok: true };
            continue;
          }
          const id = p.stroke.id;
          // Removed for good: never stored again, and never answered "already", whatever its content. A compacted
          // log no longer holds the content to compare, so the answer is the same before and after compaction.
          // Only an id some entry already names can be purged, so the scan runs for a re-add alone, as below.
          if (turn.has("stroke:" + page + "/" + id) && (purged ??= strokeRows(log.rows(), page).purged).has(id)) {
            results[p.at] = refused(id, "conflict", "the stroke " + id + " was removed for good; it is not stored again");
            continue;
          }
          const twin = inBatch.get(id);
          if (twin !== undefined) {
            results[p.at] = twin === p.text ? { id, ok: true, already: true } : refused(id, "conflict", "this batch adds the stroke " + id + " twice with different content; the first stays");
            continue;
          }
          const target = "stroke:" + page + "/" + id;
          // A hide can come before its add (by sync), so only an add counts as holding the stroke.
          if (turn.has(target) && (added ??= new Set(strokeRows(log.rows(), page).firstAdd.keys())).has(id)) {
            stored.push({ at: p.at, id, text: p.text });
            continue;
          }
          flush();
          inBatch.set(id, p.text);
          out.push(entry(MAC_PAGE_DEVICE, turn.nextSeq(MAC_PAGE_DEVICE), "stroke.add", { v: 1, page, stroke: p.stroke as unknown as Json, meta: { seen } }));
          results[p.at] = { id, ok: true };
        }
        flush();
        return out;
      });
      if (stored.length > 0) {
        const wanted = new Set(stored.map((s) => "stroke:" + page + "/" + s.id));
        const first = new Map<string, string>();
        for (const { entry: e } of await log.select((row) => row.kind === "stroke.add" && row.page === page && row.targets.some((t) => wanted.has(t)))) {
          try {
            const change = changeOf(e);
            // A purged stroke's stub is no stroke: the add of a purged id stays dropped, as the fold drops it.
            if (change?.kind !== "stroke.add" || isPurgedStub(change.stroke)) continue;
            const s = strokeToJson(strokeFromJson(change.stroke));
            if (!first.has(s.id)) first.set(s.id, strokeText(s));
          } catch {
            // The fold skips an add that does not read, so the next one is the stored stroke.
          }
        }
        for (const s of stored) {
          const have = first.get(s.id);
          results[s.at] =
            have === undefined || have === s.text ? { id: s.id, ok: true, already: true } : refused(s.id, "conflict", "a different stroke " + s.id + " is already stored; the stored one stays");
        }
      }
      return results as OpResult[];
    },
    async changes(page, since, held) {
      checkPage(page);
      let pos = 0;
      if (since !== null) {
        const p = cursorPosition(since);
        if (p === null || p > log.head()) throw new StoreInputError("since must be a cursor this server gave; ask again without since");
        pos = p;
      }
      // The index as it is now; the cursor answered is its end, so nothing after it is missed.
      const rows = log.rows().slice();
      const cursor = cursorAt(rows.at(-1)?.at ?? 0);
      const { firstAdd, lastToggle } = strokeRows(rows, page);
      const hidden: string[] = [];
      for (const [id, row] of lastToggle) if (isOutRow(row) && row.at > pos) hidden.push(id);
      const send = new Set<string>();
      for (const [id, add] of firstAdd) {
        const t = lastToggle.get(id);
        if (isOutRow(t)) continue;
        if (add.at > pos || (t !== undefined && t.at > pos)) send.add(id);
      }
      // Kept ink a converted section holds out of sight: counted, never sent with the page.
      let heldCounts: HeldCount[] | undefined;
      if (held !== undefined) {
        const tally = new Map<string, { count: number; bytes: number }>();
        for (const [id, add] of firstAdd) {
          const region = held.get(id);
          if (region === undefined) continue;
          send.delete(id);
          const t = lastToggle.get(id);
          if (isOutRow(t)) continue;
          const c = tally.get(region) ?? { count: 0, bytes: 0 };
          c.count += 1;
          c.bytes += add.bytes;
          tally.set(region, c);
        }
        heldCounts = [...tally].map(([region, c]) => ({ region, count: c.count, bytes: c.bytes }));
      }
      const prefix = "stroke:" + page + "/";
      const entries = send.size === 0 ? [] : await log.select((row) => row.kind === "stroke.add" && row.page === page && row.targets.some((t) => t.startsWith(prefix) && send.has(t.slice(prefix.length))));
      const byId = new Map<string, { at: number; stroke: StrokeJson }>();
      let skipped = 0;
      for (const { at, entry: e } of entries) {
        try {
          const change = changeOf(e);
          // A purged stroke's stub is its purge (never sent; isOutRow above), neither a stroke nor unreadable.
          if (change?.kind !== "stroke.add" || isPurgedStub(change.stroke)) continue;
          const s = strokeToJson(strokeFromJson(change.stroke));
          if (!byId.has(s.id)) byId.set(s.id, { at, stroke: s });
        } catch {
          skipped += 1;
        }
      }
      const strokes = [...byId.values()].sort((a, b) => a.at - b.at).map((s) => s.stroke);
      return { strokes, hidden, cursor, skipped, ...(heldCounts !== undefined ? { held: heldCounts } : {}) };
    },
    async some(page, ids) {
      checkPage(page);
      if (ids.size === 0) return [];
      const { firstAdd, lastToggle } = strokeRows(log.rows(), page);
      const want = new Set<string>();
      for (const id of ids) {
        const t = lastToggle.get(id);
        if (firstAdd.has(id) && !isOutRow(t)) want.add("stroke:" + page + "/" + id);
      }
      const byId = new Map<string, { at: number; stroke: StrokeJson }>();
      for (const { at, entry: e } of await log.select((row) => row.kind === "stroke.add" && row.page === page && row.targets.some((t) => want.has(t)))) {
        try {
          const change = changeOf(e);
          if (change?.kind !== "stroke.add" || isPurgedStub(change.stroke)) continue;
          const s = strokeToJson(strokeFromJson(change.stroke));
          if (!byId.has(s.id)) byId.set(s.id, { at, stroke: s });
        } catch {
          // A stroke that does not read is left where it is.
        }
      }
      return [...byId.values()].sort((a, b) => a.at - b.at).map((s) => s.stroke);
    },
  };
}

/** A uuid made from a hash, so the same legacy line (or the same talk set aside) always gets the same entry id. */
export async function derivedUuid(text: string): Promise<string> {
  const h = await sha256Hex(new TextEncoder().encode(text));
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-8" + h.slice(13, 16) + "-" + ((parseInt(h[16]!, 16) & 3) | 8).toString(16) + h.slice(17, 20) + "-" + h.slice(20, 32);
}

/** The entry id of one line of a page's earlier file. */
const legacyId = (page: string, line: number): Promise<string> => derivedUuid("lara-legacy\n" + page + "\n" + line);

/**
 * Whether data/<page>.jsonl is proven to be the file this page's strokes were first read from (importLegacy): the log
 * holds, for this page, the entry one of its stroke lines makes, and no line of it is anything but a stroke change. A
 * ledger (ledger*.jsonl), and any file the import took nothing from, is not.
 */
export async function importedFrom(options: { dir: string; files: Pick<LogFiles, "readAll">; log: Pick<ChangeLog, "rows">; page: string }): Promise<boolean> {
  const { page } = options;
  if (!isPageId(page) || page.startsWith("ledger")) return false;
  const raw = await options.files.readAll(join(options.dir, page + ".jsonl"));
  if (raw === null) return false;
  const held = new Set(options.log.rows().filter((r) => r.page === page).map((r) => r.id));
  let proven = false;
  const lines = new TextDecoder().decode(raw).split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.trim() === "") continue;
    let r: unknown;
    try {
      r = JSON.parse(lines[i]!);
    } catch {
      // A line cut short, as the import passes it over.
      continue;
    }
    if (!isRecord(r) || !["add", "hide", "show"].includes(r.op as string)) return false;
    proven ||= held.has(await legacyId(page, i));
  }
  return proven;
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
        const id = await legacyId(page, i);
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
