import { expect, test } from "bun:test";
import { MissingKeyError } from "./openai.ts";
import { createOpenRouterSpeaker, OPENROUTER_SPEECH_URL, parseTimedSpeech } from "./openrouter.ts";
import { audioResponse, envWith, fakeFetch } from "./testing/fakes.ts";

const probe = async () => 2;
const env = envWith({ OPENROUTER_API_KEY: "or-test-not-real" });

test("pins the request to Together alone with no fallback", async () => {
  const fetch = fakeFetch(() => audioResponse());
  const speaker = createOpenRouterSpeaker({ model: "hexgrad/kokoro-82m", usdPerMillionChars: 4, fetch, env, probe });
  const clip = await speaker.speak({ text: "Hi.", voice: "af_heart", format: "mp3" });
  expect(fetch.requests[0]?.url).toBe(OPENROUTER_SPEECH_URL);
  expect(fetch.requests[0]?.body).toEqual({
    model: "hexgrad/kokoro-82m",
    input: "Hi.",
    voice: "af_heart",
    response_format: "mp3",
    provider: { only: ["together"], allow_fallbacks: false },
  });
  expect(clip.seconds).toBe(2);
  expect(clip.words).toBeUndefined();
  expect(speaker.estimateUsd({ text: "x".repeat(2700), voice: "af_heart", format: "mp3" })).toBeCloseTo(0.0108, 10);
});

test("refuses a JSON answer, a missing key, and wav", async () => {
  const json = fakeFetch(() => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const speaker = createOpenRouterSpeaker({ model: "m", usdPerMillionChars: 4, fetch: json, env, probe });
  await expect(speaker.speak({ text: "a", voice: "v", format: "mp3" })).rejects.toThrow("not audio");
  await expect(speaker.speak({ text: "a", voice: "v", format: "wav" })).rejects.toThrow("cannot make wav");
  const keyless = createOpenRouterSpeaker({ model: "m", usdPerMillionChars: 4, fetch: json, env: envWith({}), probe });
  await expect(keyless.speak({ text: "a", voice: "v", format: "mp3" })).rejects.toBeInstanceOf(MissingKeyError);
  expect(json.requests.length).toBe(1);
});

test("with word timings on, it asks for them and reads the JSON answer: base64 audio and words", async () => {
  const answer = { audio: btoa(String.fromCharCode(1, 2, 3)), media_type: "audio/mpeg", words: [{ text: "Hi", start: 0.05, end: 0.2 }, { text: "there.", start: 0.25, end: 0.7 }, { text: "bad", start: 1 }] };
  const fetch = fakeFetch(() => new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } }));
  const speaker = createOpenRouterSpeaker({ model: "hexgrad/kokoro-82m", usdPerMillionChars: 4, fetch, env, probe, wordTimings: true });
  const clip = await speaker.speak({ text: "Hi there.", voice: "af_heart", format: "mp3", instructions: "Calm." });
  expect(fetch.requests[0]?.body).toMatchObject({ timestamp_granularities: ["word"], instructions: "Calm.", provider: { only: ["together"], allow_fallbacks: false } });
  expect(clip.audio).toEqual(new Uint8Array([1, 2, 3]));
  expect(clip.words).toEqual([{ text: "Hi", start: 0.05, end: 0.2 }, { text: "there.", start: 0.25, end: 0.7 }]);
  expect(() => parseTimedSpeech({ words: [] })).toThrow("without audio");
});
