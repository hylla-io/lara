/**
 * GET and PUT /api/models: every job a model does, with where it runs, the chosen model and the
 * short list to choose from, each with its list price, today's and this month's real spend, what is
 * sent where in one plain line, and the provider order; and the person's change, checked strictly.
 *
 * A change is refused (400, with a plain reason) when its shape does not read, when it names a route
 * the job does not take or this Mac cannot reach, or when it names a provider outside Lära's fixed
 * list (uttag's allowed-providers.ts; the model client refuses one again at the call). A saved change
 * is kept in data/models.json and in the shared log (models-store.ts), and used from the next call
 * (search by meaning: from the next start). CONTRACT.md, "Models", lists the answers.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { applyModelsPatch, ContractError, isRecord, type JobChoice, type ModelChoices, type ModelJob, type ModelsPatch, readModelsPatch } from "lara-delat";
import { ALLOWED_PROVIDERS, PROVIDER_COMPANIES, providerRefusal, STRIPPED_MODELS } from "uttag";
import { fixerOf, type FixerId, listenerOf, LISTENERS, type SpeechSettings } from "tal";
import { fixerModel } from "lara-delat";
import { type ChatChoice as ChatChoiceLike, CLAUDE_TUTOR_MODEL, type Effective, effectiveModels, type StartModels } from "./live-models.ts";
import { voiceLabel } from "lara-rost";
import { chatPrice, embedPrice, fixerChatPrice, FIXERS, fixPrice, listenPrice, PRICE_NOT_KNOWN, type PriceView, voicePrice } from "./model-prices.ts";
import type { JobSpend } from "./model-spend.ts";
import type { ModelsStore } from "./models-store.ts";
import { keptSettings } from "./speech-route.ts";
import { API_MODELS_READ_CHECK, type ReadCheckAnswer } from "./reader-check-route.ts";
import { thinkWords } from "lara-delat";
import { type DirectRoute, directIds, directModelOf, isDirectRoute, thinkable } from "./direct-models.ts";

export { API_MODELS_READ_CHECK } from "./reader-check-route.ts";

/** "Let it think" on a chat job's row: on or off, and when on, what thinking does to cost and time. */
export interface ThinkView {
  readonly on: boolean;
  readonly words: string | null;
}

export const API_MODELS = "/api/models";
/** "Let it think" on, for a model straight to Anthropic or OpenAI: what both companies' docs say, nothing measured here. */
export const DIRECT_THINK_WORDS = "Thinking is on: slower, and its thinking is paid as output tokens.";

export const isModelsPath = (path: string): boolean => path === API_MODELS || path === API_MODELS_READ_CHECK;
export const modelsMethods = (path: string = API_MODELS): readonly string[] => (path === API_MODELS_READ_CHECK ? ["POST"] : ["GET", "PUT"]);

/** The reader's model of lara.example.json, offered beside what is configured. */
export const EXAMPLE_READ_MODEL = "qwen/qwen3.8-27b";
/** The embedding model of lara.example.json. */
export const EXAMPLE_EMBED_MODEL = "google/gemini-embedding-2";

export type ViewJob = ModelJob | "voice";

export interface OptionView {
  readonly model: string;
  /** A name for a choice whose id is not a model id (listening, fixing). */
  readonly name?: string;
  readonly price: PriceView;
  /** For listening and fixing: what this choice sends where. */
  readonly sends?: string;
  /** Straight to a company: true when "Let it think" can turn this model's thinking off and on (direct-models.ts). */
  readonly think?: boolean;
}

export interface RouteView {
  readonly route: string;
  readonly words: string;
  /** The models offered on this route, the current one first when it is on it. */
  readonly options: readonly OptionView[];
  /** Whether any OpenAI-compatible id may be typed ("Other…"). */
  readonly other: boolean;
  /** What is sent where on this route, for a choice kept on one device; absent for a list of choices (each option says it). */
  readonly sends?: string;
}

export interface JobView {
  readonly job: ViewJob;
  readonly title: string;
  /** The routes this Mac can reach for the job; empty when it is not chosen here. */
  readonly routes: readonly RouteView[];
  readonly route: string | null;
  /** Where it runs, in words: "On your Mac, through OpenRouter". */
  readonly where: string;
  readonly model: string | null;
  /** The model in words for choices whose id is not a model id. */
  readonly name?: string;
  readonly price: PriceView;
  /** What is sent where, in one plain line. */
  readonly sends: string;
  /** Reading only. */
  readonly fallbacks?: readonly string[];
  /** OpenRouter only: the order, and the allowed providers it may hold. */
  readonly providers?: readonly string[];
  readonly allowedProviders?: readonly string[];
  readonly spend: JobSpend | null;
  /** "list-price-subscription": Claude Code reports a list price for calls not billed one by one. */
  readonly spendKind: "reported" | "list-price-subscription";
  /** The person's own choice is saved (else it is how the Mac was started). */
  readonly saved: boolean;
  /** When a change is used: at once, or from the next start of Lära on the Mac. */
  readonly applies: "now" | "next-start";
  /** false for a job shown here but chosen elsewhere (the voice; listening and fixing). */
  readonly editable: boolean;
  /** Chosen in another section of Settings: the row links there ("Change in Speech"). */
  readonly changeIn?: "speech";
  /** "Let it think", for a chat model through OpenRouter or straight to a company whose docs give a switch; absent elsewhere (Claude Code, a model that always thinks). */
  readonly think?: ThinkView;
}

export interface ModelsView {
  readonly v: 1;
  readonly jobs: readonly JobView[];
}

/** What the Mac can reach, by name only: never a key. */
export interface Reach {
  readonly openrouter: boolean;
  readonly openai: boolean;
  /** ANTHROPIC_API_KEY is set: Anthropic's own API, straight from the Mac. Left out: not reachable. */
  readonly anthropic?: boolean;
  readonly claudeCode: boolean;
}

export const TITLES: Readonly<Record<ViewJob, string>> = {
  read: "Reading your handwriting",
  tutor: "The tutor",
  explainer: "Making explainers",
  meaning: "Search by meaning",
  listen: "Listening",
  fix: "Fixing what was heard",
  voice: "The voice of explainers",
  agent: "The agent on the page",
};

const ROUTE_WORDS: Readonly<Record<string, string>> = {
  openrouter: "On your Mac, through OpenRouter",
  "claude-code": "On your Mac, through Claude Code",
  openai: "On your Mac, straight to OpenAI",
  anthropic: "On your Mac, straight to Anthropic",
  "same-as-tutor": "The tutor's choice",
};

const ROUTE_NAMES: Readonly<Record<string, string>> = { openrouter: "OpenRouter", "claude-code": "Claude Code", openai: "OpenAI", anthropic: "Anthropic", "same-as-tutor": "the tutor's choice" };

const listWords = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? "") : items.slice(0, -1).join(", ") + " or " + items[items.length - 1]);
const companiesOf = (slugs: readonly string[]): string => listWords([...new Set(slugs.map((s) => PROVIDER_COMPANIES[s] ?? s))]);
const unique = (xs: readonly (string | null | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => typeof x === "string" && x !== ""))];

function to(route: string, providers: readonly string[], purpose: "chat" | "embed"): string {
  if (route === "claude-code") return "Anthropic, through Claude Code on your Mac";
  if (route === "openai") return "OpenAI";
  if (route === "anthropic") return "Anthropic";
  return companiesOf(providers.length > 0 ? providers : ALLOWED_PROVIDERS[purpose]) + ", through OpenRouter";
}

/** A direct model's name ("Claude Opus 5.5"), for a choice whose id does not read as words. */
const directName = (route: string, model: string | null): { name: string } | Record<string, never> => {
  const d = model === null ? undefined : directModelOf(route, model);
  return d === undefined ? {} : { name: d.name };
};
const chatOptions = (route: string, models: readonly string[]): OptionView[] =>
  models.map((model) => ({ model, ...directName(route, model), price: chatPrice(route, model), ...(isDirectRoute(route) && thinkable(route, model) ? { think: true } : {}) }));

export interface ViewInput {
  readonly start: StartModels;
  readonly saved: ModelChoices;
  readonly reach: Reach;
  readonly spend: Readonly<Partial<Record<ViewJob, JobSpend | null>>>;
  /** The voice chosen for explainers (lara-rost's voice.json), or null. */
  readonly voice: string | null;
  /** The tutor was on at the start, so a new choice of its model is used at once; else from the next start. */
  readonly tutorLive?: boolean;
  /** Settings › Speech as kept on the Mac (speech-route.ts); left out: the owner's default. */
  readonly speech?: SpeechSettings;
}

/** The whole view, from the start, the saved choices, what the Mac can reach and the ledgers' sums. Pure. */
export function modelsView(input: ViewInput): ModelsView {
  const eff = effectiveModels(input.start, input.saved);
  const { start, reach, saved } = input;
  // Each route only when this Mac can reach it: a key's name set, never its value.
  const chatRoutes = (offer: (route: "openrouter" | "claude-code" | DirectRoute) => RouteView): RouteView[] => [
    ...(reach.openrouter ? [offer("openrouter")] : []),
    ...(reach.claudeCode ? [offer("claude-code")] : []),
    ...(reach.anthropic === true ? [offer("anthropic")] : []),
    ...(reach.openai ? [offer("openai")] : []),
  ];
  const spendOf = (job: ViewJob): JobSpend | null => input.spend[job] ?? null;

  // Reading.
  const readOr = unique([eff.read.route === "openrouter" ? eff.read.model : null, start.read.route === "openrouter" ? start.read.model : null, ...start.read.fallbacks, ...eff.read.fallbacks, EXAMPLE_READ_MODEL]);
  const readCc = unique([eff.read.route === "claude-code" ? eff.read.model : null, ...STRIPPED_MODELS]);
  const read: JobView = {
    job: "read",
    title: TITLES.read,
    routes: chatRoutes((route) => ({ route, words: ROUTE_WORDS[route]!, options: chatOptions(route, route === "openrouter" ? readOr : route === "claude-code" ? readCc : directIds(route)), other: route === "openrouter" })),
    route: eff.read.route,
    where: ROUTE_WORDS[eff.read.route]!,
    model: eff.read.model,
    ...directName(eff.read.route, eff.read.model),
    price: eff.read.model === null ? PRICE_NOT_KNOWN : chatPrice(eff.read.route, eff.read.model),
    sends: "Your writing goes as a picture to " + to(eff.read.route, eff.read.providers, "chat") + ".",
    allowedProviders: ALLOWED_PROVIDERS.chat,
    ...(eff.read.route === "openrouter" ? { fallbacks: eff.read.fallbacks, providers: eff.read.providers.length > 0 ? eff.read.providers : ALLOWED_PROVIDERS.chat } : {}),
    spend: spendOf("read"),
    spendKind: eff.read.route === "claude-code" ? "list-price-subscription" : "reported",
    saved: saved.read !== undefined,
    applies: "now",
    editable: true,
  };

  // The tutor (and the agent on the page, which asks it).
  const tutorOr = unique([eff.tutor?.route === "openrouter" ? eff.tutor.model : null, start.tutor?.route === "openrouter" ? start.tutor.model : null, ...readOr]);
  const chatJob = (job: "tutor" | "explainer" | "agent", c: Effective["tutor"], sendsWhat: string): JobView => ({
    job,
    title: TITLES[job],
    routes: [
      ...(job === "explainer" || job === "agent" ? [{ route: "same-as-tutor", words: ROUTE_WORDS["same-as-tutor"]!, options: [], other: false }] : []),
      ...chatRoutes((route) => ({ route, words: ROUTE_WORDS[route]!, options: chatOptions(route, route === "openrouter" ? tutorOr : route === "claude-code" ? [CLAUDE_TUTOR_MODEL] : directIds(route)), other: route === "openrouter" })),
    ],
    route: c?.route ?? null,
    where: c === null ? "Off: no model is chosen" : ROUTE_WORDS[c.route]!,
    model: c?.model ?? null,
    ...(c === null ? {} : directName(c.route, c.model)),
    price: c === null ? PRICE_NOT_KNOWN : chatPrice(c.route, c.model),
    sends: c === null ? "Nothing is sent." : sendsWhat + " go to " + to(c.route, c.providers, "chat") + ".",
    allowedProviders: ALLOWED_PROVIDERS.chat,
    ...(c?.route === "openrouter" ? { providers: c.providers.length > 0 ? c.providers : ALLOWED_PROVIDERS.chat } : {}),
    spend: spendOf(job),
    spendKind: c?.route === "claude-code" ? "list-price-subscription" : "reported",
    saved: saved[job] !== undefined,
    // The agent's model is made again at each change; the tutor's and the explainers' only when the tutor was on at the start.
    applies: job === "agent" || input.tutorLive !== false ? "now" : "next-start",
    editable: true,
  });
  const tutor = chatJob("tutor", eff.tutor, "Your question and the text you ask about");
  const explainerSame = eff.explainer === "same-as-tutor";
  const explainerBase = chatJob("explainer", explainerSame ? eff.tutor : (eff.explainer as Exclude<Effective["explainer"], "same-as-tutor">), "The question and the course's text");
  const explainer: JobView = explainerSame
    ? { ...explainerBase, route: "same-as-tutor", where: ROUTE_WORDS["same-as-tutor"]!, sends: eff.tutor === null ? "Nothing is sent." : "Made with the tutor's model: " + explainerBase.sends.charAt(0).toLowerCase() + explainerBase.sends.slice(1) }
    : explainerBase;

  // Search by meaning.
  const m = eff.meaning;
  const embedOptions = (route: string, models: readonly string[]): OptionView[] => models.map((model) => ({ model, price: embedPrice(route, model, start.meaning) }));
  const meaningRoutes: RouteView[] = start.meaning === null ? [] : [
    ...(reach.openrouter ? [{ route: "openrouter", words: ROUTE_WORDS.openrouter!, options: embedOptions("openrouter", unique([m?.route === "openrouter" ? m.model : null, start.meaning?.route === "openrouter" ? start.meaning.model : null, EXAMPLE_EMBED_MODEL])), other: true }] : []),
    ...(reach.openai ? [{ route: "openai", words: ROUTE_WORDS.openai!, options: embedOptions("openai", unique([m?.route === "openai" ? m.model : null, start.meaning?.route === "openai" ? start.meaning.model : null])), other: true }] : []),
  ];
  const meaning: JobView = {
    job: "meaning",
    title: TITLES.meaning,
    routes: meaningRoutes,
    route: m?.route ?? null,
    where: start.meaning === null ? "Not set up on your Mac yet" : m === null ? "Off: no model is chosen" : ROUTE_WORDS[m.route]!,
    model: m?.model ?? null,
    price: m === null ? PRICE_NOT_KNOWN : embedPrice(m.route, m.model, start.meaning),
    sends: m === null || start.meaning === null ? "Nothing is sent." : "Your notes' text and the sections you keep as pictures go to " + to(m.route, m.providers, "embed") + ", while search by meaning is on.",
    allowedProviders: ALLOWED_PROVIDERS.embed,
    ...(m?.route === "openrouter" ? { providers: m.providers.length > 0 ? m.providers : ALLOWED_PROVIDERS.embed } : {}),
    spend: spendOf("meaning"),
    spendKind: "reported",
    saved: saved.meaning !== undefined,
    applies: "next-start",
    editable: start.meaning !== null,
  };

  // Listening and fixing: chosen in Settings › Speech (speech-route.ts keeps them), shown here with price and spend.
  const speech = input.speech ?? keptSettings(null);
  const heard = listenerOf(speech);
  const listen: JobView = {
    job: "listen",
    title: TITLES.listen,
    routes: [],
    route: "catalog",
    where: heard.capture === "system" ? "On this device" : heard.endpoint?.host === "api.openai.com" ? ROUTE_WORDS.openai! : "On your Mac, through OpenRouter",
    model: heard.id,
    name: heard.name,
    price: listenPrice(heard.id),
    sends: heard.sendsTo,
    spend: spendOf("listen"),
    spendKind: "reported",
    saved: true,
    applies: "now",
    editable: false,
    changeIn: "speech",
  };
  const chatFixer = speech.fixer === "chat" ? fixerModel(speech.fixerModel) : undefined;
  const fixId = (speech.fixer === "chat" ? "chat" : (FIXERS as readonly string[]).includes(speech.fixer) ? speech.fixer : "none") as FixerId;
  const fixer = fixerOf(fixId);
  const fix: JobView = {
    job: "fix",
    title: TITLES.fix,
    routes: [],
    route: "catalog",
    where: fixId === "harness" ? ROUTE_WORDS["claude-code"]! : fixId === "chat" ? ROUTE_WORDS.openrouter! : "No second call",
    model: fixId === "chat" ? (chatFixer?.id ?? speech.fixerModel ?? null) : fixId,
    name: fixId === "chat" ? (chatFixer?.name ?? speech.fixerModel ?? "A chat model") : fixer.name,
    price: fixId === "chat" ? fixerChatPrice(chatFixer) : fixPrice(fixId),
    sends: fixId === "chat" ? "What was heard goes to " + companiesOf(chatFixer?.providers ?? ALLOWED_PROVIDERS.chat) + ", through OpenRouter, to be fixed." : fixer.sendsTo,
    spend: spendOf("fix"),
    spendKind: fixId === "harness" ? "list-price-subscription" : "reported",
    saved: true,
    applies: "now",
    editable: false,
    changeIn: "speech",
  };

  // The voice: shown with its price and spend; chosen where an explainer is played.
  const v = input.voice;
  const voiceProvider = v?.split(":")[0] ?? "";
  const voice: JobView = {
    job: "voice",
    title: TITLES.voice,
    routes: [],
    route: null,
    where: v === null ? "None chosen yet" : voiceProvider === "mac" ? "On your Mac" : voiceProvider === "openai" ? ROUTE_WORDS.openai! : "On your Mac, through OpenRouter",
    model: v,
    ...(v === null ? {} : { name: voiceLabel(v) }),
    price: v === null ? PRICE_NOT_KNOWN : voicePrice(v),
    sends: v === null || voiceProvider === "mac" ? "Nothing is sent: voices are chosen when you play an explainer." : "An explainer's words go to " + (voiceProvider === "openai" ? "OpenAI" : "OpenRouter") + " to be spoken. You choose the voice when you play an explainer.",
    spend: spendOf("voice"),
    spendKind: "reported",
    saved: false,
    applies: "now",
    editable: false,
  };
  // Each route says what it would send where, so a choice kept on one device shows its own line.
  const withSends = (j: JobView): JobView => ({
    ...j,
    routes: j.routes.map((r) => (r.route === "catalog" ? r : { ...r, sends: routeSends(j.job, r.route, j.route === r.route && j.providers !== undefined ? j.providers : []) })),
  });
  // The agent on the page: its own model, or the tutor's.
  const agentSame = eff.agent === "same-as-tutor";
  const agentBase = chatJob("agent", agentSame ? eff.tutor : (eff.agent as Exclude<Effective["agent"], "same-as-tutor">), "A short description of the page (no picture), its recent changes and your words");
  const agent: JobView = agentSame
    ? { ...agentBase, route: "same-as-tutor", where: ROUTE_WORDS["same-as-tutor"]!, sends: eff.tutor === null ? "Nothing is sent: Tidy, Line these up and Make this a section work by rule." : "With the tutor's model: " + agentBase.sends.charAt(0).toLowerCase() + agentBase.sends.slice(1) }
    : agentBase;
  // "Let it think": a chat model through OpenRouter, or a direct one with a switch, is told; a job on the tutor's choice follows the tutor's row.
  // The measured words are of one model through OpenRouter (lara-delat think.ts); straight to a company, they say only what its docs say:
  // thinking is paid as output tokens (https://platform.claude.com/docs/en/build-with-claude/thinking,
  // https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).
  const thinkView = (on: boolean, route: string = "openrouter"): ThinkView => ({ on, words: on ? (isDirectRoute(route) ? DIRECT_THINK_WORDS : thinkWords()) : null });
  const ownChat = (c: Effective["explainer"]): ChatChoiceLike | null => (c === "same-as-tutor" ? null : c);
  const thinkOf: Partial<Record<ViewJob, ThinkView>> = {
    ...(thinkable(eff.read.route, eff.read.model) ? { read: thinkView(eff.read.think === true, eff.read.route) } : {}),
    ...(eff.tutor !== null && thinkable(eff.tutor.route, eff.tutor.model) ? { tutor: thinkView(eff.tutor.think !== false, eff.tutor.route) } : {}),
    ...(ownChat(eff.explainer) !== null && thinkable(ownChat(eff.explainer)!.route, ownChat(eff.explainer)!.model) ? { explainer: thinkView(ownChat(eff.explainer)!.think !== false, ownChat(eff.explainer)!.route) } : {}),
    ...(ownChat(eff.agent) !== null && thinkable(ownChat(eff.agent)!.route, ownChat(eff.agent)!.model) ? { agent: thinkView(ownChat(eff.agent)!.think !== false, ownChat(eff.agent)!.route) } : {}),
    ...(fixId === "chat" ? { fix: thinkView(eff.fixThink === true) } : {}),
  };
  const withThink = (j: JobView): JobView => (thinkOf[j.job] !== undefined ? { ...j, think: thinkOf[j.job]! } : j);
  return { v: 1, jobs: [read, tutor, explainer, agent, meaning, listen, fix, voice].map(withSends).map(withThink) };
}

/** What a job sends where on a route, in one plain line. */
export function routeSends(job: ViewJob, route: string, providers: readonly string[]): string {
  if (route === "same-as-tutor") return "Made with the tutor's model.";
  if (job === "read") return "Your writing goes as a picture to " + to(route, providers, "chat") + ".";
  if (job === "tutor") return "Your question and the text you ask about go to " + to(route, providers, "chat") + ".";
  if (job === "explainer") return "The question and the course's text go to " + to(route, providers, "chat") + ".";
  if (job === "agent") return "A short description of the page (no picture), its recent changes and your words go to " + to(route, providers, "chat") + ".";
  if (job === "meaning") return "Your notes' text and the sections you keep as pictures go to " + to(route, providers, "embed") + ", while search by meaning is on.";
  return "";
}

/** OpenRouter's and OpenAI's ids: vendor/name with an optional :variant (OpenAI's own may have no vendor). */
const OPENROUTER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const OPENAI_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

/** Why a patch may not be saved, in plain words, or null when it may. The shape is already checked (lara-delat). */
export function patchRefusal(patch: ModelsPatch, reach: Reach): { error: "provider-not-allowed" | "bad-request"; message: string } | null {
  const bad = (message: string) => ({ error: "bad-request" as const, message });
  for (const [job, c] of Object.entries(patch) as [ModelJob, JobChoice | null][]) {
    if (c === null) continue;
    const routes: readonly string[] =
      job === "read" || job === "tutor" ? ["openrouter", "claude-code", "anthropic", "openai"] : job === "explainer" || job === "agent" ? ["same-as-tutor", "openrouter", "claude-code", "anthropic", "openai"] : job === "meaning" ? ["openrouter", "openai"] : [];
    if (c.route !== undefined) {
      if (!routes.includes(c.route)) return bad(TITLES[job] + " cannot use " + (ROUTE_NAMES[c.route] ?? c.route) + ".");
      if (c.route === "openrouter" && !reach.openrouter) return bad("OpenRouter has no key on this Mac, so it cannot be chosen.");
      if (c.route === "openai" && !reach.openai) return bad("OpenAI has no key on this Mac, so it cannot be chosen.");
      if (c.route === "anthropic" && reach.anthropic !== true) return bad("Anthropic has no key on this Mac, so it cannot be chosen.");
      if (c.route === "claude-code" && !reach.claudeCode) return bad("Claude Code is not set up on this Mac, so it cannot be chosen.");
    }
    // Listening and fixing are kept by Settings › Speech (speech-route.ts): one setting, one place to change it.
    // Fixing's "Let it think" alone is kept here, beside its price.
    const thinkOnly = Object.keys(c).length === 1 && c.think !== undefined;
    if (job === "listen" || (job === "fix" && !thinkOnly)) return bad(TITLES[job] + " is chosen in Settings › Speech.");
    if (job === "fix") continue;
    if (c.providers !== undefined) {
      if (c.route !== "openrouter") return bad("A provider order goes only with OpenRouter.");
      if (c.providers.length === 0) return bad("Keep at least one provider in the order.");
      const reason = providerRefusal(c.providers, job === "meaning" ? "embed" : "chat");
      if (reason !== null) return { error: "provider-not-allowed", message: reason };
    }
    if (c.fallbacks !== undefined && c.route !== "openrouter") return bad("Fallback models go only with OpenRouter.");
    if (c.model !== undefined) {
      if (c.route === undefined) return bad("Name the route with the model.");
      if (c.route === "same-as-tutor") return bad("The tutor's choice takes no model of its own.");
      if (c.route === "claude-code") {
        const allowed: readonly string[] = job === "read" ? STRIPPED_MODELS : [CLAUDE_TUTOR_MODEL];
        if (!allowed.includes(c.model)) return bad("Through Claude Code, " + TITLES[job].toLowerCase() + " uses " + allowed.join(", ") + ".");
      } else if (isDirectRoute(c.route) && job !== "meaning") {
        // Straight to a company, a chat job takes only a listed model: its price and thinking switch are known.
        if (directModelOf(c.route, c.model) === undefined) return bad("Straight to " + ROUTE_NAMES[c.route] + ", " + TITLES[job].toLowerCase() + " uses " + directIds(c.route).join(", ") + ".");
      } else if (!(c.route === "openai" ? OPENAI_ID : OPENROUTER_ID).test(c.model)) return bad("A model id is like " + (job === "meaning" ? EXAMPLE_EMBED_MODEL : EXAMPLE_READ_MODEL) + ".");
    } else if (c.route === "openrouter" || c.route === "openai" || c.route === "anthropic") return bad("Name the model with the route.");
    for (const f of c.fallbacks ?? []) if (!OPENROUTER_ID.test(f)) return bad("A model id is like " + EXAMPLE_READ_MODEL + ".");
  }
  return null;
}

export interface ModelsApiDeps {
  readonly store: ModelsStore;
  readonly start: StartModels;
  readonly reach: () => Reach;
  /** Today's and this month's spend of a job; null when it is not counted or cannot be read. */
  readonly spend: (job: ViewJob, eff: Effective) => Promise<JobSpend | null>;
  readonly voice: () => Promise<string | null>;
  /** Settings › Speech as kept on the Mac; left out: the owner's default is shown. */
  readonly speech?: () => Promise<SpeechSettings>;
  /** The tutor was on at the start (see ViewInput). */
  readonly tutorLive?: boolean;
  /** Told after a saved change, to use it from the next call. */
  readonly applied: (eff: Effective) => void | Promise<void>;
  /** The reader's self-check (reader-check-route.ts); absent: POST /api/models/read-check answers 404. */
  readonly readCheck?: () => Promise<ReadCheckAnswer>;
  readonly log: (line: string) => void;
}

export interface ModelsApi {
  get(path: string): Promise<Response | null>;
  put(path: string, raw: string): Promise<Response | null>;
  /** POST /api/models/read-check: the reader's self-check. */
  post(path: string, raw: string): Promise<Response | null>;
  /**
   * Runs one request's work with the choices its device keeps for itself (the x-lara-models header, or the
   * lara-models query field from inside ro; checked as strictly as a PUT; one that does not pass is ignored),
   * so its calls go to its own models.
   */
  around<T>(request: Request, work: () => Promise<T>): Promise<T>;
  /** The choices of the device whose request is being answered, or null for the shared ones. */
  device(): Effective | null;
}

/** The header a page sends with the choices kept on its device only: a models patch as JSON. */
export const DEVICE_MODELS_HEADER = "x-lara-models";
const MAX_DEVICE_HEADER = 4096;
/**
 * The same choices as a query field, for a page inside ro, whose bridge sends no header but content-type and accept
 * (BRIDGE.md, "request"): the JSON as unpadded base64url, so the path stays plain URL characters. The header wins.
 */
export const DEVICE_MODELS_QUERY = "lara-models";

/** The device's choices as the request carries them: the header, else the query field decoded; null when neither reads. */
export function deviceModelsRaw(request: Request): string | null {
  const header = request.headers.get(DEVICE_MODELS_HEADER);
  if (header !== null) return header;
  let field: string | null;
  try {
    field = new URL(request.url).searchParams.get(DEVICE_MODELS_QUERY);
  } catch {
    return null;
  }
  if (field === null || field.length > Math.ceil((MAX_DEVICE_HEADER * 4) / 3) || !/^[A-Za-z0-9_-]+$/.test(field)) return null;
  try {
    const bin = atob(field.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (field.length % 4)) % 4));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

export function createModelsApi(deps: ModelsApiDeps): ModelsApi {
  const perDevice = new AsyncLocalStorage<Effective>();
  let savedNow: ModelChoices | null = null;
  const saved = async (): Promise<ModelChoices> => (savedNow ??= await deps.store.get());
  const view = async (saved: ModelChoices): Promise<ModelsView> => {
    const eff = effectiveModels(deps.start, saved);
    const jobs: ViewJob[] = ["read", "tutor", "explainer", "agent", "meaning", "listen", "fix", "voice"];
    const sums = await Promise.all(jobs.map((j) => deps.spend(j, eff).catch(() => null)));
    const spend: Partial<Record<ViewJob, JobSpend | null>> = {};
    jobs.forEach((j, i) => (spend[j] = sums[i] ?? null));
    return modelsView({ start: deps.start, saved, reach: deps.reach(), spend, voice: await deps.voice().catch(() => null), ...(deps.tutorLive !== undefined ? { tutorLive: deps.tutorLive } : {}), ...(deps.speech !== undefined ? { speech: await deps.speech().catch(() => keptSettings(null)) } : {}) });
  };
  return {
    async get(path) {
      if (path !== API_MODELS) return null;
      savedNow = await deps.store.get();
      return json(200, await view(savedNow));
    },
    async post(path) {
      if (path !== API_MODELS_READ_CHECK) return null;
      if (deps.readCheck === undefined) return problem(404, "not-found", "not found");
      const answer = await deps.readCheck();
      return answer.ready ? json(200, { v: 1, ...answer }) : problem(409, "reader-not-ready", answer.why);
    },
    async put(path, raw) {
      if (path !== API_MODELS) return null;
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return problem(400, "bad-request", "the body is not JSON");
      }
      if (!isRecord(body) || !("patch" in body) || Object.keys(body).length !== 1) return problem(400, "bad-request", "send { patch }");
      let patch: ModelsPatch;
      try {
        patch = readModelsPatch(body.patch, "patch");
      } catch (e) {
        if (e instanceof ContractError) return problem(400, "bad-request", e.message);
        throw e;
      }
      const refused = patch.meaning !== undefined && deps.start.meaning === null ? { error: "bad-request", message: "Search by meaning is not set up on this Mac." } : patchRefusal(patch, deps.reach());
      if (refused !== null) return problem(400, refused.error, refused.message);
      const saved = await deps.store.patch(patch);
      savedNow = saved;
      try {
        await deps.applied(effectiveModels(deps.start, saved));
      } catch (e) {
        deps.log("lara-server: a model choice was saved but could not be used yet: " + (e as Error).message);
      }
      return json(200, await view(saved));
    },
    async around(request, work) {
      const raw = deviceModelsRaw(request);
      if (raw === null || raw.length > MAX_DEVICE_HEADER) return work();
      let patch: ModelsPatch;
      try {
        // Search by meaning keeps one index per model on the Mac, so it is never chosen per device.
        const { meaning: _shared, ...own } = readModelsPatch(JSON.parse(raw), "device") as Record<string, unknown>;
        if (Object.keys(own).length === 0) return work();
        patch = readModelsPatch(own, "device");
      } catch {
        return work();
      }
      if (patchRefusal(patch, deps.reach()) !== null) return work();
      return perDevice.run(effectiveModels(deps.start, applyModelsPatch(await saved(), patch)), work);
    },
    device: () => perDevice.getStore() ?? null,
  };
}
