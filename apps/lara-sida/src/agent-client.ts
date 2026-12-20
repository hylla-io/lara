/**
 * How the sheet reaches the agent: the Mac's routes (CONTRACT.md, "Agent on a page"), or, inside Zephium with the Mac
 * off, the same engine on this device (device-agent.ts). Both give the same shapes (agent-data.ts).
 */
import { type AgentState, agentPath, API_AGENT_ACT, API_AGENT_NEAT, API_AGENT_REDO, API_AGENT_TURN, API_AGENT_UNDO, type NeatShow, parseAgentState, parseTurnReply, type TurnReply } from "./agent-data.ts";
import { getJson, postJson } from "./dom.ts";
import { needsMacWords } from "./transport.ts";

export interface TurnAsk {
  readonly page: string;
  readonly request: string;
  readonly visible?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly selection?: { readonly refs?: readonly string[]; readonly strokes?: readonly string[] };
  readonly quick?: "tidy" | "line-up" | "section";
}

export type Failed = { readonly error: string };
export const failed = (v: unknown): v is Failed => typeof v === "object" && v !== null && "error" in v;

export interface AgentClient {
  /** The device's model in words when the agent runs on this device; null on the Mac. */
  readonly device: string | null;
  state(page: string): Promise<AgentState | Failed>;
  turn(ask: TurnAsk): Promise<TurnReply | Failed>;
  /** The person's own move or resize, as one turn. */
  act(page: string, actions: readonly Record<string, unknown>[]): Promise<TurnReply | Failed>;
  undo(page: string, turn: string): Promise<{ readonly ok: boolean; readonly problems: readonly { readonly path: string; readonly reason: string }[] } | Failed>;
  redo(page: string, turn: string): Promise<TurnReply | Failed>;
  neat(page: string, neat: string, show: NeatShow): Promise<boolean>;
}

const why = (status: number | null, body: unknown, fallback: string): string => {
  if (status === null) return needsMacWords("The agent cannot be reached just now. Try again in a moment.");
  const m = typeof body === "object" && body !== null ? (body as { message?: unknown }).message : undefined;
  return typeof m === "string" && m !== "" && status !== 500 ? m : fallback;
};

const turnOf = (a: { status: number | null; body: unknown }, fallback: string): TurnReply | Failed => {
  const r = a.status === 200 ? parseTurnReply(a.body) : null;
  return r ?? { error: why(a.status, a.body, fallback) };
};

/** The Mac's routes, through the page's transport (fetch, or appletHost.request inside Zephium). */
export const httpAgentClient: AgentClient = {
  device: null,
  async state(page) {
    const a = await getJson(agentPath(page));
    const s = a.status === 200 ? parseAgentState(a.body) : null;
    return s ?? { error: why(a.status, a.body, "The agent cannot be reached just now. Try again in a moment.") };
  },
  async turn(ask) {
    return turnOf(await postJson(API_AGENT_TURN, JSON.stringify(ask)), "The agent could not answer just now. Try again in a moment.");
  },
  async act(page, actions) {
    return turnOf(await postJson(API_AGENT_ACT, JSON.stringify({ page, actions })), "That move was not kept. Try again.");
  },
  async undo(page, turn) {
    const a = await postJson(API_AGENT_UNDO, JSON.stringify({ page, turn }));
    if (a.status !== 200 || typeof a.body !== "object" || a.body === null) return { error: why(a.status, a.body, "That could not be undone just now.") };
    const b = a.body as { ok?: unknown; problems?: unknown };
    return { ok: b.ok === true, problems: Array.isArray(b.problems) ? (b.problems as { path: string; reason: string }[]) : [] };
  },
  async redo(page, turn) {
    return turnOf(await postJson(API_AGENT_REDO, JSON.stringify({ page, turn })), "That could not be done again just now.");
  },
  async neat(page, neat, show) {
    const a = await postJson(API_AGENT_NEAT, JSON.stringify({ page, neat, show }));
    return a.status === 200;
  },
};
