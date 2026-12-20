import { describe, expect, test } from "bun:test";
import { ALLOWED_PROVIDERS, checkedProviders, isAllowedProvider, isOpenRouterUrl, providerRefusal, providerSlug } from "./allowed-providers.ts";
import { openAiEmbedder } from "./embed.ts";
import { isModelError } from "./errors.ts";
import { openAiChat, openAiCompatible } from "./openai.ts";

/** A fetch that records each body and answers one small chat or embedding reply. */
function recorder(kind: "chat" | "embed") {
  const sent: Record<string, unknown>[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const body = kind === "chat" ? { model: "m", choices: [{ message: { role: "assistant", content: "hi" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } } : { model: "m", data: [{ index: 0, embedding: [1, 0] }], usage: { prompt_tokens: 1 } };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { sent, fetch };
}

const hello = { messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] }] };
const OPENROUTER = "https://openrouter.ai/api/v1";

describe("the allowed providers", () => {
  test("the list is fixed: chat to Wafer, Sail Research and Together; embeddings to Google", () => {
    expect(ALLOWED_PROVIDERS.chat).toEqual(["wafer", "sail-research", "together"]);
    expect(ALLOWED_PROVIDERS.embed).toEqual(["google-vertex", "google-ai-studio"]);
    expect(Object.isFrozen(ALLOWED_PROVIDERS) && Object.isFrozen(ALLOWED_PROVIDERS.chat)).toBe(true);
  });

  test.each([
    ["https://openrouter.ai/api/v1", true],
    ["https://OPENROUTER.AI/api/v1/", true],
    ["https://eu.openrouter.ai/api/v1", true],
    ["https://api.openai.com/v1", false],
    ["https://openrouter.ai.example.com/v1", false],
    ["not a url", false],
  ])("isOpenRouterUrl(%p) is %p", (url, want) => expect(isOpenRouterUrl(url)).toBe(want));

  test.each([
    [undefined, "chat", null],
    [[], "chat", null],
    [["wafer", "together"], "chat", null],
    [["google-vertex"], "embed", null],
    [["deepinfra"], "chat", "Model calls go only to wafer, sail-research and together. deepinfra is not allowed."],
    [["wafer", "x", "y", "x"], "chat", "Model calls go only to wafer, sail-research and together. x and y are not allowed."],
    [["google-vertex"], "chat", "Model calls go only to wafer, sail-research and together. google-vertex is not allowed."],
    [["together"], "embed", "Search by meaning goes only to google-vertex and google-ai-studio. together is not allowed."],
  ] as const)("providerRefusal(%p, %p)", (slugs, purpose, want) => {
    expect(providerRefusal(slugs as readonly string[] | undefined, purpose)).toBe(want);
  });

  test("checkedProviders keeps given lists, fills in the allowed list when none is given, and throws for another provider", () => {
    expect(checkedProviders({}, "chat")).toEqual({ allowedProviders: ALLOWED_PROVIDERS.chat });
    expect(checkedProviders({ providerOrder: ["together", "wafer"] }, "chat")).toEqual({ providerOrder: ["together", "wafer"] });
    expect(checkedProviders({ allowedProviders: [], providerOrder: [] }, "embed")).toEqual({ allowedProviders: ALLOWED_PROVIDERS.embed });
    let thrown: unknown;
    try {
      checkedProviders({ allowedProviders: ["wafer"], providerOrder: ["novita"] }, "chat");
    } catch (e) {
      thrown = e;
    }
    expect(isModelError(thrown, "provider-not-allowed")).toBe(true);
    expect((thrown as Error).message).toContain("novita is not allowed");
  });
});

describe("provider names compare by slug, whatever their case", () => {
  test.each([
    ["Wafer", "wafer"],
    ["Sail Research", "sail-research"],
    ["  SAIL_RESEARCH ", "sail-research"],
    ["Together", "together"],
    ["together/fp8", "together/fp8"],
    ["Google AI Studio", "google-ai-studio"],
    ["Google Vertex", "google-vertex"],
    ["", ""],
  ])("providerSlug(%p) is %p", (name, want) => expect(providerSlug(name)).toBe(want));

  test.each([
    ["Wafer", "chat", true],
    ["Sail Research", "chat", true],
    ["sail-research", "chat", true],
    ["TOGETHER", "chat", true],
    ["Together/fp8", "chat", true],
    ["DeepInfra", "chat", false],
    ["Sail", "chat", false],
    ["Togetherish", "chat", false],
    ["", "chat", false],
    ["Google Vertex", "embed", true],
    ["Google AI Studio", "embed", true],
    ["Wafer", "embed", false],
  ] as const)("isAllowedProvider(%p, %p) is %p", (name, purpose, want) => expect(isAllowedProvider(name, purpose)).toBe(want));

  test("a list given in a reply's case is not refused, and is sent as slugs", () => {
    expect(providerRefusal(["Wafer", "Sail Research", "Together"], "chat")).toBeNull();
    expect(checkedProviders({ providerOrder: ["Wafer", "Sail Research"] }, "chat")).toEqual({ providerOrder: ["wafer", "sail-research"] });
  });
});

describe("the clients refuse at the call site", () => {
  test("an OpenRouter chat naming another provider is refused and nothing is sent", async () => {
    const r = recorder("chat");
    const model = openAiCompatible({ baseUrl: OPENROUTER, model: "m", apiKey: () => "k", providerOrder: ["wafer", "deepinfra"], fetch: r.fetch });
    const e = await model.complete(hello).catch((x: unknown) => x);
    expect(isModelError(e, "provider-not-allowed")).toBe(true);
    expect((e as Error).message).toBe("Model calls go only to wafer, sail-research and together. deepinfra is not allowed.");
    expect(r.sent).toHaveLength(0);
  });

  test("an OpenRouter chat with no list is kept to the allowed providers, asked in the owner's order", async () => {
    const r = recorder("chat");
    await openAiCompatible({ baseUrl: OPENROUTER, model: "m", apiKey: () => "k", fetch: r.fetch }).complete(hello);
    expect(r.sent[0]?.provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
  });

  test("an allowed order is sent as given, and as the only providers it may use", async () => {
    const r = recorder("chat");
    await openAiCompatible({ baseUrl: OPENROUTER, model: "m", apiKey: () => "k", providerOrder: ["together", "wafer"], fetch: r.fetch }).complete(hello);
    expect(r.sent[0]?.provider).toEqual({ order: ["together", "wafer"], only: ["together", "wafer"], allow_fallbacks: false });
  });

  test("another endpoint (OpenAI directly) is not given an OpenRouter provider list", async () => {
    const r = recorder("chat");
    await openAiCompatible({ baseUrl: "https://api.openai.com/v1", model: "m", apiKey: () => "k", fetch: r.fetch }).complete(hello);
    expect(r.sent[0]?.provider).toBeUndefined();
  });

  test("openAiChat over a transport checks when told the endpoint is OpenRouter", async () => {
    const bodies: string[] = [];
    const transport = async (call: { body: string }) => {
      bodies.push(call.body);
      return { status: 200, body: JSON.stringify({ model: "m", choices: [{ message: { content: "ok" } }] }) };
    };
    const refused = openAiChat({ transport, model: "m", providerOrder: ["fireworks"], openRouter: true });
    expect(isModelError(await refused.complete(hello).catch((x: unknown) => x), "provider-not-allowed")).toBe(true);
    expect(bodies).toHaveLength(0);
    await openAiChat({ transport, model: "m", openRouter: true }).complete(hello);
    expect((JSON.parse(bodies[0]!) as { provider: unknown }).provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
  });

  test("an OpenRouter embedder naming another provider is refused and nothing is sent; none named keeps to Google", async () => {
    const r = recorder("embed");
    const refused = openAiEmbedder({ baseUrl: OPENROUTER, model: "e", apiKey: () => "k", allowedProviders: ["together"], fetch: r.fetch });
    const e = await refused.embed({ texts: ["x"] }).catch((x: unknown) => x);
    expect(isModelError(e, "provider-not-allowed")).toBe(true);
    expect(r.sent).toHaveLength(0);
    await openAiEmbedder({ baseUrl: OPENROUTER, model: "e", apiKey: () => "k", fetch: r.fetch }).embed({ texts: ["x"] });
    expect(r.sent[0]?.provider).toEqual({ only: ["google-vertex", "google-ai-studio"], allow_fallbacks: false });
  });
});
