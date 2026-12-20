/**
 * The providers Lära may send to, fixed in code: US or European companies only. Through OpenRouter,
 * chat calls (reading, the tutor, explainers) go only to Wafer, Sail Research and Together, and
 * embeddings only to Google (Vertex or AI Studio). Directly, Lära also talks to Anthropic (through the
 * Claude Code program, or its own API when ANTHROPIC_API_KEY is set) and to OpenAI when its key is set;
 * those need no provider list, and no other company is reached directly.
 *
 * The OpenRouter clients check every list they are given against this one, and a call naming any
 * other provider is refused before anything is sent, with a plain reason. A call that names no list
 * is kept to the allowed ones. Browser-safe: no Node or Bun API.
 */
import { ModelError } from "./errors.ts";

/** What a call is for: the allowed list differs by it. */
export type ProviderPurpose = "chat" | "embed";

/** OpenRouter's routing slugs Lära may use, by purpose. Changing this list is a decision of the owner's, never a setting. */
export const ALLOWED_PROVIDERS: Readonly<Record<ProviderPurpose, readonly string[]>> = Object.freeze({
  chat: Object.freeze(["wafer", "sail-research", "together"]),
  embed: Object.freeze(["google-vertex", "google-ai-studio"]),
});

/** The company behind each allowed slug, as a person reads it. */
export const PROVIDER_COMPANIES: Readonly<Record<string, string>> = Object.freeze({
  wafer: "Wafer",
  "sail-research": "Sail Research",
  together: "Together",
  "google-vertex": "Google",
  "google-ai-studio": "Google",
});

/** OpenRouter's host; a base URL on it is an OpenRouter route and its providers are checked. */
export const OPENROUTER_HOST = "openrouter.ai";

/** Whether a base URL is OpenRouter's ("https://openrouter.ai/api/v1"). A text that does not read is not. */
export function isOpenRouterUrl(baseUrl: string): boolean {
  const m = /^https?:\/\/([^/:?#]+)/i.exec(baseUrl.trim());
  const host = m?.[1]?.toLowerCase();
  return host === OPENROUTER_HOST || (host !== undefined && host.endsWith("." + OPENROUTER_HOST));
}

/**
 * A provider's name as OpenRouter's routing slug: OpenRouter's replies name providers as a person reads them
 * ("Wafer", "Sail Research", "Together") while the lists hold slugs ("wafer", "sail-research"). Lower case,
 * spaces, underscores and dots as single hyphens, nothing else kept but letters, digits, hyphens and a
 * quantisation tag after "/" ("together/fp8" stays "together/fp8").
 */
export function providerSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_.]+/gu, "-")
    .replace(/[^a-z0-9/-]/gu, "")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "");
}

/**
 * Whether a provider named in a request or a reply is one Lära allows for this purpose, compared by slug, so
 * "Sail Research", "sail-research" and "SAIL_RESEARCH" are the same provider. A quantisation tag after "/"
 * ("together/fp8") is the same provider. An empty name is not allowed.
 */
export function isAllowedProvider(name: string, purpose: ProviderPurpose, allowed: readonly string[] = ALLOWED_PROVIDERS[purpose]): boolean {
  const slug = providerSlug(name).split("/")[0] ?? "";
  return slug !== "" && allowed.some((ok) => providerSlug(ok) === slug);
}

const listWords = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? "") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1]);

/**
 * Why a list of provider slugs may not be used for this purpose, in plain words, or null when every
 * slug is allowed. An empty or absent list is allowed: the client then keeps to the allowed ones.
 */
export function providerRefusal(slugs: readonly string[] | undefined, purpose: ProviderPurpose): string | null {
  if (slugs === undefined) return null;
  const allowed = ALLOWED_PROVIDERS[purpose];
  const outside = [...new Set(slugs.filter((s) => !isAllowedProvider(s, purpose, allowed)))];
  if (outside.length === 0) return null;
  const what = purpose === "chat" ? "Model calls go" : "Search by meaning goes";
  return what + " only to " + listWords(allowed) + ". " + listWords(outside) + (outside.length === 1 ? " is" : " are") + " not allowed.";
}

/** The refusal as the error every client throws: kind "provider-not-allowed", before anything is sent. */
export function providerNotAllowed(reason: string): ModelError {
  return new ModelError({ kind: "provider-not-allowed", message: reason, requests: 0 });
}

/**
 * The lists an OpenRouter call sends: the ones given, or the allowed list as "only" when none is
 * given. Throws providerNotAllowed when a given list names another provider.
 */
export function checkedProviders(
  given: { readonly allowedProviders?: readonly string[] | undefined; readonly providerOrder?: readonly string[] | undefined },
  purpose: ProviderPurpose,
): { allowedProviders?: readonly string[]; providerOrder?: readonly string[] } {
  const reason = providerRefusal([...(given.allowedProviders ?? []), ...(given.providerOrder ?? [])], purpose);
  if (reason !== null) throw providerNotAllowed(reason);
  // Sent as OpenRouter's slugs whatever case they were given in ("Wafer" is sent as "wafer").
  const only = given.allowedProviders !== undefined && given.allowedProviders.length > 0 ? given.allowedProviders.map(providerSlug) : undefined;
  const order = given.providerOrder !== undefined && given.providerOrder.length > 0 ? given.providerOrder.map(providerSlug) : undefined;
  if (only === undefined && order === undefined) return { allowedProviders: ALLOWED_PROVIDERS[purpose] };
  return { ...(only !== undefined ? { allowedProviders: only } : {}), ...(order !== undefined ? { providerOrder: order } : {}) };
}
