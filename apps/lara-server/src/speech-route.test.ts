import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFile, rm } from "node:fs/promises";

import { join } from "node:path";
import type { Model, Request as ModelRequest } from "uttag";
import { API_SPEECH, API_SPEECH_FIX, API_SPEECH_SETTINGS, API_SPEECH_TRANSCRIBE, createSpeechRoute, type FixChoice, isSpeechPath, keptSettings, loggedSpeech, MAX_TRANSCRIBE_BODY, ownSettings, promptOf, readTerms, settingsProblems, type SpeechRouteDeps, todayTotals } from "./speech-route.ts";

afterAll(removeTempDirs);

const BASE = "http://127.0.0.1";
const AUDIO = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 77, 52, 65, 32]);
const KEY = "test-key-not-real";

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** A fake upstream: answers by the next queued reply, and keeps what was sent. */
function upstream(replies: { status: number; body: unknown; headers?: Record<string, string> }[]) {
  const sent: Sent[] = [];
  const fetch = (async (url: string | URL | globalThis.Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    sent.push({ url: String(url), headers, body: typeof init?.body === "string" ? init.body : "(bytes)" });
    const r = replies.shift() ?? { status: 500, body: { error: "no reply queued" } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json", ...(r.headers ?? {}) } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, sent };
}

let dir = "";
let clock = new Date(2026, 11, 20, 10, 0, 0).getTime();
beforeEach(async () => {
  dir = await tempDir("lara-speech-");
  clock = new Date(2026, 11, 20, 10, 0, 0).getTime();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function route(over: Partial<SpeechRouteDeps> & { replies?: { status: number; body: unknown; headers?: Record<string, string> }[]; keys?: Record<string, string> } = {}) {
  const up = upstream(over.replies ?? []);
  const keys = over.keys ?? { OPENROUTER_API_KEY: KEY };
  const lines: string[] = [];
  const handle = createSpeechRoute({
    dataDir: dir,
    env: (n) => keys[n],
    fetch: up.fetch,
    now: () => clock,
    log: (l) => lines.push(l),
    cap: over.cap ?? {},
    harness: over.harness ?? false,
    ...(over.fixModel !== undefined ? { fixModel: over.fixModel } : {}),
    ...(over.synced !== undefined ? { synced: over.synced } : {}),
  });
  return { handle, sent: up.sent, lines };
}

const form = (fields: { seconds?: string; terms?: string; bytes?: Uint8Array<ArrayBuffer>; type?: string } = {}): globalThis.Request => {
  const f = new FormData();
  f.set("file", new File([fields.bytes ?? AUDIO], "speech.m4a", { type: fields.type ?? "audio/mp4" }));
  f.set("seconds", fields.seconds ?? "4");
  if (fields.terms !== undefined) f.set("terms", fields.terms);
  return new globalThis.Request(BASE + API_SPEECH_TRANSCRIBE, { method: "POST", body: f });
};
const jsonReq = (path: string, method: string, body: unknown): globalThis.Request =>
  new globalThis.Request(BASE + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ok = (text: string, cost = 0.00003) => ({ status: 200, body: { text, usage: { seconds: 4, cost, input_tokens: 0, output_tokens: 9, total_tokens: 9 } } });

describe("speech settings are shared, and a device may keep its own", () => {
  const set = (time: number, speech: unknown) => ({ entry: { kind: "settings.set", time, payload: { patch: { speech } } } });
  const apple = { v: 1, listener: "apple-dictation", fixer: "none", sendContext: false, maxSeconds: 60, mode: "tap-to-toggle" };

  test("the log's newest speech part that passes wins; one outside the rule is passed over; null forgets", () => {
    const owner = keptSettings(null);
    expect(loggedSpeech([])).toBeNull();
    expect(loggedSpeech([set(1, owner), set(2, apple)])).toMatchObject({ listener: "apple-dictation" });
    expect(loggedSpeech([set(1, apple), set(2, { ...apple, listener: "custom", custom: { base: "https://elsewhere.example/v1" } })])).toMatchObject({ listener: "apple-dictation" });
    expect(loggedSpeech([set(1, apple), set(2, null)])).toBeNull();
    expect(loggedSpeech([{ entry: { kind: "settings.set", time: 3, payload: { patch: { ink: { level: "full" } } } } }])).toBeNull();
  });

  test("a call's own settings are used only when they pass", () => {
    expect(ownSettings(undefined)).toBeNull();
    expect(ownSettings(JSON.stringify(apple))).toMatchObject({ listener: "apple-dictation" });
    expect(ownSettings(apple)).toMatchObject({ listener: "apple-dictation" });
    expect(ownSettings("{not json")).toBeNull();
    expect(ownSettings({ ...apple, fixer: "chat", fixerModel: "elsewhere/model" })).toBeNull();
  });

  test("a kept change goes to the log too, and GET reads the log's newest over the file", async () => {
    const logged: { entry: { kind: string; time: number; payload: unknown } }[] = [];
    const synced = { entries: async () => logged, append: async (s: unknown) => void logged.push(set(logged.length + 1, s)) };
    const { handle } = route({ synced });
    const put = await handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: apple }));
    expect(put.status).toBe(200);
    expect(logged).toHaveLength(1);
    // Another device's change arrives by the log: it is what the Mac now uses.
    logged.push(set(9, { ...apple, maxSeconds: 30 }));
    const got = await (await handle(new globalThis.Request(BASE + API_SPEECH))).json();
    expect(got.settings).toMatchObject({ listener: "apple-dictation", maxSeconds: 30 });
  });

  test("a recording with this device's own settings uses them for that call", async () => {
    const { handle, sent } = route({ replies: [ok("hej")] });
    const f = new FormData();
    f.set("file", new File([AUDIO], "speech.m4a", { type: "audio/mp4" }));
    f.set("seconds", "4");
    f.set("settings", JSON.stringify(apple));
    const body = await (await handle(new globalThis.Request(BASE + API_SPEECH_TRANSCRIBE, { method: "POST", body: f }))).json();
    // Apple dictation takes no recording: the shared listener (OpenRouter) was not used.
    expect(body).toMatchObject({ ok: false, error: { kind: "refused" } });
    expect(sent).toHaveLength(0);
  });
});

describe("the speech route", () => {
  test("its paths", () => {
    expect([API_SPEECH, API_SPEECH_FIX, API_SPEECH_TRANSCRIBE, API_SPEECH_SETTINGS].every(isSpeechPath)).toBe(true);
    expect(isSpeechPath("/api/speeches")).toBe(false);
  });

  test("GET says what is there: key names only, never a value; the owner's choice; Claude Code; no spend yet", async () => {
    const { handle } = route({ harness: true, keys: { OPENROUTER_API_KEY: KEY, OPENAI_API_KEY: "other-not-real" } });
    const res = await handle(new globalThis.Request(BASE + API_SPEECH));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("other-not-real");
    const body = JSON.parse(text);
    expect(body.macKeys).toEqual(["openrouter", "openai"]);
    expect(body.harness).toBe(true);
    expect(body.settings).toMatchObject({ listener: "whisper-large-v3@openrouter", fixer: "chat", fixerModel: "deepseek/deepseek-v4.1-flash" });
    expect(body.listeners[0].id).toBe("apple-dictation");
    expect(body.chatModels).toContain("deepseek/deepseek-v4.1-flash");
    expect(body.today).toEqual({ turns: 0, seconds: 0, usd: 0, unknownCostTurns: 0 });
    expect(body.cap).toEqual({});
    const none = await (await route({ keys: {} }).handle(new globalThis.Request(BASE + API_SPEECH))).json();
    expect([none.macKeys, none.chatModels]).toEqual([[], []]);
  });

  test("a recording goes to OpenRouter on Together only, with the page's terms as the prompt, and the turn is kept without its text", async () => {
    const { handle, sent } = route({ replies: [ok("koshy schwarz says")] });
    const res = await handle(form({ terms: JSON.stringify(["Cauchy", "Schwarz"]) }));
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, text: "koshy schwarz says", seconds: 4, cost: { usd: 0.00003, kind: "reported" } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
    expect(sent[0]!.headers.authorization).toBe("Bearer " + KEY);
    const asked = JSON.parse(sent[0]!.body);
    expect(asked.model).toBe("openai/whisper-large-v3");
    expect(asked.provider).toEqual({ only: ["together"], allow_fallbacks: false });
    expect(asked.prompt).toBe("Cauchy, Schwarz.");
    expect(asked.input_audio.format).toBe("m4a");
    const ledger = await readFile(join(dir, "ledger-speech.jsonl"), "utf8");
    expect(ledger).not.toContain("koshy");
    const entry = JSON.parse(ledger.trim());
    expect(entry).toMatchObject({ tag: "speech", listener: "whisper-large-v3@openrouter", route: "mac", sentContext: true, terms: 2, seconds: 4, costUsd: 0.00003, outcome: "ok" });
    const calls = JSON.parse((await readFile(join(dir, "ledger-speech-calls.jsonl"), "utf8")).trim());
    expect(calls).toMatchObject({ tag: "speech-listen", model: "openai/whisper-large-v3", provider: "together", costUsd: 0.00003, outcome: "ok" });
    const today = await (await handle(new globalThis.Request(BASE + API_SPEECH))).json();
    expect(today.today).toEqual({ turns: 1, seconds: 4, usd: 0.00003, unknownCostTurns: 0 });
  });

  test("the same in the JSON shape (inside Zephium, whose request carries text)", async () => {
    const { handle, sent } = route({ replies: [ok("hello")] });
    let s = "";
    for (const b of AUDIO) s += String.fromCharCode(b);
    const res = await handle(jsonReq(API_SPEECH_TRANSCRIBE, "POST", { audio: btoa(s), mediaType: "audio/mp4", seconds: 4 }));
    expect(await res.json()).toMatchObject({ ok: true, text: "hello" });
    expect(JSON.parse(sent[0]!.body).input_audio.data).toBe(btoa(s));
  });

  test("context off: the page's terms are never sent", async () => {
    const r0 = route();
    await r0.handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: { v: 1, listener: "whisper-large-v3@openrouter", fixer: "none", sendContext: false, maxSeconds: 60, mode: "push-to-talk" } }));
    const { handle, sent } = route({ replies: [ok("hello")] });
    await handle(form({ terms: JSON.stringify(["Cauchy"]) }));
    expect(JSON.parse(sent[0]!.body).prompt).toBeUndefined();
    expect(sent[0]!.body).not.toContain("Cauchy");
  });

  test("a busy provider: the wait it asks for, in plain words", async () => {
    const { handle } = route({ replies: [{ status: 429, body: { error: { message: "rate limited" } }, headers: { "retry-after": "7" } }] });
    const body = await (await handle(form())).json();
    expect(body).toEqual({ ok: false, error: { kind: "busy", status: 429, words: "The provider is busy. Try again in 7 seconds.", retryAfterMs: 7000 } });
    const entry = JSON.parse((await readFile(join(dir, "ledger-speech.jsonl"), "utf8")).trim());
    expect(entry.outcome).toBe("busy");
  });

  test("a refused key, and no key at all", async () => {
    const refused = await (await route({ replies: [{ status: 401, body: { error: { message: "bad key" } } }] }).handle(form())).json();
    expect(refused.error).toMatchObject({ kind: "key-refused", words: "The provider refused the key. Check it in Settings." });
    const r = route({ keys: {} });
    const none = await (await r.handle(form())).json();
    expect(none).toEqual({ ok: false, error: { kind: "no-key", words: "The Mac has no key for openrouter.ai. Add it on the Mac, or use Apple dictation." } });
    expect(r.sent).toHaveLength(0);
  });

  test("too long: over 26 MB is refused before anything is sent; the provider's own 413 is said plainly", async () => {
    const r = route();
    const big = await r.handle(new globalThis.Request(BASE + API_SPEECH_TRANSCRIBE, { method: "POST", headers: { "content-type": "application/json", "content-length": String(MAX_TRANSCRIBE_BODY + 1) }, body: "{}" }));
    expect(big.status).toBe(413);
    expect(r.sent).toHaveLength(0);
    const over = await (await route({ replies: [{ status: 413, body: {} }] }).handle(form())).json();
    expect(over.error).toMatchObject({ kind: "too-long", words: "The recording is too long for the provider. Keep it shorter." });
  });

  test("the day's cap in seconds and in dollars: refused before sending, with plain words", async () => {
    const r = route({ cap: { seconds: 6 }, replies: [ok("one")] });
    expect((await (await r.handle(form({ seconds: "4" }))).json()).ok).toBe(true);
    const second = await (await r.handle(form({ seconds: "4" }))).json();
    expect(second).toEqual({ ok: false, error: { kind: "busy", words: "Today's speech limit of 0 minutes is used up. It resets at midnight." } });
    expect(r.sent).toHaveLength(1);
    // The next day starts again.
    clock += 24 * 3600 * 1000;
    const r2 = route({ cap: { usd: 0.00004 }, replies: [ok("two")] });
    expect((await (await r2.handle(form({ seconds: "4" }))).json()).ok).toBe(true);
    const over = await (await r2.handle(form({ seconds: "4" }))).json();
    expect(over.error.words).toBe("Today's speech spending limit of $0.00 is reached. It resets at midnight.");
  });

  test("bad requests: no file, a wrong length, wrong terms, another content type, another method", async () => {
    const { handle } = route();
    const f = new FormData();
    f.set("seconds", "3");
    expect((await handle(new globalThis.Request(BASE + API_SPEECH_TRANSCRIBE, { method: "POST", body: f }))).status).toBe(400);
    expect((await handle(form({ seconds: "-1" }))).status).toBe(400);
    expect((await handle(form({ terms: "[1,2]" }))).status).toBe(400);
    expect((await handle(new globalThis.Request(BASE + API_SPEECH_TRANSCRIBE, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }))).status).toBe(415);
    expect((await handle(new globalThis.Request(BASE + API_SPEECH_TRANSCRIBE))).status).toBe(405);
  });

  test("settings: kept when they read; a provider outside the rule is refused by Lära itself", async () => {
    const { handle } = route();
    const good = { v: 1, listener: "gpt-transcribe@openai", fixer: "harness", sendContext: true, maxSeconds: 90, mode: "tap-to-toggle" };
    expect((await handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: good }))).status).toBe(200);
    expect((await (await handle(new globalThis.Request(BASE + API_SPEECH))).json()).settings).toEqual(good);
    const elsewhere = { ...good, listener: "custom", custom: { base: "https://api.example.com/v1", model: "m", shape: "multipart", takesPrompt: true, keyTermsField: null } };
    const refused = await handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: elsewhere }));
    expect(refused.status).toBe(400);
    expect((await refused.json()).message).toContain("Lära sends speech only to OpenRouter");
    const otherModel = await handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: { ...good, fixer: "chat", fixerModel: "vendor/anything" } }));
    expect(otherModel.status).toBe(400);
    // The kept settings did not change.
    expect((await (await handle(new globalThis.Request(BASE + API_SPEECH))).json()).settings).toEqual(good);
  });

  test("settings: changes sent at once (arrow keys through a list) are all kept, the last one last", async () => {
    const { handle } = route();
    const base = { v: 1, fixer: "none", sendContext: true, maxSeconds: 90, mode: "tap-to-toggle" };
    const ids = ["apple-dictation", "whisper-large-v3@openrouter", "parakeet@openrouter", "gpt-transcribe@openai"];
    const answers = await Promise.all(ids.map((listener) => handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: { ...base, listener } }))));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect((await (await handle(new globalThis.Request(BASE + API_SPEECH))).json()).settings.listener).toBe("gpt-transcribe@openai");
  });

  test("fixing: the chosen chat model on wafer, sail-research, together; the page's terms; the drift guard; the cost kept", async () => {
    const asked: { choice: FixChoice; request: ModelRequest }[] = [];
    const model = (choice: FixChoice): Model => ({
      id: "fake",
      async complete(request) {
        asked.push({ choice, request });
        const user = request.messages[0]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
        const text = user.includes("Cauchy") ? "Cauchy–Schwarz says" : "koshy schwarz says";
        const json = { text, changes: text.startsWith("Cauchy") ? [{ from: "koshy schwarz", to: "Cauchy–Schwarz", why: "the page's name" }] : [] };
        return { text: JSON.stringify(json), json, usage: { inputTokens: 300, outputTokens: 20, costUsd: 0.00001 }, model: "deepseek/deepseek-v4.1-flash" };
      },
    });
    const { handle } = route({ fixModel: model });
    const res = await (await handle(jsonReq(API_SPEECH_FIX, "POST", { raw: "koshy schwarz says", terms: ["Cauchy", "Schwarz"] }))).json();
    expect(res).toMatchObject({ text: "Cauchy–Schwarz says", result: "fixed", cost: { usd: 0.00001, kind: "reported" } });
    expect(asked[0]!.choice).toEqual({ kind: "chat", model: "deepseek/deepseek-v4.1-flash", providers: ["wafer", "sail-research", "together"] });
    expect(asked[0]!.request.tag).toBe("speech-fix");
    const kept = (await readFile(join(dir, "ledger-speech.jsonl"), "utf8")).trim();
    expect(kept).not.toContain("koshy");
    expect(JSON.parse(kept)).toMatchObject({ seconds: 0, fixResult: "fixed", costUsd: 0.00001 });
    // A fix that adds a sentence is refused and the words are kept as heard.
    const drift: Model = { async complete() { const json = { text: "koshy schwarz says. And here is a whole new sentence.", changes: [] }; return { text: JSON.stringify(json), json, usage: { inputTokens: 1, outputTokens: 1 }, model: "m" }; } };
    const refused = await (await route({ fixModel: () => drift }).handle(jsonReq(API_SPEECH_FIX, "POST", { raw: "koshy schwarz says" }))).json();
    expect(refused).toMatchObject({ text: "koshy schwarz says", result: "kept" });
    expect(today(await readFile(join(dir, "ledger-speech.jsonl"), "utf8")).turns).toBe(0);
  });

  test("fixing with Claude Code only when it is on this Mac; no fixing chosen keeps the words", async () => {
    const r0 = route();
    await r0.handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: { v: 1, listener: "apple-dictation", fixer: "harness", sendContext: false, maxSeconds: 60, mode: "tap-to-toggle" } }));
    const away = await (await route({ harness: false }).handle(jsonReq(API_SPEECH_FIX, "POST", { raw: "hello" }))).json();
    expect(away).toMatchObject({ text: "hello", result: "failed", reason: "Claude Code is not on this Mac." });
    const picked: FixChoice[] = [];
    const here = route({ harness: true, fixModel: (c) => ({ async complete() { picked.push(c); const json = { text: "Hello.", changes: [] }; return { text: JSON.stringify(json), json, usage: { inputTokens: 1, outputTokens: 1 }, model: "claude-haiku" }; } }) });
    const fixed = await (await here.handle(jsonReq(API_SPEECH_FIX, "POST", { raw: "hello", terms: ["Secret"] }))).json();
    expect(fixed).toMatchObject({ text: "Hello.", result: "fixed", cost: { usd: 0, kind: "subscription" } });
    expect(picked).toEqual([{ kind: "harness" }]);
    await r0.handle(jsonReq(API_SPEECH_SETTINGS, "PUT", { settings: { v: 1, listener: "apple-dictation", fixer: "none", sendContext: false, maxSeconds: 60, mode: "tap-to-toggle" } }));
    expect(await (await route().handle(jsonReq(API_SPEECH_FIX, "POST", { raw: "hello" }))).json()).toMatchObject({ text: "hello", result: "failed" });
    // Apple dictation takes no recording.
    expect((await (await route().handle(form())).json()).ok).toBe(false);
  });
});

const today = (text: string) => todayTotals(text.trim().split("\n").map((l) => JSON.parse(l)), clock);

describe("speech route parts", () => {
  test("terms: short strings only; the prompt is cut between terms", () => {
    expect(readTerms(undefined)).toEqual([]);
    expect(readTerms([" Cauchy "])).toEqual(["Cauchy"]);
    expect(readTerms(["a\nb"])).toBeNull();
    expect(readTerms(new Array(51).fill("x"))).toBeNull();
    expect(promptOf(["Cauchy", "Schwarz"])).toBe("Cauchy, Schwarz.");
    expect(promptOf(new Array(100).fill("abcdefghij")).length).toBeLessThanOrEqual(480);
    expect(promptOf([])).toBe("");
  });

  test("kept settings: the owner's choice when none or damaged", () => {
    expect(keptSettings(null).listener).toBe("whisper-large-v3@openrouter");
    expect(keptSettings("not json").fixerModel).toBe("deepseek/deepseek-v4.1-flash");
    expect(settingsProblems({ v: 1, listener: "apple-dictation", fixer: "none", sendContext: false, maxSeconds: 60, mode: "tap-to-toggle" }).reasons).toEqual([]);
    expect(settingsProblems({ v: 2 }).settings).toBeNull();
  });
});
