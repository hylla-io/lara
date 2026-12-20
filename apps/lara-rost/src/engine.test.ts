import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLedger } from "./budget.ts";
import { createVoiceEngine, UnknownVoiceError } from "./engine.ts";
import { MissingKeyError } from "./openai.ts";
import { audioResponse, envWith, fakeFetch, fakeMacRunner, fixedClock } from "./testing/fakes.ts";

async function setup(env: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "rost-engine-"));
  const run = fakeMacRunner({ seconds: 1.25 });
  const fetch = fakeFetch(() => audioResponse());
  const engine = await createVoiceEngine({ macVoices: true, run, fetch, env: envWith(env), clock: fixedClock, dir, runId: "t" });
  return { dir, run, fetch, engine };
}

test("a Mac voice is made once, then served from the cache", async () => {
  const { run, engine } = await setup({});
  const first = await engine.speak("mac:Samantha", "One.", { speed: 1 });
  const again = await engine.speak("mac:Samantha", "One.", { speed: 1 });
  expect(first.format).toBe("m4a");
  expect(first.clip.seconds).toBe(1.25);
  expect(again.fromCache).toBe(true);
  expect(run.calls.filter((c) => c.argv[0] === "/usr/bin/say" && c.argv[2] !== "?").length).toBe(1);
});

test("the Mac's own voices are off unless asked for: none listed, none spoken, say never run", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rost-engine-"));
  const run = fakeMacRunner({ seconds: 1.25 });
  const engine = await createVoiceEngine({ run, fetch: fakeFetch(() => audioResponse()), env: envWith({ OPENROUTER_API_KEY: "k" }), clock: fixedClock, dir, runId: "t" });
  const groups = await engine.catalog();
  expect(groups.map((g) => g.provider)).toEqual(["openai", "openrouter"]);
  expect(groups.flatMap((g) => g.voices).some((v) => v.provider === "mac")).toBe(false);
  await expect(engine.speak("mac:Samantha", "One.")).rejects.toBeInstanceOf(UnknownVoiceError);
  expect(run.calls.length).toBe(0);
  // Turned on, the same engine lists them.
  const on = await createVoiceEngine({ macVoices: true, run, fetch: fakeFetch(() => audioResponse()), env: envWith({}), clock: fixedClock, dir, runId: "t2" });
  expect((await on.catalog())[0]!.provider).toBe("mac");
});

test("unknown voices and made-up models are refused before anything runs", async () => {
  const { fetch, engine } = await setup({ OPENAI_API_KEY: "k" });
  await expect(engine.speak("mac:Nobody", "x")).rejects.toBeInstanceOf(UnknownVoiceError);
  await expect(engine.speak("openai:gpt-9:marin", "x")).rejects.toBeInstanceOf(UnknownVoiceError);
  expect(fetch.requests.length).toBe(0);
});

test("a paid voice without its key is refused by the key's name", async () => {
  const { fetch, engine } = await setup({});
  const error = await engine.speak("openai:tts-1:nova", "x").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(MissingKeyError);
  expect((error as Error).message).toContain("OPENAI_API_KEY");
  expect(fetch.requests.length).toBe(0);
});

test("a paid voice goes through the cap and the ledger once, then the cache", async () => {
  const { dir, fetch, engine } = await setup({ OPENROUTER_API_KEY: "k" });
  const made = await engine.speak("openrouter:hexgrad/kokoro-82m:af_heart", "Hello there.");
  await engine.speak("openrouter:hexgrad/kokoro-82m:af_heart", "Hello there.");
  expect(made.format).toBe("mp3");
  expect(fetch.requests.length).toBe(1);
  const ledger = await readLedger(join(dir, "ledger.jsonl"));
  expect(ledger.length).toBe(1);
  expect(ledger[0]?.speaker).toBe("openrouter:hexgrad/kokoro-82m");
  expect(engine.cap.spentUsd()).toBeCloseTo((12 * 4) / 1_000_000, 12);
});
