/**
 * The agent with the Mac off, inside Zephium: the same engine as the Mac's (lara-delat agent-engine.ts over ordna), on
 * this device's log (the host's log, which syncs to the Mac), with the device's model through the applet's outside
 * connection (uttag's OpenAI-compatible client over the connection transport; the key stays in Zephium). The same
 * contract and repair round, Lära's soft daily token cap counted in the host's kv, the cost the connection reports,
 * and only the providers Lära allows (the reader's: wafer, sail-research, together, in that order, no fallbacks; an
 * answer from any other is refused here). Quick asks work by rule with no connection at all.
 */
import {
  act,
  foldSettings,
  type ModelChoices,
  type AgentLog,
  type AgentModel,
  agentStateView,
  type Json,
  type LoggedEntry,
  newTurnId,
  outcomeView,
  redoTurn,
  runTurn,
  setNeatShow,
  undoTurn,
} from "lara-delat";
import { connectionTransport, type ConnectionHost, isAllowedProvider, isModelError, type Model, ModelError, openAiChat, type StreamEvents, withDayTokens } from "uttag/core";
import { type AgentClient, type Failed, httpAgentClient } from "./agent-client.ts";
import { appletParts } from "./applet-boot.ts";
import { type DeviceHost, deviceState } from "./device-models.ts";
import { inApplet, macReachable } from "./transport.ts";
import { parseAgentState, parseTurnReply } from "./agent-data.ts";
import { APP_TITLE, type DeviceSettings, KV_USAGE, localDay, READ_PROVIDERS, readUsage } from "./device-settings.ts";
import { modelWords } from "./settings-data.ts";

/** The device's log as the engine needs it (LogBoard fits). */
export interface DeviceLog {
  entries(): readonly LoggedEntry[];
  append(kind: string, payload: Json): Promise<unknown>;
  open?(): Promise<unknown>;
  /** The server cursor new entries are written as having seen. */
  readonly seen?: string | null;
}

/** The device's log as the engine's: a page's entries, and each new entry appended with its group and what it has seen. */
export function deviceAgentLog(board: DeviceLog): AgentLog {
  return {
    async ofPage(page) {
      await board.open?.();
      return board.entries().filter((e) => {
        const p = e.entry.payload;
        return typeof p === "object" && p !== null && !Array.isArray(p) && (p as { page?: unknown }).page === page;
      });
    },
    async append(list) {
      for (const e of list) {
        const meta = typeof e.payload.meta === "object" && e.payload.meta !== null ? (e.payload.meta as Record<string, unknown>) : {};
        const seen = board.seen !== undefined && board.seen !== null && board.seen !== "" ? { seen: board.seen } : {};
        await board.append(e.kind, { ...e.payload, meta: { ...meta, ...seen } } as Json);
      }
    },
  };
}

/** A model whose answer came from a provider Lära does not allow is refused, whatever it said. */
export function allowedOnly(model: Model, providers: readonly string[] = READ_PROVIDERS): Model {
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    async complete(request) {
      const r = await model.complete(request);
      // Compared by slug (uttag's isAllowedProvider): OpenRouter's replies say "Wafer" or "Sail Research", the list "wafer", "sail-research".
      const used = [...(r.providers ?? []), ...(r.provider !== undefined ? [r.provider] : [])];
      const bad = used.find((p) => !isAllowedProvider(p, "chat", providers));
      if (bad !== undefined) throw new ModelError({ kind: "refused-by-limits", message: "Lära does not send to the provider " + bad });
      return r;
    },
  };
}

/**
 * The agent's model on this device with the Mac off: the person's choice for "The agent on the page" (synced in the
 * log's settings, Settings › Models) when it is an OpenRouter model, which the device's connection can reach; else
 * the device's tutor model. Claude Code and "the tutor's choice" are the Mac's, so the device's tutor model stands in.
 */
export function deviceAgentChoice(models: ModelChoices | undefined, tutorModel: string): { readonly model: string; readonly providers: readonly string[] } {
  const a = models?.agent;
  if (a?.route === "openrouter" && a.model !== undefined) {
    const providers = (a.providers ?? []).filter((p) => isAllowedProvider(p, "chat"));
    return { model: a.model, providers: providers.length > 0 ? providers : READ_PROVIDERS };
  }
  return { model: tutorModel, providers: READ_PROVIDERS };
}

export interface DeviceAgentModelOptions {
  /** The model and providers to use (deviceAgentChoice); left out: the device's tutor model, Lära's providers. */
  readonly choice?: { readonly model: string; readonly providers: readonly string[] };
  readonly host: { readonly kv: { get(key: string): Promise<unknown>; set(key: string, value: never): Promise<void> }; readonly connections: ConnectionHost };
  readonly events: StreamEvents;
  readonly connection: string;
  readonly settings: DeviceSettings;
  readonly now?: () => number;
}

/** The agent's model on this device: the tutor's model choice, whole answers, Lära's providers only, behind the soft daily cap. */
export function deviceAgentModel(o: DeviceAgentModelOptions): Model {
  const transport = connectionTransport({ host: o.host.connections, events: o.events, connection: o.connection });
  const choice = o.choice ?? { model: o.settings.tutorModel, providers: READ_PROVIDERS };
  // openRouter: the order is checked against Lära's allowed list before anything is sent (uttag allowed-providers.ts).
  const chat = openAiChat({ transport, model: choice.model, providerOrder: choice.providers, headers: { "x-title": APP_TITLE }, openRouter: true });
  const now = o.now ?? (() => Date.now());
  return withDayTokens(allowedOnly(chat, choice.providers), {
    read: async () => readUsage(await o.host.kv.get(KV_USAGE).catch(() => null)),
    write: (count) => o.host.kv.set(KV_USAGE, count as never),
    cap: () => o.settings.capTokens,
    today: () => localDay(now()),
  });
}

/** Why a device turn failed, in plain words. */
export function agentDeviceFailure(e: unknown): string {
  if (isModelError(e) && e.kind === "refused-by-limits") return /provider/u.test(e.message) ? "The answer came from a service Lära does not use, so it was not kept." : "This device has used its tokens for today. Tidy, Line these up and Make this a section still work, by rule.";
  return "The agent could not answer on this device just now. Try again in a moment.";
}

/** The agent on this device, with the same answers as the Mac's routes. model null: quick asks by rule only. */
export function deviceAgentClient(o: { readonly board: DeviceLog; readonly model: AgentModel | null; readonly who: string; readonly random?: () => number }): AgentClient {
  const log = deviceAgentLog(o.board);
  const turnId = (): string => newTurnId(o.random);
  const reply = (v: unknown, fallback: string) => parseTurnReply(v) ?? { error: fallback };
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  const sends = "Sends a short description of this page (no picture), its recent changes and your words to " + o.who + ", through your connection.";
  return {
    device: o.model === null ? null : o.who,
    async state(page) {
      const entries = await log.ofPage(page);
      const s = parseAgentState({ v: 1, page, on: o.model !== null, ...(o.model === null ? { reason: "The Mac is off and no connection is chosen on this device. Tidy, Line these up and Make this a section still work, by rule." } : { who: o.who }), sends, costKind: "reported", ...agentStateView(entries, page) });
      return s ?? { error: "The agent's notes on this page could not be read." };
    },
    async turn(ask) {
      if (o.model === null && ask.quick === undefined) return { error: "The Mac is off and no connection is chosen on this device. Tidy, Line these up and Make this a section still work, by rule." };
      try {
        const out = await inTurn(() => runTurn(log, o.model, { page: ask.page, request: ask.request, turn: turnId(), ...(ask.visible !== undefined ? { visible: ask.visible } : {}), ...(ask.selection !== undefined ? { selection: ask.selection } : {}), ...(ask.quick !== undefined ? { quick: ask.quick } : {}) }));
        return reply(outcomeView(out, "reported"), "The agent's answer could not be read.");
      } catch (e) {
        return { error: agentDeviceFailure(e) } satisfies Failed;
      }
    },
    async act(page, actions) {
      return reply(outcomeView(await inTurn(() => act(log, { page, actions: actions as never, model: "you", turn: turnId() })), "reported"), "That move was not kept.");
    },
    async undo(page, turn) {
      const out = await inTurn(() => undoTurn(log, page, turn));
      return { ok: out.ok, problems: out.problems };
    },
    async redo(page, turn) {
      return reply(outcomeView(await inTurn(() => redoTurn(log, page, turn, turnId())), "reported"), "That could not be done again.");
    },
    async neat(page, neat, show) {
      return inTurn(() => setNeatShow(log, page, neat, show));
    },
  };
}

/**
 * The agent for the page now: the Mac's routes, or inside Zephium with the Mac off, this device's engine over the
 * host's log, with the chosen connection's model (none chosen: quick asks by rule only).
 */
export async function pickAgentClient(): Promise<AgentClient> {
  const applet = appletParts();
  if (!inApplet() || macReachable() !== false || applet === null) return httpAgentClient;
  const host = applet.host as unknown as DeviceHost;
  const s = await deviceState(host);
  const choice = s.kind === "ready" ? deviceAgentChoice(foldSettings(applet.board.entries()).models, s.settings.tutorModel) : null;
  const model = s.kind === "ready" && choice !== null && host.connections !== undefined ? deviceAgentModel({ host: { kv: host.kv, connections: host.connections }, events: globalThis, connection: s.connection, settings: s.settings, choice }) : null;
  // Named as a person reads it ("Qwen 3.8 27B"), never by its id.
  return deviceAgentClient({ board: applet.board, model, who: choice !== null ? modelWords(choice.model) : "this device" });
}
