/**
 * The agent on a page (CONTRACT.md, "Agent on a page"): GET /api/agent, POST /api/agent/turn, /act, /undo, /redo
 * and /neat. The engine is lara-delat's (agent-engine.ts, over ordna), the same as a device's; here its log is the
 * Mac's change log (written as device "mac-page", every entry checked as sync checks it) and its model is the
 * tutor's harness (Claude Code on the Mac, or the tutor's OpenRouter model), with its own ledger and daily cap.
 *
 * - The agent acts at once; one turn is one undo: its entries carry meta.group, its record (agent.turn) the plan.
 * - The person's ink is never deleted: a move copies and hides, a tidy lays a neat layer over it.
 * - The person's own drags and the quick asks done by rule are turns too ("you", "rule"), so the agent sees them in
 *   the change history and one undo takes each back.
 * - A turn's cost is the model's report (usd and tokens), kept in its record and answered with it.
 * Requests are handled one at a time, so two turns never read the same page and both write.
 */
import {
  act,
  agentStateView,
  outcomeView,
  type AgentLog,
  type AgentModel,
  ContractError,
  cursorAt,
  type CostKind,
  type CostView,
  type Entry,
  isPageId,
  isRecord,
  type Json,
  NEAT_SHOWS,
  type NeatShow,
  newTurnId,
  QUICK,
  type Quick,
  readChange,
  redoTurn,
  runTurn,
  type Selection,
  setNeatShow,
  TURN_ID,
  type TurnOutcome,
  undoTurn,
} from "lara-delat";
import type { ChangeLog } from "./changelog.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";
import { isPageMark, isPageRemoved, PAGE_REMOVED_WORDS, pageRowsOf } from "lara-delat";
import { humanWho } from "lara-delat";

/** Whether the page is removed now, from its own entries (page-life.ts). */
async function removedPage(log: Pick<ChangeLog, "entriesOfPage">, page: string): Promise<boolean> {
  const entries = await log.entriesOfPage(page);
  return isPageRemoved(pageRowsOf(entries), entries.filter((e) => isPageMark(e.entry.kind)).map((e) => e.entry), page);
}

export const API_AGENT = "/api/agent";
export const API_AGENT_TURN = "/api/agent/turn";
export const API_AGENT_ACT = "/api/agent/act";
export const API_AGENT_UNDO = "/api/agent/undo";
export const API_AGENT_REDO = "/api/agent/redo";
export const API_AGENT_NEAT = "/api/agent/neat";
/** The agent's model calls a day, over data/ledger-agent.jsonl; a repair round counts. */
export const AGENT_MAX_CALLS_PER_DAY = 60;
export const MAX_AGENT_REQUEST = 2000;
const MAX_SELECTION = 2000;
/** The person's own turn may move and resize, nothing else. */
/** What a person does by hand through the agent's engine: moves and resizes, and a section deleted or duplicated as one step (ordna PAGE_ACTIONS; the model is never given these two). */
const ACT_KINDS = new Set(["move", "resize", "remove", "duplicate"]);

/** Why the agent has no model, in the page's words. */
export const AGENT_OFF = "No model is set up for the agent on your Mac. Tidy, Line these up and Make this a section still work, by rule.";

export const isAgentPath = (path: string): boolean => path === API_AGENT || path.startsWith(API_AGENT + "/");
export const agentMethods = (path: string): readonly string[] => (path === API_AGENT ? ["GET"] : ["POST"]);

export interface AgentRouteDeps {
  readonly log: Pick<ChangeLog, "entriesOfPage" | "appendLocal">;
  /** null: no model; quick asks still work by rule. */
  readonly model: AgentModel | null;
  readonly offReason?: string | undefined;
  /** The model in words ("Claude Sonnet, through Claude Code"), for the sheet's line; null when not known. */
  readonly who: string | null;
  /** What a cost number is: a provider's charge, or Claude Code's list price on his subscription. */
  readonly costKind: CostKind;
  /** Today's calls of the agent's ledger; none in tests that need none. */
  readonly today?: () => Promise<CostView | null>;
  readonly now: () => number;
  readonly newId: () => string;
  readonly newTurn?: () => string;
  readonly note: (line: string) => void;
}

export interface AgentRoute {
  get(path: string, query: URLSearchParams): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

/** An entry the agent wrote that sync would not take: the turn is not kept. */
export class AgentWriteError extends Error {
  override name = "AgentWriteError";
}

/** The Mac's change log as the engine's log: entries written by "mac-page", each read back as sync reads it, in one write. */
export function changeLogAgent(log: AgentRouteDeps["log"], now: () => number, newId: () => string): AgentLog {
  return {
    ofPage: (page) => log.entriesOfPage(page),
    async append(list) {
      for (const e of list) {
        try {
          readChange(e.kind as never, e.payload as Json);
        } catch (err) {
          throw new AgentWriteError(e.kind + ": " + (err instanceof ContractError ? err.message : String(err)));
        }
      }
      await log.appendLocal((turn) =>
        list.map((e): Entry => {
          const meta = isRecord(e.payload.meta) ? e.payload.meta : {};
          return { id: newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: now(), kind: e.kind, payload: { ...e.payload, meta: { ...meta, seen: cursorAt(turn.head) } } as Json };
        }),
      );
    },
  };
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e9;

function readVisible(v: unknown): { x: number; y: number; w: number; h: number } | undefined | null {
  if (v === undefined) return undefined;
  if (!isRecord(v) || !isNum(v.x) || !isNum(v.y) || !isNum(v.w) || !isNum(v.h) || v.w < 0 || v.h < 0) return null;
  return { x: v.x, y: v.y, w: v.w, h: v.h };
}

function readSelection(v: unknown): Selection | undefined | null {
  if (v === undefined) return undefined;
  if (!isRecord(v)) return null;
  const list = (x: unknown, max: number): string[] | null | undefined => (x === undefined ? undefined : Array.isArray(x) && x.length <= MAX_SELECTION && x.every((s) => typeof s === "string" && s.length >= 1 && s.length <= max) ? (x as string[]) : null);
  const refs = list(v.refs, 140);
  const strokes = list(v.strokes, 128);
  if (refs === null || strokes === null) return null;
  return { ...(refs !== undefined ? { refs } : {}), ...(strokes !== undefined ? { strokes } : {}) };
}

export function createAgentRoute(deps: AgentRouteDeps): AgentRoute {
  const log = changeLogAgent(deps.log, deps.now, deps.newId);
  const newTurn = deps.newTurn ?? (() => newTurnId());
  let queue: Promise<unknown> = Promise.resolve();
  /** One request at a time: a turn reads the page and writes it before the next reads. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  const sends = (): string => "Sends a short description of this page (no picture), its recent changes and your words to " + (deps.who !== null && deps.who.trim() !== "" ? humanWho(deps.who) : "the agent's model") + ".";

  const body = (raw: string): { page: string; body: Record<string, unknown> } | Response => {
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
    if (!isRecord(v)) return refuse(400, "bad-request", "send a JSON object");
    if (!isPageId(v.page)) return refuse(400, "bad-request", "page must be a page id");
    return { page: v.page, body: v };
  };

  const guarded = async (work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof AgentWriteError) {
        deps.note("lara-server: an agent turn was not kept: " + e.message);
        return refuse(422, "not-kept", "The agent's change could not be kept, so nothing was changed.");
      }
      if ((e as Error).name === "CapError") return refuse(507, "full", (e as Error).message);
      throw e;
    }
  };

  const state = async (query: URLSearchParams): Promise<Response> => {
    const page = query.get("page") ?? "";
    if (!isPageId(page)) return refuse(400, "bad-request", "page must be a page id");
    const entries = await inTurn(() => deps.log.entriesOfPage(page));
    const today = (await deps.today?.().catch(() => null)) ?? null;
    return json(200, {
      v: 1,
      page,
      on: deps.model !== null,
      ...(deps.model === null ? { reason: deps.offReason ?? AGENT_OFF } : {}),
      ...(deps.who !== null ? { who: deps.who } : {}),
      sends: sends(),
      costKind: deps.costKind,
      ...(today !== null ? { today } : {}),
      ...agentStateView(entries, page),
    });
  };

  const turn = async (raw: string): Promise<Response> => {
    const got = body(raw);
    if (got instanceof Response) return got;
    const { page, body: b } = got;
    if (typeof b.request !== "string" || b.request.trim() === "" || b.request.length > MAX_AGENT_REQUEST) return refuse(400, "bad-request", "request must be 1 to " + MAX_AGENT_REQUEST + " characters");
    const quick = b.quick === undefined ? undefined : (QUICK as readonly unknown[]).includes(b.quick) ? (b.quick as Quick) : null;
    if (quick === null) return refuse(400, "bad-request", "quick must be one of " + QUICK.join(", "));
    const visible = readVisible(b.visible);
    if (visible === null) return refuse(400, "bad-request", "visible must be { x, y, w, h }");
    const selection = readSelection(b.selection);
    if (selection === null) return refuse(400, "bad-request", "selection must be { refs?, strokes? }, lists of ids");
    if (deps.model === null && quick === undefined) return json(200, { ok: false, on: false, reason: deps.offReason ?? AGENT_OFF });
    // A removed page takes no turn: refused before any model is asked (page-guard.ts).
    if (await removedPage(deps.log, page)) return refuse(409, "page-removed", PAGE_REMOVED_WORDS);
    return guarded(async () => {
      let out: TurnOutcome;
      try {
        out = await inTurn(() => runTurn(log, deps.model, { page, request: b.request as string, turn: newTurn(), ...(visible !== undefined ? { visible } : {}), ...(selection !== undefined ? { selection } : {}), ...(quick !== undefined ? { quick } : {}) }));
      } catch (e) {
        if (e instanceof AgentWriteError || (e as Error).name === "CapError" || (e as Error).name === "PageRemovedError") throw e;
        const kind = (e as { kind?: unknown }).kind;
        deps.note("lara-server: the agent failed: " + (e as Error).message);
        if (kind === "refused-by-limits") return refuse(429, "limit", "The agent has made its calls for today. It can answer again tomorrow; Tidy still works, by rule.");
        return refuse(503, "agent", "The agent could not answer just now. Try again in a moment.");
      }
      return json(200, outcomeView(out, deps.costKind));
    });
  };

  const actByHand = async (raw: string): Promise<Response> => {
    const got = body(raw);
    if (got instanceof Response) return got;
    const { page, body: b } = got;
    if (!Array.isArray(b.actions) || b.actions.length === 0 || b.actions.length > 40 || !b.actions.every((a) => isRecord(a) && ACT_KINDS.has(a.do as string))) return refuse(400, "bad-request", "actions must be 1 to 40 moves, resizes, deletions or copies");
    return guarded(async () => json(200, outcomeView(await inTurn(() => act(log, { page, actions: b.actions as never, model: "you", turn: newTurn() })), deps.costKind)));
  };

  const undo = async (raw: string, redo: boolean): Promise<Response> => {
    const got = body(raw);
    if (got instanceof Response) return got;
    const { page, body: b } = got;
    if (typeof b.turn !== "string" || !TURN_ID.test(b.turn)) return refuse(400, "bad-request", "turn must be a turn id");
    const id = b.turn;
    return guarded(async () => {
      if (redo) return json(200, outcomeView(await inTurn(() => redoTurn(log, page, id, newTurn())), deps.costKind));
      const out = await inTurn(() => undoTurn(log, page, id));
      return json(200, { ok: out.ok, problems: out.problems, ...(out.intents.some((i) => i.kind === "convert") ? { note: "A conversion the turn started stays; undo it on its section." } : {}) });
    });
  };

  const neat = async (raw: string): Promise<Response> => {
    const got = body(raw);
    if (got instanceof Response) return got;
    const { page, body: b } = got;
    if (typeof b.neat !== "string" || b.neat === "" || b.neat.length > 128) return refuse(400, "bad-request", "neat must be a neat layer's id");
    if (!(NEAT_SHOWS as readonly unknown[]).includes(b.show)) return refuse(400, "bad-request", 'show must be "neat", "ink" or "both"');
    const id = b.neat;
    return guarded(async () => ((await inTurn(() => setNeatShow(log, page, id, b.show as NeatShow))) ? json(200, { ok: true }) : refuse(404, "not-found", "the page has no neat drawing " + id)));
  };

  return {
    get: async (path, query) => (path === API_AGENT ? state(query) : null),
    post: async (path, raw) => {
      if (path === API_AGENT_TURN) return turn(raw);
      if (path === API_AGENT_ACT) return actByHand(raw);
      if (path === API_AGENT_UNDO) return undo(raw, false);
      if (path === API_AGENT_REDO) return undo(raw, true);
      if (path === API_AGENT_NEAT) return neat(raw);
      return null;
    },
  };
}
