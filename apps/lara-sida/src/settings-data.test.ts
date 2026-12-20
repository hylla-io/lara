import { describe, expect, test } from "bun:test";
import { companies, dollars, kindName, mathRow, meaningFacts, modelWords, NOT_SET_UP, parseOpenness, providerWords, readerName, readerRow, setupLines, spendFacts, connectionWords, costWords, plainPrice } from "./settings-data.ts";

const WORDS_FOR_DEVELOPERS = /OPENROUTER_API_KEY|FUNDERA_SECRET|--read-model|server|environment|\b\d{3}\b/;

test("an OpenRouter reader: model, kind and providers, in a person's words", () => {
  const o = parseOpenness({ reader: { ready: true, kind: "openrouter", model: "google/gemini-2.5-flash", providers: ["google-vertex", 3] }, math: { ready: true }, limits: { maxUsdPerDay: 1, spentUsdToday: 0.0031 } });
  expect(o.reader).toEqual({ ready: true, kind: "openrouter", model: "google/gemini-2.5-flash", providers: ["google-vertex"] });
  expect(readerRow(o.reader!)).toEqual({ mark: "ok", markText: "ready", title: "Reading your handwriting", note: "Gemini 2.5 Flash through OpenRouter, on Google Vertex. Your writing is sent as a picture." });
  expect(o.math).toEqual({ ready: true });
  expect(o.limits).toEqual({ maxUsdPerDay: 1, spentUsdToday: 0.0031 });
});

test("model ids and providers read as names", () => {
  expect(modelWords("qwen/qwen3.8-27b")).toBe("Qwen 3.8 27B");
  expect(modelWords("haiku")).toBe("Haiku");
  expect(modelWords("mistralai/mixtral-8x7b:free")).toBe("Mixtral 8x7B");
  expect(modelWords("")).toBe("");
  expect(providerWords("wafer")).toBe("Wafer");
  expect(readerName({ kind: "openrouter", model: "qwen/qwen3.8-27b", providers: ["wafer"] })).toBe("Qwen 3.8 27B through OpenRouter, on Wafer");
  expect(readerName({ kind: "openrouter", model: "m", providers: ["a", "b", "c"] })).toBe("M through OpenRouter, on A, B and C");
});

test("a reader that is not ready says so plainly; the exact reason waits under For setting up", () => {
  const o = parseOpenness({ reader: { ready: false, kind: "openrouter", why: "OPENROUTER_API_KEY is not set in the server's environment" } });
  const row = readerRow(o.reader!);
  expect(row).toEqual({ mark: "bad", markText: "off", title: "Reading your handwriting", note: NOT_SET_UP + " Writing and search by words still work." });
  expect(row.note).not.toMatch(WORDS_FOR_DEVELOPERS);
  expect(setupLines(o)).toEqual([
    { term: "Reader", detail: "openrouter" },
    { term: "Reader off", detail: "OPENROUTER_API_KEY is not set in the server's environment" },
  ]);
  expect(o.math).toBeNull();
  expect(o.limits).toBeNull();
});

test("Claude Code with no providers", () => {
  const o = parseOpenness({ reader: { ready: true, kind: "claude-code", model: "haiku", providers: [] } });
  expect(readerRow(o.reader!).note).toBe("Haiku through Claude Code. Your writing is sent as a picture.");
  expect(setupLines(o)).toEqual([{ term: "Reader", detail: "claude-code" }, { term: "Model", detail: "haiku" }]);
  expect(kindName("other")).toBe("other");
});

test("nothing is invented from a broken answer", () => {
  expect(parseOpenness(null)).toEqual({ reader: null, math: null, limits: null, embeddings: null });
  expect(parseOpenness({ reader: { ready: true }, limits: { maxUsdPerDay: -1, spentUsdToday: 0 }, embeddings: { ready: true } })).toEqual({ reader: null, math: null, limits: null, embeddings: null });
  expect(setupLines(parseOpenness(null))).toEqual([]);
});

test("the math service, ready or not, never named by its settings", () => {
  expect(mathRow({ ready: true }).mark).toBe("ok");
  const refused = mathRow({ ready: false, why: "the math service refused this server; check FUNDERA_SECRET" });
  expect(refused).toEqual({ mark: "bad", markText: "off", title: "Checking your steps", note: "The math service on your Mac turned Lära away. It needs setting up again." });
  expect(mathRow({ ready: false, why: "FUNDERA_SECRET is not set in the server's environment" }).note).toBe(NOT_SET_UP);
  expect(mathRow({ ready: false, why: "the math service's health check answered 500" }).note).toBe("The math service on your Mac is not answering right now.");
  expect(mathRow({ ready: false, why: "" }).note).toBe(NOT_SET_UP);
  for (const why of ["the math service refused this server; check FUNDERA_SECRET", "FUNDERA_SECRET is not set in the server's environment", "the math service's health check answered 500"])
    expect(mathRow({ ready: false, why }).note).not.toMatch(WORDS_FOR_DEVELOPERS);
  expect(setupLines(parseOpenness({ math: { ready: false, why: "FUNDERA_SECRET is not set" } }))).toEqual([{ term: "Math service off", detail: "FUNDERA_SECRET is not set" }]);
});

test("dollars and the share of the cap", () => {
  expect(dollars(0)).toBe("$0.00");
  expect(dollars(0.0031)).toBe("$0.0031");
  expect(dollars(1.5)).toBe("$1.50");
  expect(spendFacts({ maxUsdPerDay: 2, spentUsdToday: 0.5 })).toEqual({ spent: "$0.50", cap: "$2.00", percent: 25 });
  expect(spendFacts({ maxUsdPerDay: 1, spentUsdToday: 3 }).percent).toBe(100);
  expect(spendFacts({ maxUsdPerDay: 1, spentUsdToday: 0.0005 }).spent).toBe("Under a cent");
  expect(spendFacts({ maxUsdPerDay: 1, spentUsdToday: 0 }).spent).toBe("$0.00");
  expect(spendFacts({ maxUsdPerDay: 0, spentUsdToday: 0 }).percent).toBe(100);
});

const READY_EMBEDDINGS = {
  ready: true,
  on: false,
  model: "google/gemini-embedding-2",
  via: "openrouter",
  providers: ["google-vertex", "google-ai-studio"],
  dimensions: 1536,
  limits: { maxUsdPerDay: 0.5, spentUsdToday: 0.0012, price: "reported" },
  indexed: { notes: 4, concepts: 12, pictures: "sent", updating: false },
};

test("search by meaning on Settings: what is sent and to whom in plain words, the spend, and the switch", () => {
  const o = parseOpenness({ embeddings: READY_EMBEDDINGS });
  const m = meaningFacts(o.embeddings!);
  expect(m).toEqual({
    title: "Search by meaning",
    note: "Finds notes and concepts by what they mean, not only by their words. Your concept texts, your converted text and the sections you keep as pictures go to Google through OpenRouter. Your handwriting itself is never sent for search.",
    spend: "$0.0012 of $0.50 today.",
    switchable: true,
    on: false,
    inRow: "Finds notes and concepts by what they mean, not only by their words. Your handwriting itself is never sent for search.",
  });
  // In its Models row, which says where it goes, the note does not say it again.
  expect(m.inRow).not.toMatch(/Google|OpenRouter/);
  expect(m.note).not.toMatch(/gemini|1536|OPENROUTER_API_KEY/i);
  const unknown = meaningFacts(parseOpenness({ embeddings: { ...READY_EMBEDDINGS, on: true, limits: { ...READY_EMBEDDINGS.limits, price: "not-known" } } }).embeddings!);
  expect([unknown.spend, unknown.on]).toEqual(["Price not known, so nothing more is sent today.", true]);
  const refused = meaningFacts(parseOpenness({ embeddings: { ...READY_EMBEDDINGS, indexed: { notes: 1, concepts: 0, pictures: "left-out" } } }).embeddings!);
  expect(refused.note).toContain("Pictures are not accepted, so the sections you keep as pictures are found by their captions.");
  const off = meaningFacts(parseOpenness({ embeddings: { ready: false, on: true, why: "OPENROUTER_API_KEY is not set in the server's environment" } }).embeddings!);
  expect(off).toEqual({ title: "Search by meaning", note: NOT_SET_UP + " Search by words still works.", spend: null, switchable: false, on: false, inRow: NOT_SET_UP + " Search by words still works." });
  expect(parseOpenness({}).embeddings).toBeNull();
  expect(companies(["google-vertex", "google-ai-studio", "together"])).toEqual(["Google", "Together"]);
});

test("the model, providers and size of search by meaning wait under For setting up", () => {
  const lines = setupLines(parseOpenness({ embeddings: READY_EMBEDDINGS }));
  expect(lines).toEqual([
    { term: "Search model", detail: "google/gemini-embedding-2" },
    { term: "Search providers", detail: "google-vertex, google-ai-studio" },
    { term: "Vector size", detail: "1536" },
    { term: "Indexed", detail: "4 notes, 12 concepts" },
  ]);
  expect(setupLines(parseOpenness({ embeddings: { ready: false, on: false, why: "no embedder is named" } }))).toEqual([{ term: "Search by meaning off", detail: "no embedder is named" }]);
});

describe("one table of names, and costs said plainly", () => {
  test("models, providers and connections by the names their makers use", () => {
    expect(modelWords("deepseek/deepseek-v4.1-flash")).toBe("DeepSeek V4.1 Flash");
    expect(modelWords("deepseek/deepseek-v9-pro")).toBe("DeepSeek V9 Pro");
    expect(modelWords("claude-haiku-5-5")).toBe("Claude Haiku 5.5");
    expect(modelWords("openai/gpt-6.3-astra")).toBe("GPT 6.3 Astra");
    expect(providerWords("google-ai-studio")).toBe("Google AI Studio");
    expect(providerWords("sail-research")).toBe("Sail Research");
    expect(connectionWords("openrouter")).toBe("OpenRouter");
    expect(connectionWords("work")).toBe("work");
  });
  test("a cost: free, under a cent, or cents; never four zero places", () => {
    expect([0, 0.00001, 0.0099, 0.01, 0.041, 1.2].map(costWords)).toEqual(["free", "under a cent", "under a cent", "$0.01", "$0.04", "$1.20"]);
    expect(plainPrice("$0.0045 a minute")).toBe("under a cent a minute");
    expect(plainPrice("$4 per million characters")).toBe("$4 per million characters");
  });
});
