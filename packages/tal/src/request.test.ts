import { describe, expect, test } from "bun:test";
import { LISTENERS, customListener } from "./catalog.ts";
import {
  audioFormat,
  buildJsonBase64,
  buildMultipart,
  makeBoundary,
  readTranscription,
  retryAfterMs,
  speechErrorOf,
  thrown,
  toBase64,
  transcribe,
  type AudioClip,
} from "./request.ts";
import type { ChatCall, UploadCall } from "./transport.ts";

const whisper = LISTENERS.find((l) => l.id === "whisper-large-v3@openrouter")!;
const parakeet = LISTENERS.find((l) => l.id === "parakeet@openrouter")!;
const gpt = LISTENERS.find((l) => l.id === "gpt-transcribe@openai")!;
const clip = (n = 6, mediaType = "audio/mp4", seconds = 12): AudioClip => ({ bytes: Uint8Array.from({ length: n }, (_, i) => i * 40), mediaType, seconds });
const dec = new TextDecoder();

describe("audio formats", () => {
  test("recorded media types map to the providers' format names", () => {
    expect(audioFormat("audio/mp4")).toEqual({ format: "m4a", fileName: "speech.m4a", mediaType: "audio/mp4" });
    expect(audioFormat("audio/webm;codecs=opus")?.format).toBe("webm");
    expect(audioFormat("Audio/Ogg; codecs=opus")?.format).toBe("ogg");
    expect(audioFormat("video/mp4")).toBeNull();
    expect(audioFormat("")).toBeNull();
  });
});

describe("the JSON base64 shape", () => {
  test("model, input_audio, prompt, language and key terms; text body for uttag's transports", () => {
    const call = buildJsonBase64({ model: "openai/whisper-large-v3", clip: clip(), prompt: "Cauchy, Riemann.", language: "sv", keyTerms: { field: { field: "keyterms[]" }, terms: ["Cauchy"] } });
    expect(call.path).toBe("audio/transcriptions");
    expect(call.stream).toBe(false);
    expect(call.headers).toEqual({ "content-type": "application/json", accept: "application/json" });
    expect(JSON.parse(call.body)).toEqual({
      model: "openai/whisper-large-v3",
      input_audio: { data: toBase64(clip().bytes), format: "m4a" },
      response_format: "json",
      language: "sv",
      prompt: "Cauchy, Riemann.",
      keyterms: ["Cauchy"],
    });
  });

  test("base64 of a long recording matches btoa and does not overflow", () => {
    const big = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 7) % 256);
    let s = "";
    for (const b of big) s += String.fromCharCode(b);
    expect(toBase64(big)).toBe(btoa(s));
  });
});

describe("the multipart shape", () => {
  test("fields, the repeated key terms field and the file, with the given boundary", () => {
    const call = buildMultipart({ model: "gpt-transcribe", clip: clip(3), prompt: "Lebesgue.", language: "en", keyTerms: { field: { field: "keywords[]" }, terms: ["Lebesgue", "Riemann"] } }, "BOUNDARY");
    expect(call.headers["content-type"]).toBe("multipart/form-data; boundary=BOUNDARY");
    const text = dec.decode(call.body.subarray(0, call.body.length - 3 - 16));
    expect(text).toContain('--BOUNDARY\r\nContent-Disposition: form-data; name="model"\r\n\r\ngpt-transcribe\r\n');
    expect(text).toContain('name="response_format"\r\n\r\njson\r\n');
    expect(text).toContain('name="language"\r\n\r\nen\r\n');
    expect(text).toContain('name="prompt"\r\n\r\nLebesgue.\r\n');
    expect(text.split('name="keywords[]"').length).toBe(3);
    expect(text).toContain('name="file"; filename="speech.m4a"\r\nContent-Type: audio/mp4\r\n\r\n');
    expect([...call.body.subarray(call.body.length - 3 - 16, call.body.length - 16)]).toEqual([0, 40, 80]);
    expect(dec.decode(call.body.subarray(call.body.length - 16))).toBe("\r\n--BOUNDARY--\r\n");
  });

  test("the boundary must be plain and absent from the fields", () => {
    expect(() => buildMultipart({ model: "m", clip: clip() }, "bad boundary\r\n")).toThrow();
    expect(() => buildMultipart({ model: "m", clip: clip(), prompt: "x BOUND y" }, "BOUND")).toThrow();
    expect(makeBoundary(() => 0)).toBe("----tal" + "a".repeat(24));
  });
});

describe("errors", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const cases: [string, number, string, string | undefined, string, string][] = [
    ["a refused key", 401, "{}", undefined, "key-refused", "The provider refused the key. Check it in Settings."],
    ["no credit", 402, "{}", undefined, "no-credit", "The provider's account is out of credit."],
    ["too large", 413, "", undefined, "too-long", "The recording is too long for the provider. Keep it shorter."],
    ["busy with a wait", 429, "{}", "7", "busy", "The provider is busy. Try again in 7 seconds."],
    ["busy without one", 429, "{}", undefined, "busy", "The provider is busy. Try again shortly."],
    ["a format it cannot read", 400, JSON.stringify({ error: { message: "Unsupported audio format: m4a" } }), undefined, "unsupported-format", "The provider cannot read this recording's format."],
    ["key terms it does not take", 400, JSON.stringify({ error: { message: "keyterms are not supported by this model" } }), undefined, "unsupported-option", "This listener does not take key terms. Pick another way to fix."],
    ["too long by its words", 400, JSON.stringify({ error: "Audio duration exceeds the limit" }), undefined, "too-long", "The recording is too long for the provider. Keep it shorter."],
    ["a timeout", 504, "", undefined, "too-long", "The provider took too long. Keep recordings under a minute or two."],
    ["down", 503, "<html>", undefined, "provider-down", "The provider is not working right now. Try again later, or use Apple dictation."],
    ["anything else", 422, "secret body text", undefined, "refused", "The provider turned the request down (422)."],
  ];
  for (const [name, status, body, after, kind, words] of cases) {
    test(name, () => {
      const e = speechErrorOf(status, body, after, now);
      expect(e.kind).toBe(kind as never);
      expect(e.words).toBe(words);
      expect(e.words).not.toContain("secret");
    });
  }

  test("Retry-After as seconds or a date, at most a minute", () => {
    expect(retryAfterMs("2", now)).toBe(2000);
    expect(retryAfterMs("Sun, 20 Dec 2026 12:00:30 GMT", now)).toBe(30_000);
    expect(retryAfterMs("999", now)).toBe(60_000);
    expect(retryAfterMs("soon", now)).toBeUndefined();
  });

  test("a transport's throw: aborted, a cap, a missing key, or unreachable; its words not passed on", () => {
    expect(thrown(Object.assign(new Error("x"), { kind: "aborted" }), undefined).kind).toBe("aborted");
    expect(thrown(Object.assign(new Error("connections.request: this connection has used its tokens for today; the cap resets"), { kind: "refused-by-limits" }), undefined).kind).toBe("busy");
    expect(thrown(new Error("connections.request: the key of or is missing; set it again in Settings"), undefined).kind).toBe("no-key");
    const other = thrown(new Error("secret detail"), undefined);
    expect(other.kind).toBe("unreachable");
    expect(other.words).not.toContain("secret");
  });
});

describe("reading the answer", () => {
  test("a reported cost and seconds are used", () => {
    const r = readTranscription({ status: 200, body: JSON.stringify({ text: " Hello. ", usage: { seconds: 9.2, input_tokens: 83, output_tokens: 30, cost: 0.000508 } }) }, whisper, clip());
    expect(r).toEqual({ ok: true, text: "Hello.", seconds: 9.2, cost: { usd: 0.000508, kind: "reported", inputTokens: 83, outputTokens: 30 } });
  });

  test("without a cost: the list price times the seconds", () => {
    const r = readTranscription({ status: 200, body: JSON.stringify({ text: "Hej" }) }, gpt, clip(6, "audio/mp4", 30));
    expect(r.ok && r.cost).toEqual({ usd: 0.00225, kind: "estimated" });
    const d = readTranscription({ status: 200, body: JSON.stringify({ text: "Hej", duration: 60 }) }, whisper, clip());
    expect(d.ok && d.seconds).toBe(60);
  });

  test("an unknown price stays unknown", () => {
    const c = customListener({ base: "https://x.example/v1", model: "m", shape: "multipart", takesPrompt: false, keyTermsField: null });
    const r = readTranscription({ status: 200, body: JSON.stringify({ text: "a" }) }, c, clip());
    expect(r.ok && r.cost).toEqual({ usd: null, kind: "unknown" });
  });

  test("a body that is not the answer", () => {
    expect(readTranscription({ status: 200, body: "nope" }, whisper, clip())).toEqual({ ok: false, error: { kind: "bad-response", words: "The provider's answer did not read." } });
    expect(readTranscription({ status: 200, body: "{}" }, whisper, clip())).toEqual({ ok: false, error: { kind: "bad-response", words: "The provider's answer had no text." } });
  });
});

describe("transcribe with fake transports", () => {
  const jsonFake = (status = 200, body = JSON.stringify({ text: "hej" }), retryAfter?: string) => {
    const calls: ChatCall[] = [];
    const t = async (call: ChatCall) => {
      calls.push(call);
      return { status, body, ...(retryAfter !== undefined ? { retryAfter } : {}) };
    };
    return { t, calls };
  };

  test("whisper goes as JSON with the prompt; parakeet without it", async () => {
    const a = jsonFake();
    const r = await transcribe({ listener: whisper, clip: clip(), prompt: "Cauchy.", language: "sv" }, { json: a.t });
    expect(r.ok).toBe(true);
    expect(JSON.parse(a.calls[0]!.body).prompt).toBe("Cauchy.");
    const b = jsonFake();
    await transcribe({ listener: parakeet, clip: clip(), prompt: "Cauchy.", keyterms: ["Cauchy"] }, { json: b.t });
    const sent = JSON.parse(b.calls[0]!.body);
    expect(sent.prompt).toBeUndefined();
    expect(sent.keyterms).toBeUndefined();
  });

  test("GPT Transcribe goes as multipart with its keywords", async () => {
    const calls: UploadCall[] = [];
    const r = await transcribe({ listener: gpt, clip: clip(), keyterms: ["Lebesgue"], boundary: "B0" }, {
      upload: async (call) => {
        calls.push(call);
        return { status: 200, body: JSON.stringify({ text: "x", usage: { type: "tokens", input_tokens: 10, output_tokens: 2 } }) };
      },
    });
    expect(r.ok).toBe(true);
    expect(dec.decode(calls[0]!.body)).toContain('name="keywords[]"\r\n\r\nLebesgue\r\n');
  });

  test("no transport for the shape, a format no listener takes, too large, and an error status", async () => {
    expect(await transcribe({ listener: gpt, clip: clip() }, { json: jsonFake().t })).toEqual({ ok: false, error: { kind: "unreachable", words: "There is no way to send this recording from here." } });
    expect((await transcribe({ listener: whisper, clip: clip(6, "audio/x-unknown") }, { json: jsonFake().t }) as { error: { kind: string } }).error.kind).toBe("unsupported-format");
    const big = await transcribe({ listener: whisper, clip: clip(1_600_000), maxBodyBytes: 2 * 1024 * 1024 }, { json: jsonFake().t });
    expect(big).toEqual({ ok: false, error: { kind: "too-long", words: "The recording is too large to send this way (limit 2 MB). Keep it shorter." } });
    const over = await transcribe({ listener: whisper, clip: clip(25 * 1024 * 1024 + 1) }, { json: jsonFake().t });
    expect(over.ok === false && over.error.words).toBe("The recording is too large to send this way (limit 25 MB). Keep it shorter.");
    const busy = await transcribe({ listener: whisper, clip: clip(), now: () => 0 }, { json: jsonFake(429, "{}", "3").t });
    expect(busy).toEqual({ ok: false, error: { kind: "busy", status: 429, words: "The provider is busy. Try again in 3 seconds.", retryAfterMs: 3000 } });
  });

  test("Apple dictation sends nothing", async () => {
    const a = jsonFake();
    const r = await transcribe({ listener: LISTENERS[0]!, clip: clip() }, { json: a.t });
    expect(r.ok).toBe(false);
    expect(a.calls.length).toBe(0);
  });

  test("a cancelled call is aborted", async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await transcribe({ listener: whisper, clip: clip(), signal: ac.signal }, {
      json: async () => {
        throw new Error("aborted");
      },
    });
    expect(r).toEqual({ ok: false, error: { kind: "aborted", words: "Stopped." } });
  });
});
