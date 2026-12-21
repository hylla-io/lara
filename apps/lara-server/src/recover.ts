/**
 * Bringing back a note deleted for good, by hand, while the safety copies still hold it (CONTRACT.md, "Deleted for good").
 * No screen offers it: scripts/pages-recover.ts asks the running server.
 *
 * What the copies hold of the note (changelog.ts purgedLines: its lines as they were, and whatever was written to it
 * late) is written again as a new note, by the Mac: the purge names the old id for ever, so the old note stays gone on
 * every device and the new one syncs to all of them as any note does. Kept as it was: every stroke, hide and show, the
 * sections, results and their times, the preview, the Library pin. Changed: the page id, each entry's own id (and where
 * another entry names it as the version it replaces), and a time later than now, which becomes now: these are the Mac's own
 * entries, and the newest time the Mac wrote names its later safety copies. Left out: the marks that deleted it. The last
 * entry is a restore, so original ink kept for a time has its full time again. What was asked of the tutor about it goes
 * back to the tutor.
 */
import { cursorAt, type Entry, isPageMark, isPageWriteKind, isRecord, type Json, KIND_PAGE_CREATE, KIND_PAGE_PURGE, KIND_PAGE_RENAME, KIND_PAGE_RESTORE, type LoggedEntry, pageOwner, ownerOf, writerOrder } from "lara-delat";
import type { ChangeLog } from "./changelog.ts";
import { derivedUuid, MAC_PAGE_DEVICE } from "./store.ts";
import type { TalkAside } from "./tutor-route.ts";

/** A talk set aside with a deleted note: beside the log only, never in it. */
export const KIND_TUTOR_TALK = "tutor.talk";
export const RECOVERED_TITLE = "Recovered note";

/** A note deleted for good that a copy still holds. */
export interface Recoverable {
  readonly id: string;
  readonly title: string | null;
  readonly strokes: number;
  /** When it was deleted for good, epoch milliseconds. */
  readonly purged: number;
}

export interface Recovered {
  readonly page: string;
  readonly title: string;
  readonly strokes: number;
  /** What was asked of the tutor about it, put back. */
  readonly talks: number;
}

export interface Recovery {
  list(): Promise<Recoverable[]>;
  /** "unknown": no note of this id was deleted for good; "gone": no copy holds it any more. */
  recover(id: string): Promise<Recovered | "unknown" | "gone">;
}

/** Talks set aside as entries for the safety copy; the same talk always has the same id, so it is kept once. */
export async function talkEntries(talks: readonly TalkAside[], now: number): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const { page, ...talk } of talks) out.push({ id: await derivedUuid("lara-tutor-talk\n" + page + "\n" + JSON.stringify(talk)), device: MAC_PAGE_DEVICE, seq: 1, time: now, kind: KIND_TUTOR_TALK, payload: { v: 1, page, ...talk } as unknown as Json });
  return out;
}

const talkOf = (e: Entry): TalkAside[] => {
  const p = e.payload;
  if (e.kind !== KIND_TUTOR_TALK || !isRecord(p) || typeof p.page !== "string") return [];
  if (isRecord(p.turn)) return [{ page: p.page, turn: p.turn } as unknown as TalkAside];
  return isRecord(p.hint) && typeof p.hint.key === "string" && typeof p.hint.level === "number" ? [{ page: p.page, hint: { key: p.hint.key, level: p.hint.level } }] : [];
};

const titleIn = (lines: readonly LoggedEntry[]): string | null => {
  const named = lines.map((l) => l.entry).filter((e) => e.kind === KIND_PAGE_CREATE || e.kind === KIND_PAGE_RENAME).sort(writerOrder).at(-1);
  const t = isRecord(named?.payload) ? named.payload.title : undefined;
  return typeof t === "string" ? t : null;
};
const strokesIn = (lines: readonly LoggedEntry[]): number => {
  const ids = new Set<string>();
  for (const { entry: e } of lines) if (e.kind === "stroke.add" && isRecord(e.payload) && isRecord(e.payload.stroke)) ids.add(String(e.payload.stroke.id));
  return ids.size;
};
/** Whether these lines hold anything of the note itself, not only its marks or a talk about it. */
const holds = (lines: readonly LoggedEntry[]): boolean => lines.some(({ entry: e }) => e.kind === KIND_PAGE_CREATE || isPageWriteKind(e.kind));

/** A payload with the note's old id and its entries' old ids as the new ones, wherever it names them. */
function renamed(value: Json, page: { readonly from: string; readonly to: string }, ids: ReadonlyMap<string, string>, key = ""): Json {
  if (typeof value === "string") return (key === "page" || key === "of") && value === page.from ? page.to : (ids.get(value) ?? value);
  if (Array.isArray(value)) return value.map((v) => renamed(v as Json, page, ids));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renamed(v as Json, page, ids, k)])) as Json;
  return value;
}

export function createRecovery(deps: {
  readonly log: Pick<ChangeLog, "rows" | "purgedLines" | "appendLocal">;
  readonly now: () => number;
  readonly newId: () => string;
  readonly bringBack: (talks: readonly TalkAside[], page: string) => Promise<number>;
}): Recovery {
  const linesOf = (all: readonly LoggedEntry[], id: string): LoggedEntry[] => all.filter((l) => ownerOf(l.entry.kind, l.entry.payload) === pageOwner(id));
  return {
    async list() {
      const purges = deps.log.rows().filter((r) => r.kind === KIND_PAGE_PURGE && r.page !== null);
      if (purges.length === 0) return [];
      const all = await deps.log.purgedLines();
      return purges.flatMap((r) => {
        const lines = linesOf(all, r.page!);
        return holds(lines) ? [{ id: r.page!, title: titleIn(lines), strokes: strokesIn(lines), purged: r.time }] : [];
      });
    },
    async recover(id) {
      if (!deps.log.rows().some((r) => r.kind === KIND_PAGE_PURGE && r.page === id)) return "unknown";
      const lines = linesOf(await deps.log.purgedLines(), id);
      if (!holds(lines)) return "gone";
      const page = { from: id, to: deps.newId().toLowerCase() };
      const kept = lines.filter(({ entry: e }) => !isPageMark(e.kind) && e.kind !== KIND_TUTOR_TALK);
      const ids = new Map(kept.map(({ entry }) => [entry.id, deps.newId()]));
      const title = titleIn(lines) ?? RECOVERED_TITLE;
      const now = deps.now();
      await deps.log.appendLocal((turn) => {
        const mine = (id: string, time: number, kind: string, payload: Json): Entry => ({ id, device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: Math.min(time, now), kind, payload });
        const own = { v: 1, page: page.to, meta: { seen: cursorAt(turn.head) } };
        const first = kept.some(({ entry: e }) => e.kind === KIND_PAGE_CREATE) ? [] : [mine(deps.newId(), kept[0]!.entry.time, KIND_PAGE_CREATE, { ...own, title })];
        return [...first, ...kept.map(({ entry: e }) => mine(ids.get(e.id)!, e.time, e.kind, renamed(e.payload, page, ids))), mine(deps.newId(), now, KIND_PAGE_RESTORE, own)];
      });
      return { page: page.to, title, strokes: strokesIn(lines), talks: await deps.bringBack(lines.flatMap((l) => talkOf(l.entry)), page.to) };
    },
  };
}
