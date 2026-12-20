/**
 * Display words, one of each, for every surface (the page, the server, the applet): a model, a provider and a
 * connection as a person reads them, and a cost in plain words. Ids, slugs and exact figures stay in data and logs;
 * a person reads "Claude Sonnet 5.5", "OpenRouter", "under a cent". Pure.
 */

/** Models whose makers spell them in a way the rules below cannot guess. */
export const MODEL_NAMES: Readonly<Record<string, string>> = {
  "qwen/qwen3.8-27b": "Qwen 3.8 27B",
  "deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "google/gemini-embedding-2": "Gemini Embedding 2",
  "openai/whisper-large-v3": "Whisper large v3",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

/** Providers and connections by the names their companies write. */
export const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  openrouter: "OpenRouter",
  "claude-code": "Claude Code",
  anthropic: "Anthropic",
  openai: "OpenAI",
  wafer: "Wafer",
  "sail-research": "Sail Research",
  together: "Together",
  "google-vertex": "Google Vertex",
  "google-ai-studio": "Google AI Studio",
  google: "Google",
};

/** Makers' own spelling of their names, for a model or provider not in the tables. */
const BRANDS: Readonly<Record<string, string>> = { deepseek: "DeepSeek", openai: "OpenAI", openrouter: "OpenRouter", gpt: "GPT", ai: "AI", tts: "TTS", api: "API", llm: "LLM" };

const cap = (w: string): string => (w === "" ? w : (BRANDS[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1)));

/**
 * A model id as a person reads it: "qwen/qwen3.8-27b" is "Qwen 3.8 27B", "claude-sonnet-5-5" and
 * "anthropic/claude-sonnet-5.5" are "Claude Sonnet 5.5", "google/gemini-2.5-flash" is "Gemini 2.5 Flash". The table
 * first; else the maker before the slash and a ":variant" are left out, and the rest is tidied word by word, so an
 * unknown id never shows as a slug.
 */
export function modelWords(id: string): string {
  const known = MODEL_NAMES[id] ?? MODEL_NAMES[id.toLowerCase()];
  if (known !== undefined) return known;
  // Words that are already a name ("GPT-6 Luna", "Claude Opus 5.5") stay as they are.
  if (/\s/.test(id.trim()) && !/[/:]/.test(id)) return id.trim();
  const name = (id.trim().split("/").pop() ?? id).split(":")[0] ?? "";
  const words = name
    .split(/[-_\s]+/)
    .filter((w) => w !== "")
    .flatMap((w) => {
      // A size such as 27b or 8x7b reads in capitals.
      if (/^\d+(\.\d+)?(x\d+)?[bmk]$/i.test(w)) return [w.toUpperCase().replace("X", "x")];
      // A version as v4.1 is one word: "V4.1".
      if (/^v\d[\d.]*$/i.test(w)) return ["V" + w.slice(1)];
      // Letters then a version, as qwen3.8: two words ("k2" stays one).
      const m = /^([a-z]{2,})(\d[\d.]*)$/i.exec(w);
      return m ? [cap(m[1]!), m[2]!] : [cap(w)];
    });
  // Numbers in a row are one version: "claude-sonnet-5-5" is "Claude Sonnet 5.5".
  const merged: string[] = [];
  for (const w of words) {
    const last = merged[merged.length - 1];
    if (last !== undefined && /^\d+$/.test(w) && /^\d+(\.\d+)*$/.test(last)) merged[merged.length - 1] = last + "." + w;
    else merged.push(w);
  }
  return merged.length > 0 ? merged.join(" ") : id;
}

/** A provider's routing name as a name: "wafer" is "Wafer", "google-ai-studio" is "Google AI Studio". */
export function providerWords(slug: string): string {
  return (
    PROVIDER_NAMES[slug] ??
    PROVIDER_NAMES[slug.toLowerCase()] ??
    slug
      .split(/[-_\s/]+/)
      .filter((w) => w !== "")
      .map(cap)
      .join(" ")
  );
}

/**
 * A connection as a person knows it: the service its host reaches ("openrouter.ai" is "OpenRouter"), a known
 * provider's name as the company writes it ("openrouter" is "OpenRouter"), else the name the person gave it.
 */
export function connectionWords(name: string, host?: string): string {
  const h = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (h === "openrouter.ai" || h.endsWith(".openrouter.ai")) return "OpenRouter";
  if (h === "api.openai.com") return "OpenAI";
  if (h === "api.anthropic.com") return "Anthropic";
  return PROVIDER_NAMES[name.toLowerCase()] ?? name;
}

/** "a", "a and b", "a, b and c". */
export const listWords = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? "") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1]);

/**
 * Who answers, in words: the model by name and the way it goes. "Claude Opus, through Claude Code";
 * "Qwen 3.8 27B, through OpenRouter on Wafer and Together"; "Claude Sonnet 5.5, straight to Anthropic".
 */
export function whoWords(route: string, model: string, providers: readonly string[] = []): string {
  const name = modelWords(model);
  if (route === "claude-code") return (name.startsWith("Claude") ? name : "Claude " + name) + ", through Claude Code";
  if (route === "openrouter") return name + ", through OpenRouter" + (providers.length > 0 ? " on " + listWords(providers.map(providerWords)) : "");
  return name + ", straight to " + providerWords(route);
}

/**
 * The model in a "who" line as a person reads it: an id becomes its name ("qwen/qwen3.8-27b, through OpenRouter" is
 * "Qwen 3.8 27B, through OpenRouter"); words that are already a name ("Claude Opus, through Claude Code") stay.
 */
export function humanWho(who: string): string {
  const w = who.trim();
  const m = /^(\S+?)(,?)(\s.*)?$/su.exec(w);
  if (m === null) return w;
  const first = m[1]!;
  if (!/[/:_-]/.test(first) && !/\d/.test(first)) return w;
  return modelWords(first) + m[2] + (m[3] ?? "");
}

/**
 * A cost as a person reads it, the one way every surface says one: "free" for nothing, "under a cent" below one
 * cent, else dollars and cents ("$0.04", "$1.20"). Never "$0.0000": exact figures wait behind a Details.
 */
export function plainCost(usd: number): string {
  if (!(usd > 0)) return "free";
  if (usd < 0.01) return "under a cent";
  return "$" + usd.toFixed(2);
}

/** A cost not yet exact (an estimate, or a sum a person reads at a glance): "about $0.12", "under a cent", "free". */
export function aboutCost(usd: number): string {
  const p = plainCost(usd);
  return p.startsWith("$") ? "about " + p : p;
}

/** A price phrase made plain: each "$0.0045" under a cent says "under a cent" ("$0.0045 a minute" is "under a cent a minute"). */
export function plainPrice(words: string): string {
  return words.replace(/\$(\d+(?:\.\d+)?)/g, (all, n: string) => (Number(n) > 0 && Number(n) < 0.01 ? "under a cent" : all));
}
