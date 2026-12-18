import { expect, test } from "bun:test";
import { createOpenAiSpeaker, MissingKeyError, OPENAI_SPEECH_URL } from "./openai.ts";
import { audioResponse, envWith, fakeFetch } from "./testing/fakes.ts";

const probe = async () => 3;
const KEY = "sk-test-not-real";

test("posts the verified fields with the key from the environment", async () => {
  const fetch = fakeFetch(() => audioResponse("application/octet-stream"));
  const speaker = createOpenAiSpeaker({ model: "gpt-4o-mini-tts", usdPerMillionChars: 30, instructions: "Calm.", fetch, env: envWith({ OPENAI_API_KEY: KEY }), probe });
  const clip = await speaker.speak({ text: "Hello.", voice: "marin", format: "mp3", speed: 1.1 });
  const r = fetch.requests[0];
  expect(r?.url).toBe(OPENAI_SPEECH_URL);
  expect(r?.headers.Authorization).toBe(`Bearer ${KEY}`);
  expect(r?.body).toEqual({ model: "gpt-4o-mini-tts", voice: "marin", input: "Hello.", response_format: "mp3", speed: 1.1, instructions: "Calm." });
  expect(clip).toEqual({ audio: new Uint8Array([1, 2, 3, 4]), mediaType: "audio/mpeg", seconds: 3 });
  expect(speaker.id).toBe("openai:gpt-4o-mini-tts");
  expect(speaker.estimateUsd({ text: "x".repeat(1000), voice: "marin", format: "mp3" })).toBeCloseTo(0.03, 10);
});

test("normal speed is left out; speed is clamped to the documented range", async () => {
  const fetch = fakeFetch(() => audioResponse());
  const speaker = createOpenAiSpeaker({ model: "tts-1", usdPerMillionChars: 15, fetch, env: envWith({ OPENAI_API_KEY: KEY }), probe });
  await speaker.speak({ text: "a", voice: "nova", format: "mp3", speed: 1 });
  await speaker.speak({ text: "a", voice: "nova", format: "mp3", speed: 9 });
  expect("speed" in (fetch.requests[0]?.body ?? {})).toBe(false);
  expect(fetch.requests[1]?.body.speed).toBe(4);
});

test("no key: refused by name before any request", async () => {
  const fetch = fakeFetch(() => audioResponse());
  const speaker = createOpenAiSpeaker({ model: "tts-1", usdPerMillionChars: 15, fetch, env: envWith({}), probe });
  const error = await speaker.speak({ text: "a", voice: "nova", format: "mp3" }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(MissingKeyError);
  expect((error as Error).message).toContain("OPENAI_API_KEY");
  expect(fetch.requests.length).toBe(0);
});

test("a refusal reports status and message, never the key; long input and m4a are refused", async () => {
  const fetch = fakeFetch(() => new Response(JSON.stringify({ error: { message: "bad voice" } }), { status: 400 }));
  const speaker = createOpenAiSpeaker({ model: "tts-1", usdPerMillionChars: 15, fetch, env: envWith({ OPENAI_API_KEY: KEY }), probe });
  const error = (await speaker.speak({ text: "a", voice: "x", format: "mp3" }).catch((e: unknown) => e)) as Error;
  expect(error.message).toBe("lara-rost: OpenAI answered 400: bad voice");
  expect(error.message).not.toContain(KEY);
  await expect(speaker.speak({ text: "a".repeat(4097), voice: "x", format: "mp3" })).rejects.toThrow("at most 4096");
  await expect(speaker.speak({ text: "a", voice: "x", format: "m4a" })).rejects.toThrow("cannot make m4a");
});
