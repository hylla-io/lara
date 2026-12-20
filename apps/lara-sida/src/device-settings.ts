/**
 * "When the Mac is off": which outside connection the page uses inside Zephium when the Mac does
 * not answer, which models read and tutor, and Lära's own soft daily cap in tokens. Kept in the
 * host's kv on this device, never synced; the connection's key stays in Zephium and is never here.
 * Pure: the page reads and writes kv (device-models.ts).
 */

import { ALLOWED_PROVIDERS } from "uttag/core";

export const KV_CONNECTION = "lara.device.connection";
export const KV_READ_MODEL = "lara.device.readModel";
export const KV_TUTOR_MODEL = "lara.device.tutorModel";
export const KV_CAP_TOKENS = "lara.device.capTokens";
export const KV_USAGE = "lara.device.usage";
export const DEVICE_KEYS = [KV_CONNECTION, KV_READ_MODEL, KV_TUTOR_MODEL, KV_CAP_TOKENS] as const;

/** The reader's model and providers of lara.example.json, the settings the Mac reads with. */
export const DEFAULT_READ_MODEL = "qwen/qwen3.8-27b";
/** Lära's allowed chat providers, in this order (uttag allowed-providers.ts is the one list). */
export const READ_PROVIDERS: readonly string[] = ALLOWED_PROVIDERS.chat;
/**
 * The tutor's model with the Mac off. No OpenRouter tutor model is named anywhere in the repo's
 * settings or examples (LARA_TUTOR's examples are "vendor/model"), so the reader's model, the one
 * OpenRouter chat model the settings do name, is the default; the person can change it.
 */
export const DEFAULT_TUTOR_MODEL = DEFAULT_READ_MODEL;
export const DEFAULT_CAP_TOKENS = 200_000;
export const MAX_CAP_TOKENS = 100_000_000;
/** Who Lära says it is to an OpenRouter-style endpoint (x-title, a header the host passes; plain ASCII). */
export const APP_TITLE = "Lara";

export const NO_CONNECTION_LINE = "Add a connection in Zephium's Settings › Applets to read handwriting with the Mac off.";
export const CHOOSE_CONNECTION_LINE = "Choose a connection in Lära's Settings, under “When the Mac is off”, to read handwriting with the Mac off.";
export const CAP_USED_LINE = "Today's tokens for the Mac-off models are used up. Raise the number in Settings, or wait until tomorrow.";

export interface DeviceSettings {
  /** The chosen connection's name; null when none is chosen. */
  readonly connection: string | null;
  readonly readModel: string;
  readonly tutorModel: string;
  /** Tokens a day, Lära's own soft cap. */
  readonly capTokens: number;
}

/** An OpenRouter-style model id: vendor/name, with an optional :variant; at most 200 characters. */
export const isModelId = (v: unknown): v is string => typeof v === "string" && v.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(v);
/** A connection's name as Zephium makes them. */
export const isConnectionName = (v: unknown): v is string => typeof v === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v);
const isCap = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_CAP_TOKENS;

/** The settings as kept, each value that does not read taking its default. */
export function readDeviceSettings(kept: Readonly<Record<string, unknown>>): DeviceSettings {
  return {
    connection: isConnectionName(kept[KV_CONNECTION]) ? kept[KV_CONNECTION] : null,
    readModel: isModelId(kept[KV_READ_MODEL]) ? kept[KV_READ_MODEL] : DEFAULT_READ_MODEL,
    tutorModel: isModelId(kept[KV_TUTOR_MODEL]) ? kept[KV_TUTOR_MODEL] : DEFAULT_TUTOR_MODEL,
    capTokens: isCap(kept[KV_CAP_TOKENS]) ? kept[KV_CAP_TOKENS] : DEFAULT_CAP_TOKENS,
  };
}

/** A typed number of tokens: digits, with spaces, commas or points as thousands marks. Null when it does not read. */
export function readCapInput(text: string): number | null {
  const t = text.replace(/[\s,._\xa0]/g, "");
  if (!/^\d{1,9}$/.test(t)) return null;
  const n = Number(t);
  return isCap(n) ? n : null;
}

/** The chosen connection when it is still listed, else null: a removed connection is never used. */
export function chosenConnection(list: readonly { readonly name: string }[], kept: string | null): string | null {
  return kept !== null && list.some((c) => c.name === kept) ? kept : null;
}

/** The local day of an instant, "2026-12-18": the count goes back to 0 at local midnight. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
}

/** A kept usage value, or null when it does not read. */
export function readUsage(v: unknown): { day: string; tokens: number } | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as { day?: unknown; tokens?: unknown };
  return typeof r.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && typeof r.tokens === "number" && Number.isFinite(r.tokens) && r.tokens >= 0 ? { day: r.day, tokens: Math.round(r.tokens) } : null;
}

const fmt = (n: number): string => Math.round(n).toLocaleString("en-US");

/** Lära's own count as the Settings page says it, named as Lära's so it is not taken for Zephium's. */
export function usageWords(used: number, cap: number): string {
  if (cap <= 0) return "Lära's count: " + fmt(used) + " tokens used today. Lära's limit is 0, so nothing is sent.";
  const left = Math.max(0, cap - used);
  return "Lära's count: " + fmt(used) + " of " + fmt(cap) + " tokens used today" + (left === 0 ? ". Lära sends nothing more today." : ". " + fmt(left) + " left.");
}

/** What Zephium itself counts for the connection (connections.usage), when this Zephium has it. */
export function hostCapWords(u: { tokensToday: number; tokenCap: number; requestsToday: number; requestCap: number } | null): string {
  if (u === null) return "This Zephium sets no cap on these calls, and there is no cap in money. Lära's own limit is the only stop.";
  const tokens = u.tokenCap > 0 ? fmt(u.tokensToday) + " of " + fmt(u.tokenCap) + " tokens" : fmt(u.tokensToday) + " tokens (no token cap set)";
  const requests = u.requestCap > 0 ? fmt(u.requestsToday) + " of " + fmt(u.requestCap) + " requests" : fmt(u.requestsToday) + " requests (no request cap set)";
  return "Zephium's own count for this connection today: " + tokens + ", " + requests + ". It goes back to 0 at midnight. There is no cap in money.";
}

/**
 * Zephium's fixed sentence when a connection is over a daily cap (BRIDGE.md, "connections.request"),
 * as the person reads it: the call's name in front taken off, a capital first letter, a full stop.
 * No other words are added. Null for any other words.
 */
export function hostCapSentence(message: string): string | null {
  const m = /^(?:connections\.request: )?(this connection has (?:used its tokens|made its requests) for today; the cap resets at midnight, this device's time)$/.exec(message);
  return m === null ? null : m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1) + ".";
}

/** The plain words of a failed Mac-off call, from the error's kind and message (host words are fixed text). */
export function deviceFailure(e: unknown): string {
  const kind = (e as { kind?: unknown } | null)?.kind;
  const message = e instanceof Error ? e.message : "";
  if (kind === "refused-by-limits") return hostCapSentence(message) ?? CAP_USED_LINE;
  if (kind === "aborted") return "Stopped.";
  if (kind === "provider-error") {
    const status = (e as { status?: unknown }).status;
    if (status === 401 || status === 403) return "The connection's key was not accepted. Check it in Zephium's Settings › Applets.";
    if (status === 429) return "The connection is busy or out of credit. Try again in a moment.";
    return "The model could not answer just now. Try again in a moment.";
  }
  if (/too many/.test(message)) return "Zephium is busy with other calls. Try again in a moment.";
  return "The connection could not be reached. Check the network and try again.";
}
