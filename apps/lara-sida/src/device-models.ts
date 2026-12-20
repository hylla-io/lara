/**
 * "Device models": inside Zephium, when the Mac does not answer and the person has chosen one of
 * the applet's outside connections, reading a marked section, the tutor and "Explain this to me"
 * run on this device through appletHost.connections (crates/zephium-applet/src/BRIDGE.md). The
 * same client as the Mac's (uttag's OpenAI-compatible client, here over the connection transport),
 * the same prompts, checks and repair rules (lara-delat reading.ts, lara-larare), and Lära's own
 * soft daily token cap counted in the host's kv. The key stays in Zephium; this page never sees it,
 * and nothing here logs a request's text.
 */
import { type CallStep, connectionTransport, type ConnectionHost, type Model, observed, openAiChat, type StreamEvents, timerSleep, withDayTokens, withRetries, withRoom } from "uttag/core";
import { APP_TITLE, chosenConnection, type DeviceSettings, DEVICE_KEYS, KV_USAGE, localDay, READ_PROVIDERS, readDeviceSettings, readUsage } from "./device-settings.ts";

/** The part of appletHost.connections the page uses. */
export interface DeviceConnections extends ConnectionHost {
  list(): Promise<readonly { readonly name: string; readonly host: string }[]>;
  usage?(name: string): Promise<{ tokensToday: number; requestsToday: number; tokenCap: number; requestCap: number; resetsAt: number }>;
}

/** The part of appletHost device models use. */
export interface DeviceHost {
  readonly kv: { get(key: string): Promise<unknown>; set(key: string, value: never): Promise<void> };
  readonly connections?: DeviceConnections;
}

/** What the device can do with the Mac off. */
export type DeviceState =
  | { readonly kind: "no-connections" }
  | { readonly kind: "not-chosen"; readonly list: readonly { name: string; host: string }[]; readonly settings: DeviceSettings }
  | { readonly kind: "ready"; readonly connection: string; readonly list: readonly { name: string; host: string }[]; readonly settings: DeviceSettings };

/** The host's connections when this Zephium has them, else null. */
export function connectionsOf(host: { readonly connections?: unknown } | null): DeviceConnections | null {
  const c = host?.connections as Partial<DeviceConnections> | undefined;
  return c !== undefined && typeof c.list === "function" && typeof c.request === "function" && typeof c.cancel === "function" ? (c as DeviceConnections) : null;
}

/** The kept settings, read from kv; a key that cannot be read takes its default. */
export async function keptSettings(host: DeviceHost): Promise<DeviceSettings> {
  const kept: Record<string, unknown> = {};
  await Promise.all(DEVICE_KEYS.map(async (k) => (kept[k] = await host.kv.get(k).catch(() => null))));
  return readDeviceSettings(kept);
}

/** Whether a connection is there and chosen. A list that cannot be read counts as none. */
export async function deviceState(host: DeviceHost): Promise<DeviceState> {
  const c = connectionsOf(host);
  if (c === null) return { kind: "no-connections" };
  let list: { name: string; host: string }[];
  try {
    list = (await c.list()).map((x) => ({ name: x.name, host: x.host }));
  } catch {
    return { kind: "no-connections" };
  }
  if (list.length === 0) return { kind: "no-connections" };
  const settings = await keptSettings(host);
  const connection = chosenConnection(list, settings.connection);
  return connection === null ? { kind: "not-chosen", list, settings } : { kind: "ready", connection, list, settings };
}

export interface DeviceModelOptions {
  readonly host: DeviceHost;
  readonly events: StreamEvents;
  readonly connection: string;
  readonly settings: DeviceSettings;
  readonly now?: () => number;
  /** The wait between tries of a busy service; the page's timers when absent. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Told about each call sent through the connection, numbers only: the reader's self-check shows them (device-check.ts). */
  readonly onCall?: (step: CallStep) => void;
}

/**
 * The model for one purpose. Reading: the reader's model, whole answers, the Mac's providers in
 * their order and no other (OpenRouter's provider.order with allow_fallbacks false). The tutor and
 * explainers: the tutor's model, streamed, so a page shows progress and a long answer is not cut.
 * Both behind the soft daily cap. Reading also tries a busy service again, as the Mac does (at
 * most 4 tries in about 12 seconds, honouring the provider's Retry-After the host passes on).
 */
export function deviceModel(purpose: "read" | "tutor", o: DeviceModelOptions): Model {
  const connections = connectionsOf(o.host);
  if (connections === null) throw new Error("this version of ro has no outside connections");
  const transport = connectionTransport({ host: connections, events: o.events, connection: o.connection });
  const inner =
    purpose === "read"
      ? openAiChat({ transport, model: o.settings.readModel, providerOrder: READ_PROVIDERS, headers: { "x-title": APP_TITLE }, openRouter: true })
      : // The tutor too goes only to the allowed providers (uttag's allowed-providers.ts), in the reader's order.
        openAiChat({ transport, model: o.settings.tutorModel, stream: true, providerOrder: READ_PROVIDERS, headers: { "x-title": APP_TITLE }, openRouter: true });
  const now = o.now ?? (() => Date.now());
  const capped = withDayTokens(o.onCall !== undefined ? observed(inner, o.onCall, now) : inner, {
    read: async () => readUsage(await o.host.kv.get(KV_USAGE).catch(() => null)),
    write: (count) => o.host.kv.set(KV_USAGE, count as never),
    cap: () => o.settings.capTokens,
    today: () => localDay(now()),
  });
  // Reading asks with thinking off, and an answer out of room is asked again: thinking off, then twice the room (uttag's withRoom).
  return purpose === "read" ? withRoom(withRetries(capped, { sleep: o.sleep ?? timerSleep, now }), { reasoning: "off" }) : capped;
}

/** Today's count in kv. */
export async function usedToday(host: DeviceHost, now = Date.now()): Promise<number> {
  const u = readUsage(await host.kv.get(KV_USAGE).catch(() => null));
  return u !== null && u.day === localDay(now) ? u.tokens : 0;
}
