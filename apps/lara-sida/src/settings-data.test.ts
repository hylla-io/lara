import { expect, test } from "bun:test";
import { dollars, kindName, mathRow, modelWords, NOT_SET_UP, parseOpenness, providerWords, readerName, readerRow, setupLines, spendFacts } from "./settings-data.ts";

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
  expect(parseOpenness(null)).toEqual({ reader: null, math: null, limits: null });
  expect(parseOpenness({ reader: { ready: true }, limits: { maxUsdPerDay: -1, spentUsdToday: 0 } })).toEqual({ reader: null, math: null, limits: null });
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
  expect(spendFacts({ maxUsdPerDay: 0, spentUsdToday: 0 }).percent).toBe(100);
});
