#!/usr/bin/env bun
/**
 * Bringing back deleted pages and erased ink on a notebook whose server is running, by asking that server.
 *
 *   bun scripts/pages-recover.ts list                                  deleted pages: id, title, ink, sections, times
 *   bun scripts/pages-recover.ts restore <page-id>... [--dry-run]      writes page.restore for each
 *   bun scripts/pages-recover.ts show-strokes <page-id> --last <n> [--dry-run]
 *                                                                      writes stroke.show for the n strokes hidden last
 *   bun scripts/pages-recover.ts list-purged                           notes deleted for good that a safety copy still holds
 *   bun scripts/pages-recover.ts recover <page-id>... [--dry-run]      brings each back as a new note, from those copies
 *   --server <url>   the running lara-server on this Mac (default http://127.0.0.1:8790); loopback only
 *
 * Why through the server and never the file: the server holds the change log's index in memory and appends to
 * data/log/changes.jsonl from one queue in its own process, with no lock another process could take. A second
 * writer would give two entries the same arrival position. So every write here is one of the server's own /api/
 * calls (POST /api/pages/<id>/restore, /show and /recover), which go through its own append path: the same
 * checks, the same queue, the same log. A server too old to have those calls is refused, not worked around.
 *
 * A note deleted for good is kept in the safety copies beside the log for 30 days (lara-server CONTRACT.md, "Deleted for
 * good"): its own lines, what was written to it late from a device that was away, and what was asked of the tutor about
 * it. recover reads them through the server (recover.ts there) and makes a new note of them; the old id stays deleted on
 * every device. Run twice, it makes two notes.
 *
 * It prints no ink and no text of a page: only ids, titles, counts and times. It sends nothing off this Mac.
 */

import { ACCEPT_FORMAT } from "../apps/lara-delat/src/format.ts";

export interface RecoverDeps {
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
  readonly out: (line: string) => void;
}

const DEFAULT_SERVER = "http://127.0.0.1:8790";

export const USAGE = `usage:
  bun scripts/pages-recover.ts list [--server <url>]
  bun scripts/pages-recover.ts restore <page-id>... [--dry-run] [--server <url>]
  bun scripts/pages-recover.ts show-strokes <page-id> --last <n> [--dry-run] [--server <url>]
  bun scripts/pages-recover.ts list-purged [--server <url>]
  bun scripts/pages-recover.ts recover <page-id>... [--dry-run] [--server <url>]`;

const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The server's address, when it is on this Mac only (127.0.0.1, ::1 or localhost, over http). */
export function loopbackBase(given: string): string | null {
  let url: URL;
  try {
    url = new URL(given);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username !== "" || url.password !== "") return null;
  return url.origin;
}

interface Args {
  readonly command: string;
  readonly ids: string[];
  readonly server: string;
  readonly dryRun: boolean;
  readonly last: number | null;
}

function parseArgs(argv: readonly string[]): Args | string {
  const ids: string[] = [];
  let server = DEFAULT_SERVER;
  let dryRun = false;
  let last: number | null = null;
  const [command, ...rest] = argv;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "--dry-run") dryRun = true;
    else if (a === "--server") server = rest[++i] ?? "";
    else if (a === "--last") {
      const n = Number(rest[++i]);
      if (!Number.isSafeInteger(n) || n < 1) return "--last needs a whole number from 1";
      last = n;
    } else if (a.startsWith("--")) return "unknown flag " + a;
    else if (!PAGE_ID.test(a)) return "not a page id: " + a;
    else ids.push(a);
  }
  if (command === undefined || !["list", "restore", "show-strokes", "list-purged", "recover"].includes(command)) return USAGE;
  if ((command === "restore" || command === "recover") && ids.length === 0) return command + " needs one or more page ids";
  if (command === "show-strokes" && (ids.length !== 1 || last === null)) return "show-strokes needs one page id and --last <n>";
  return { command, ids, server, dryRun, last };
}

interface PageRow {
  readonly id: string;
  readonly title: string;
  readonly strokes: number;
  readonly updated: number;
  readonly removed?: number;
}

/** A note deleted for good, as GET /api/pages/recoverable lists it. */
interface PurgedRow {
  readonly id: string;
  readonly title: string | null;
  readonly strokes: number;
  readonly purged: number;
}

interface Answer {
  readonly error?: string;
  readonly message?: string;
  /** Of /recover: the new note. */
  readonly page?: string;
  readonly title?: string;
  readonly strokes?: number;
  readonly talks?: number;
}

const when = (ms: number | undefined): string => (typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : "-");

/** Runs one command; resolves the exit code. */
export async function run(argv: readonly string[], deps: RecoverDeps): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    deps.out(args);
    return 2;
  }
  const base = loopbackBase(args.server);
  if (base === null) {
    deps.out("refused: --server must be http on this Mac (127.0.0.1, ::1 or localhost): " + args.server);
    return 2;
  }
  const get = async (path: string): Promise<unknown> => {
    const res = await deps.fetch(base + path, { headers: { Accept: ACCEPT_FORMAT } });
    if (!res.ok) throw new Error("GET " + path + " answered " + res.status);
    return res.json();
  };
  const post = async (path: string, body: unknown): Promise<{ status: number; body: Answer }> => {
    const res = await deps.fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: ACCEPT_FORMAT, Origin: base }, body: JSON.stringify(body) });
    return { status: res.status, body: ((await res.json().catch(() => ({}))) ?? {}) as Answer };
  };

  let listed: { pages: PageRow[]; removed: PageRow[] };
  try {
    const answer = (await get("/api/pages")) as { pages?: unknown; removed?: unknown };
    if (!Array.isArray(answer.removed)) {
      deps.out("refused: this server is older than this tool (GET /api/pages names no removed pages). Restart it from the updated folder first.");
      return 1;
    }
    listed = { pages: (answer.pages as PageRow[]) ?? [], removed: answer.removed as PageRow[] };
  } catch (e) {
    deps.out("refused: no lara-server answered at " + base + " (" + (e as Error).message + "). Start it, then run this again.");
    return 1;
  }
  const removed = new Map(listed.removed.map((p) => [p.id, p]));

  if (args.command === "list-purged" || args.command === "recover") {
    let held: PurgedRow[];
    try {
      const answer = (await get("/api/pages/recoverable")) as { recoverable?: PurgedRow[] };
      if (!Array.isArray(answer.recoverable)) throw new Error("no list");
      held = answer.recoverable;
    } catch (e) {
      deps.out("refused: this server cannot bring back notes deleted for good (" + (e as Error).message + "). Restart it from the updated folder first.");
      return 1;
    }
    if (args.command === "list-purged") {
      if (held.length === 0) deps.out("No safety copy holds a note deleted for good.");
      else deps.out("id\ttitle\tstrokes\tdeleted for good");
      for (const p of held) deps.out([p.id, JSON.stringify(p.title), p.strokes, when(p.purged)].join("\t"));
      return 0;
    }
    let failed = 0;
    for (const id of args.ids) {
      const p = held.find((x) => x.id === id);
      if (p === undefined) {
        deps.out(id + ": no safety copy holds a note of this id deleted for good; nothing was done");
        failed += 1;
      } else if (args.dryRun) deps.out(id + ": would bring back " + JSON.stringify(p.title) + " (" + p.strokes + " strokes) as a new note");
      else {
        const r = await post("/api/pages/" + encodeURIComponent(id) + "/recover", {});
        if (r.status === 200) deps.out(id + ": brought back " + JSON.stringify(r.body.title) + " (" + r.body.strokes + " strokes, " + r.body.talks + " tutor questions) as " + r.body.page);
        else {
          deps.out(id + ": not brought back: " + r.status + " " + (r.body.message ?? ""));
          failed += 1;
        }
      }
    }
    return failed === 0 ? 0 : 1;
  }

  if (args.command === "list") {
    if (listed.removed.length === 0) {
      deps.out("No deleted pages.");
      return 0;
    }
    deps.out("id\ttitle\tvisible strokes\tconverted sections\tlast change\tdeleted");
    for (const p of listed.removed) {
      let converted = "-";
      try {
        const canvas = (await get("/api/canvas?page=" + encodeURIComponent(p.id))) as { regions?: { state?: string }[] };
        converted = String((canvas.regions ?? []).filter((r) => r.state === "converted").length);
      } catch {
        // A server without the canvas: the count is not known.
      }
      deps.out([p.id, JSON.stringify(p.title), p.strokes, converted, when(p.updated), when(p.removed)].join("\t"));
    }
    return 0;
  }

  if (args.command === "restore") {
    let failed = 0;
    for (const id of args.ids) {
      const p = removed.get(id);
      if (p === undefined) {
        deps.out(id + ": not a deleted page; left as it is");
        failed += 1;
        continue;
      }
      if (args.dryRun) {
        deps.out(id + ": would restore " + JSON.stringify(p.title) + " (" + p.strokes + " strokes)");
        continue;
      }
      const r = await post("/api/pages/" + encodeURIComponent(id) + "/restore", {});
      if (r.status === 200) deps.out(id + ": restored " + JSON.stringify(p.title));
      else {
        deps.out(id + ": not restored: " + r.status + " " + (r.body.message ?? ""));
        failed += 1;
      }
    }
    return failed === 0 ? 0 : 1;
  }

  // show-strokes
  const id = args.ids[0]!;
  if (removed.has(id)) {
    deps.out(id + ": this page is deleted; restore it first, then bring its ink back");
    return 1;
  }
  let groups: { time: number; ids: string[] }[];
  try {
    groups = (((await get("/api/pages/" + encodeURIComponent(id) + "/erased")) as { erased?: { time: number; ids: string[] }[] }).erased ?? []).slice().sort((a, b) => b.time - a.time);
  } catch (e) {
    deps.out(id + ": erased ink could not be read: " + (e as Error).message);
    return 1;
  }
  const picked: string[] = [];
  for (const g of groups) for (const s of g.ids) if (picked.length < args.last!) picked.push(s);
  if (picked.length === 0) {
    deps.out(id + ": no ink hidden in the last 30 days");
    return 0;
  }
  if (args.dryRun) {
    deps.out(id + ": would bring back " + picked.length + " strokes, hidden from " + when(groups.at(-1)?.time) + " to " + when(groups[0]?.time));
    return 0;
  }
  const r = await post("/api/pages/" + encodeURIComponent(id) + "/show", { ids: picked });
  if (r.status !== 200) {
    deps.out(id + ": not brought back: " + r.status + " " + (r.body.message ?? ""));
    return 1;
  }
  deps.out(id + ": brought back " + picked.length + " strokes");
  return 0;
}

if (import.meta.main) {
  process.exit(await run(process.argv.slice(2), { fetch: (url, init) => fetch(url, init), out: (line) => console.log(line) }));
}
