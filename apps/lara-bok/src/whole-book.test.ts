import { describe, expect, test } from "bun:test";
import { checkGraph } from "karta";
import { fakeModel, type Request } from "uttag";
import { algebraAnswers, algebraBook, algebraText } from "./library.test-support.ts";
import { memoryStore } from "./state.ts";
import { estimateWholeBook, formatWholeBookEstimate, wholeBookRefusal } from "./whole-cost.ts";
import { passQuestion, runWholeBook, savantModel, SUBQ_SAVANT, wholeBookPlan } from "./whole-book.ts";

const textOf = (r: Request, i: number): string => {
  const p = r.messages[0]!.parts[i];
  return p?.type === "text" ? p.text : "";
};

describe("whole-book route", () => {
  test("the plan asks the concepts of each chapter, then the dependencies, then the problems", () => {
    const plan = wholeBookPlan(algebraBook);
    expect(plan.passes).toEqual([
      { index: 0, kind: "concepts", chapter: "Chapter 1. Relations" },
      { index: 1, kind: "concepts", chapter: "Chapter 2. Groups" },
      { index: 2, kind: "dependencies" },
      { index: 3, kind: "problems" },
    ]);
    expect(plan.prefix).toContain(algebraText);
    expect(passQuestion(plan, plan.passes[1]!, [])).toContain("- 2.2 Normal subgroups");
  });

  test("every call sends the same system and the whole book first, then its own question; each concept gets its section and page", async () => {
    const model = fakeModel(algebraAnswers);
    const r = await runWholeBook({ book: algebraBook, model, stateDir: "job", store: memoryStore() });
    expect(model.requests).toHaveLength(4);
    expect(new Set(model.requests.map((q) => q.system)).size).toBe(1);
    expect(new Set(model.requests.map((q) => textOf(q, 0))).size).toBe(1);
    expect(textOf(model.requests[0]!, 0)).toContain(algebraText);
    expect(new Set(model.requests.map((q) => textOf(q, 1))).size).toBe(4);
    expect(textOf(model.requests[2]!, 1)).toContain("- Quotient group");
    expect(checkGraph(r.graph)).toEqual([]);
    expect(r.graph.concepts.find((c) => c.title === "Normal")!.spans).toEqual([
      { source: "alg", chapter: "Chapter 2. Groups", section: "2.2 Normal subgroups", pages: { from: 2, to: 2 } },
    ]);
    expect(r.graph.edges.filter((e) => e.kind === "prereq")).toHaveLength(4);
    expect(r.graph.problems.map((p) => p.span?.section)).toEqual(["Exercises 2", "Exercises 2"]);
  });

  test("a second run replays every answer from the call log and pays for nothing", async () => {
    const store = memoryStore();
    const first = await runWholeBook({ book: algebraBook, model: fakeModel(algebraAnswers), stateDir: "job", store });
    const none = fakeModel([]);
    const again = await runWholeBook({ book: algebraBook, model: none, stateDir: "job", store });
    expect(none.requests).toHaveLength(0);
    expect(again.graph).toEqual(first.graph);
    const files = [...store.files.keys()];
    expect(files).toEqual(["job/whole-calls.jsonl"]);
  });

  test("an answer naming a section the chapter does not have is asked again with the fault", async () => {
    const bad = { text: "", json: { concepts: [{ title: "Group", kind: "definition", one_line: "x", short: "", section: "9.9 Nowhere" }] } };
    const model = fakeModel([bad, ...algebraAnswers]);
    const r = await runWholeBook({ book: algebraBook, model, stateDir: "job", store: memoryStore() });
    expect(r.refused).toEqual([]);
    const retry = model.requests[1]!.messages.at(-1)!.parts[0]!;
    expect(retry.type === "text" && retry.text).toContain('section "9.9 Nowhere" is not a section of the chapter "Chapter 1. Relations"');
  });

  test("for a book that may not be shared, a run copied from anywhere in the book is refused", async () => {
    const book = { ...algebraBook, source: { ...algebraBook.source, licence: "owned-private" as const, redistributable: false } };
    const copied = { text: "", json: { concepts: [{ title: "Classes", kind: "definition", one_line: "Two classes are equal or share nothing, so the classes cut X into pieces.", short: "", section: null }] } };
    const empty = (json: unknown) => ({ text: "", json });
    const model = fakeModel([copied, copied, empty({ concepts: [] }), empty({ links: [] }), empty({ problems: [] })]);
    const r = await runWholeBook({ book, model, stateDir: "job", store: memoryStore() });
    expect(r.refused[0]!.faults[0]).toContain("copies more than 8 words in a row");
  });
});

describe("whole-book cost", () => {
  const prices = { usdPerMillionInput: 2, usdPerMillionCachedInput: 0.2, usdPerMillionOutput: 8, note: "as the reader reported, unverified" };

  test("the book is paid fresh once and cached after; the worst case has no cache and every retry", () => {
    const e = estimateWholeBook(algebraBook, { prices, outputTokensPerPass: 1000, titleListTokens: 0 });
    const plan = wholeBookPlan(algebraBook);
    expect(e.prefixTokens).toBe(Math.ceil((plan.system.length + plan.prefix.length) / 4));
    const expected = (e.prefixTokens * 2 + 3 * e.prefixTokens * 0.2 + e.questionTokens * 2 + 4000 * 8) / 1e6;
    expect(e.costUsd).toBeCloseTo(expected, 12);
    expect(e.worstCaseCostUsd!).toBeGreaterThan(e.costUsd! * 2);
    expect(formatWholeBookEstimate(e).at(-1)).toBe("Prices: as the reader reported, unverified");
  });

  test("the cap and the context refuse before any call", () => {
    const e = estimateWholeBook(algebraBook, { prices, contextTokens: SUBQ_SAVANT.contextTokens });
    expect(wholeBookRefusal(e, 100)).toBeNull();
    expect(wholeBookRefusal(e, 0.0001)).toContain("over the cap");
    expect(wholeBookRefusal(estimateWholeBook(algebraBook, { prices, contextTokens: 500 }), 100)).toContain("does not fit");
    expect(wholeBookRefusal(estimateWholeBook(algebraBook, {}), 100)).toContain("no prices");
  });
});

describe("savantModel", () => {
  test("goes to SubQ's OpenAI-compatible endpoint and reads the key at each call, never earlier", async () => {
    let key: string | undefined;
    const sent: { url: string; auth: string; body: string }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      sent.push({ url, auth: (init.headers as Record<string, string>).authorization!, body: String(init.body) });
      return new Response(JSON.stringify({ model: SUBQ_SAVANT.model, choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }) as unknown as typeof fetch;
    const model = savantModel({ readKey: () => key, fetch: fake });
    await expect(model.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] })).rejects.toThrow("set the environment variable SUBQ_API_KEY");
    key = "test-key-1";
    await model.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
    key = "test-key-2";
    await model.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
    expect(sent.map((s) => s.url)).toEqual(["https://api.subq.ai/v1/chat/completions", "https://api.subq.ai/v1/chat/completions"]);
    expect(sent.map((s) => s.auth)).toEqual(["Bearer test-key-1", "Bearer test-key-2"]);
    expect(sent.every((s) => !s.body.includes("test-key"))).toBe(true);
    expect(JSON.parse(sent[0]!.body).model).toBe("subq-savant-1.4");
  });

  test("sends no temperature: SubQ answered 400 \"'temperature' must be 1\" to temperature 0", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }) as unknown as typeof fetch;
    await savantModel({ readKey: () => "k", fetch: fake }).complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }], temperature: 0 });
    expect("temperature" in bodies[0]!).toBe(false);
  });

  test("streams the answer and holds each request to the limit given, in place of Bun's 5-minute idle cut", async () => {
    const seen: { body: Record<string, unknown>; timeout: unknown }[] = [];
    const fake = (async (_url: string, init: RequestInit & { timeout?: number }) => {
      seen.push({ body: JSON.parse(String(init.body)) as Record<string, unknown>, timeout: init.timeout });
      const events = ": keep-alive\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"o\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"k\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":2}}\n\ndata: [DONE]\n\n";
      return new Response(events, { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const r = await savantModel({ readKey: () => "k", fetch: fake, callTimeoutMs: 1_200_000 }).complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
    expect(seen[0]?.body.stream).toBe(true);
    expect(seen[0]?.body.stream_options).toEqual({ include_usage: true });
    expect(seen[0]?.timeout).toBe(1_200_000);
    expect(r.text).toBe("ok");
    expect(r.usage).toEqual({ inputTokens: 7, outputTokens: 2 });
  });
});
