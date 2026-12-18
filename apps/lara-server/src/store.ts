/**
 * The stroke store: one JSON-lines file per page under the data folder. Each line is one
 * record: a stroke added, or ids hidden or shown again (erase, undo, clear). The file only
 * grows, so the Mac keeps everything written. The file system is behind StoreFiles, so the
 * logic is tested with an in-memory fake.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeStroke, strokeFromJson, type StrokeJsonV1, strokeToJson } from "linje";
import { isPageId, parseIds } from "lara-sida";

export type StoreRecord =
  | { readonly op: "add"; readonly stroke: StrokeJsonV1 }
  | { readonly op: "hide"; readonly ids: readonly string[] }
  | { readonly op: "show"; readonly ids: readonly string[] };

export interface StoreFiles {
  /** Appends text to a file, making its folder when needed. */
  append(path: string, text: string): Promise<void>;
  /** A file's text, or null when it does not exist. */
  read(path: string): Promise<string | null>;
}

export const nodeFiles: StoreFiles = {
  async append(path, text) {
    await mkdir(join(path, ".."), { recursive: true });
    await appendFile(path, text, { encoding: "utf8", mode: 0o600 });
  },
  async read(path) {
    try {
      return await readFile(path, "utf8");
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return null;
      throw e;
    }
  },
};

/** A request the store refuses; the server answers 400 with the message. */
export class StoreInputError extends Error {
  override name = "StoreInputError";
}

export interface PageStrokes {
  /** Visible strokes, oldest first. */
  readonly strokes: readonly StrokeJsonV1[];
  /** Lines that could not be read, such as a line cut short by a crash. */
  readonly skipped: number;
}

/** Folds a page's file text into its visible strokes. A repeated add keeps the first. */
export function foldRecords(text: string): PageStrokes & { readonly ids: ReadonlySet<string> } {
  const order: string[] = [];
  const strokes = new Map<string, StrokeJsonV1>();
  const hidden = new Set<string>();
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const r = JSON.parse(line) as Record<string, unknown>;
      if (r.op === "add") {
        const stroke = strokeToJson(strokeFromJson(r.stroke));
        if (!strokes.has(stroke.id)) {
          strokes.set(stroke.id, stroke);
          order.push(stroke.id);
        }
      } else if (r.op === "hide" || r.op === "show") {
        for (const id of parseIds(JSON.stringify({ ids: r.ids }))) {
          if (r.op === "hide") hidden.add(id);
          else hidden.delete(id);
        }
      } else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  const visible = order.filter((id) => !hidden.has(id)).map((id) => strokes.get(id)!);
  return { strokes: visible, skipped, ids: new Set(order) };
}

export interface StrokeStore {
  /** Stores a stroke given as linje's JSON text. A stroke id already stored is not stored again. */
  add(page: string, body: string): Promise<{ stored: boolean; id: string }>;
  hide(page: string, body: string): Promise<number>;
  show(page: string, body: string): Promise<number>;
  list(page: string): Promise<PageStrokes>;
}

export function createStrokeStore(options: { dir: string; files?: StoreFiles }): StrokeStore {
  const files = options.files ?? nodeFiles;
  const known = new Map<string, Set<string>>();
  // Writes to one page run one after another, so the duplicate check and the append agree.
  const queues = new Map<string, Promise<unknown>>();

  const fileOf = (page: string): string => {
    if (!isPageId(page)) throw new StoreInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
    return join(options.dir, page + ".jsonl");
  };

  const serial = <T>(page: string, work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(page) ?? Promise.resolve()).then(work, work);
    queues.set(page, run.catch(() => undefined));
    return run;
  };

  const idsOf = async (page: string): Promise<Set<string>> => {
    let ids = known.get(page);
    if (!ids) {
      ids = new Set(foldRecords((await files.read(fileOf(page))) ?? "").ids);
      known.set(page, ids);
    }
    return ids;
  };

  const write = (page: string, record: StoreRecord): Promise<void> => files.append(fileOf(page), JSON.stringify(record) + "\n");

  const decode = (body: string): StrokeJsonV1 => {
    try {
      return strokeToJson(decodeStroke(body));
    } catch (e) {
      throw new StoreInputError((e as Error).message);
    }
  };

  const ids = (body: string): string[] => {
    try {
      return parseIds(body);
    } catch (e) {
      throw new StoreInputError((e as Error).message);
    }
  };

  return {
    add(page, body) {
      fileOf(page);
      const stroke = decode(body);
      return serial(page, async () => {
        const seen = await idsOf(page);
        if (seen.has(stroke.id)) return { stored: false, id: stroke.id };
        await write(page, { op: "add", stroke });
        seen.add(stroke.id);
        return { stored: true, id: stroke.id };
      });
    },
    hide(page, body) {
      fileOf(page);
      const list = ids(body);
      return serial(page, async () => (list.length === 0 ? 0 : (await write(page, { op: "hide", ids: list }), list.length)));
    },
    show(page, body) {
      fileOf(page);
      const list = ids(body);
      return serial(page, async () => (list.length === 0 ? 0 : (await write(page, { op: "show", ids: list }), list.length)));
    },
    list(page) {
      const path = fileOf(page);
      return serial(page, async () => {
        const { strokes, skipped } = foldRecords((await files.read(path)) ?? "");
        return { strokes, skipped };
      });
    },
  };
}
