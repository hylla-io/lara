import { describe, expect, test } from "bun:test";
import { LISTENERS, type PageTerms, pageTerms } from "tal";
import { FIXER_MODELS } from "lara-delat";
import { deviceCalls, MAC_AWAY, macCalls, readFixed, readTranscribed, type SpeechConnections } from "./speech-calls.ts";
import { KV_USAGE } from "./device-settings.ts";

const WHISPER = LISTENERS.find((l) => l.id === "whisper-large-v3@openrouter")!;
const GPT = LISTENERS.find((l) => l.id === "gpt-transcribe@openai")!;
const CLIP = { bytes: new Uint8Array([1, 2, 3, 4, 5]), mediaType: "audio/mp4", seconds: 3 };
const TERMS: PageTerms = pageTerms("The Cauchy–Schwarz inequality, proved by Augustin-Louis Cauchy.");
const signal = new AbortController().signal;

interface HostCall {
  connection: string;
  method: string;
  path: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array;
  stream?: boolean;
}

/** appletHost.connections as BRIDGE.md has it: request with a text or byte body; the key added by the host, never seen here. */
function fakeHost(answers: ((c: HostCall) => { status: number; body?: string; headers?: Record<string, string> } | Error)[]) {
  const calls: HostCall[] = [];
  const host = {
    async request(c: HostCall) {
      calls.push(c);
      const a = (answers.shift() ?? (() => new Error("no answer queued")))(c);
      if (a instanceof Error) throw a;
      return a;
    },
    async cancel() {
      return undefined;
    },
  } as unknown as SpeechConnections;
  return { host, calls };
}

function kv() {
  const m = new Map<string, unknown>();
  return { m, kv: { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: never) => void m.set(k, v) } };
}

const events = { addEventListener() {}, removeEventListener() {} };

describe("with the Mac off, through this device's connection", () => {
  test("Whisper: the JSON base64 shape on Together only; the key never on the page", async () => {
    const { host, calls } = fakeHost([() => ({ status: 200, body: JSON.stringify({ text: "koshy schwarz", usage: { seconds: 3, cost: 0.0000225 } }) })]);
    const k = kv();
    const d = deviceCalls({ host, events, connection: "openrouter", listener: WHISPER, fixer: FIXER_MODELS[0]!, fixPrice: { per: "unknown" }, terms: () => TERMS, kv: k.kv, capTokens: () => 1000 });
    const r = await d.transcribe(CLIP, signal);
    expect(r).toEqual({ ok: true, text: "koshy schwarz", seconds: 3, cost: { usd: 0.0000225, kind: "reported" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!).toMatchObject({ connection: "openrouter", method: "POST", path: "audio/transcriptions" });
    expect(Object.keys(calls[0]!.headers ?? {}).sort()).toEqual(["accept", "content-type"]);
    const body = JSON.parse(calls[0]!.body as string);
    expect(body.provider).toEqual({ only: ["together"], allow_fallbacks: false });
    expect(body.prompt).toBe(TERMS.prompt);
    expect(body.input_audio).toEqual({ data: "AQIDBAU=", format: "m4a" });
  });

  test("OpenAI's listener: multipart bytes through the connection, as tal's connectionUpload sends them", async () => {
    const { host, calls } = fakeHost([() => ({ status: 200, body: JSON.stringify({ text: "hello" }) })]);
    const d = deviceCalls({ host, events, connection: "openai", listener: GPT, fixer: null, fixPrice: { per: "free" }, terms: () => TERMS, kv: kv().kv, capTokens: () => 1000 });
    const r = await d.transcribe(CLIP, signal);
    expect(r.ok).toBe(true);
    expect(calls[0]!.body).toBeInstanceOf(Uint8Array);
    expect(calls[0]!.headers?.["content-type"]).toStartWith("multipart/form-data; boundary=");
    expect(new TextDecoder().decode(calls[0]!.body as Uint8Array)).toContain('name="keywords[]"');
  });

  test("the host's refusals: a daily cap, a busy provider with its wait", async () => {
    const capped = fakeHost([() => new Error("connections.request: this connection has made its requests for today; the cap resets at midnight, this device's time")]);
    const d1 = deviceCalls({ host: capped.host, events, connection: "openrouter", listener: WHISPER, fixer: null, fixPrice: { per: "free" }, terms: () => TERMS, kv: kv().kv, capTokens: () => 1000 });
    expect(await d1.transcribe(CLIP, signal)).toEqual({ ok: false, error: { kind: "busy", words: "Today's cap for this connection is used up. It resets at midnight." } });
    const busy = fakeHost([() => ({ status: 429, body: "{}", headers: { "Retry-After": "4" } })]);
    const d2 = deviceCalls({ host: busy.host, events, connection: "openrouter", listener: WHISPER, fixer: null, fixPrice: { per: "free" }, terms: () => TERMS, kv: kv().kv, capTokens: () => 1000 });
    const r = await d2.transcribe(CLIP, signal);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ kind: "busy", retryAfterMs: 4000 });
  });

  test("a recording over the host's 13 MiB is refused before it is sent", async () => {
    const { host, calls } = fakeHost([]);
    const d = deviceCalls({ host, events, connection: "openrouter", listener: WHISPER, fixer: null, fixPrice: { per: "free" }, terms: () => TERMS, kv: kv().kv, capTokens: () => 1000 });
    const r = await d.transcribe({ ...CLIP, bytes: new Uint8Array(11 * 1024 * 1024) }, signal);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("too-long");
    expect(calls).toHaveLength(0);
  });

  test("fixing: the chat model on wafer, then sail-research, then together, named to OpenRouter; tokens counted against Lära's own limit", async () => {
    const answer = { text: "Cauchy–Schwarz", changes: [{ from: "koshy schwarz", to: "Cauchy–Schwarz", why: "the page's name" }] };
    const { host, calls } = fakeHost([
      () => ({ status: 200, body: JSON.stringify({ model: "deepseek/deepseek-v4.1-flash", choices: [{ message: { role: "assistant", content: JSON.stringify(answer) } }], usage: { prompt_tokens: 400, completion_tokens: 30, total_tokens: 430, cost: 0.00002 } }) }),
    ]);
    const k = kv();
    const d = deviceCalls({ host, events, connection: "openrouter", listener: WHISPER, fixer: FIXER_MODELS[0]!, fixPrice: { per: "unknown" }, terms: () => TERMS, kv: k.kv, capTokens: () => 100000, now: () => new Date(2026, 11, 20).getTime() });
    const o = await d.fix("koshy schwarz", signal);
    expect(o).toMatchObject({ text: "Cauchy–Schwarz", result: "fixed", cost: { usd: 0.00002, kind: "reported" } });
    const body = JSON.parse(calls[0]!.body as string);
    expect(body.model).toBe("deepseek/deepseek-v4.1-flash");
    expect(body.provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
    // Fixing asks with thinking off.
    expect(body.reasoning).toEqual({ enabled: false });
    expect(calls[0]!.headers?.["x-title"]).toBe("Lara");
    expect(JSON.stringify(body.messages)).toContain("Cauchy–Schwarz");
    expect(k.m.get(KV_USAGE)).toEqual({ day: "2026-12-20", tokens: 430 });
  });

  test("fixing over Lära's own token limit: no call, the words as heard", async () => {
    const { host, calls } = fakeHost([]);
    const k = kv();
    k.m.set(KV_USAGE, { day: "2026-12-20", tokens: 500 });
    const d = deviceCalls({ host, events, connection: "openrouter", listener: WHISPER, fixer: FIXER_MODELS[0]!, fixPrice: { per: "unknown" }, terms: () => TERMS, kv: k.kv, capTokens: () => 500, now: () => new Date(2026, 11, 20).getTime() });
    const o = await d.fix("koshy schwarz", signal);
    expect(o).toMatchObject({ text: "koshy schwarz", result: "failed" });
    expect(calls).toHaveLength(0);
  });
});

describe("through the Mac", () => {
  test("in a browser: a form with the recording, its length and the page's terms", async () => {
    const posts: { path: string; body: unknown }[] = [];
    const m = macCalls({
      post: async (path, body) => {
        posts.push({ path, body });
        return { status: 200, body: { ok: true, text: "hi", seconds: 3, cost: { usd: 0, kind: "free" } } };
      },
      inApplet: false,
      terms: () => TERMS,
    });
    expect((await m.transcribe(CLIP, signal)).ok).toBe(true);
    const form = (posts[0]!.body as { form: FormData }).form;
    expect(posts[0]!.path).toBe("/api/speech/transcribe");
    expect(form.get("seconds")).toBe("3");
    expect(JSON.parse(form.get("terms") as string)).toEqual(TERMS.keyterms);
    expect(((form.get("file") as File).type)).toBe("audio/mp4");
  });

  test("inside Zephium: JSON with the audio as base64 (the host carries text)", async () => {
    let sent = "";
    const m = macCalls({
      post: async (_path, body) => {
        sent = (body as { json: string }).json;
        return { status: 200, body: { ok: true, text: "hi", seconds: 3, cost: { usd: 0, kind: "free" } } };
      },
      inApplet: true,
      terms: () => ({ terms: [], prompt: "", keyterms: [] }),
    });
    await m.transcribe(CLIP, signal);
    expect(JSON.parse(sent)).toEqual({ audio: "AQIDBAU=", mediaType: "audio/mp4", seconds: 3 });
  });

  test("this device's own settings go with each call, in the body (so they pass through Zephium too)", async () => {
    const own = { v: 1, listener: "apple-dictation", fixer: "none", sendContext: false, maxSeconds: 60, mode: "tap-to-toggle" } as never;
    const bodies: unknown[] = [];
    const reply = { status: 200, body: { ok: true, text: "hi", seconds: 3, cost: { usd: 0, kind: "free" } } };
    const inZephium = macCalls({ post: async (_p, b) => (bodies.push(JSON.parse((b as { json: string }).json)), reply), inApplet: true, terms: () => ({ terms: [], prompt: "", keyterms: [] }), own: () => own });
    await inZephium.transcribe(CLIP, signal);
    await inZephium.fix("hej", signal);
    expect((bodies[0] as { settings: unknown }).settings).toEqual(own);
    expect((bodies[1] as { settings: unknown }).settings).toEqual(own);
    let form: FormData | null = null;
    const inBrowser = macCalls({ post: async (_p, b) => ((form = (b as { form: FormData }).form), reply), inApplet: false, terms: () => TERMS, own: () => own });
    await inBrowser.transcribe(CLIP, signal);
    expect(JSON.parse((form as unknown as FormData).get("settings") as string)).toEqual(own);
    const shared = macCalls({ post: async (_p, b) => ((form = (b as { form: FormData }).form), reply), inApplet: false, terms: () => TERMS, own: () => null });
    await shared.transcribe(CLIP, signal);
    expect((form as unknown as FormData).get("settings")).toBeNull();
  });

  test("the Mac's answers read; no answer, a refusal and a damaged body in plain words", () => {
    expect(readTranscribed({ status: null, body: null })).toEqual({ ok: false, error: { kind: "unreachable", words: MAC_AWAY } });
    expect(readTranscribed({ status: 200, body: { ok: false, error: { kind: "no-key", words: "No key." } } })).toEqual({ ok: false, error: { kind: "no-key", words: "No key." } });
    expect(readTranscribed({ status: 413, body: {} }).ok).toBe(false);
    expect(readTranscribed({ status: 403, body: { message: "this Origin may not write" } })).toEqual({ ok: false, error: { kind: "unreachable", words: "Lära on your Mac turned the recording down: this Origin may not write" } });
    expect(readFixed({ status: 200, body: { text: "A", changes: [], result: "fixed", cost: { usd: 0, kind: "free" } } }, "a").text).toBe("A");
    expect(readFixed({ status: null, body: null }, "a")).toMatchObject({ text: "a", result: "failed" });
  });
});
