import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { join } from "node:path";
import { readLedger } from "./budget.ts";
import { buildCatalog } from "./catalog.ts";
import type { Joiner } from "./join.ts";
import { buildReceipt, checkMake, cleanSentences, clipKeyFor, makeNarration, plan, type MakeDeps, type PlanRow } from "./making.ts";
import { DEFAULT_PRICES } from "./prices.ts";
import { parseSayVoices } from "./say.ts";
import { fixedClock, SAY_LISTING } from "./testing/fakes.ts";

afterAll(removeTempDirs);

const SENTENCES = ["Here is the unit circle.", "A point travels around it."];
const CHARS = SENTENCES.join("").length;
const groups = (keys: string[] = []) => buildCatalog(parseSayVoices(SAY_LISTING), (v) => keys.includes(v));
const row = (p: ReturnType<typeof plan>, voice: string) => p.rows.find((r) => r.voice === voice) as PlanRow;
const KOKORO = "openrouter:hexgrad/kokoro-82m:af_heart";

test("the plan prices every voice for these sentences, says where the text goes, and names keys only", () => {
  const p = plan({ sentences: SENTENCES, groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set() });
  const all = groups().flatMap((g) => g.voices).length;
  expect(p.rows.length).toBe(all);
  expect(p.characters).toBe(CHARS);
  const mac = row(p, "mac:Samantha");
  expect(mac).toMatchObject({ free: true, estimateUsd: 0, characters: 0, keyVariable: null, available: true, price: null });
  expect(mac.where).toContain("Nothing leaves this Mac");
  const k = row(p, KOKORO);
  expect(k).toMatchObject({ provider: "openrouter", model: "hexgrad/kokoro-82m", voiceName: "Heart", modelName: "Kokoro", accent: "US English", characters: CHARS, keyVariable: "OPENROUTER_API_KEY", keySet: true, available: true });
  expect(k.where).toBe("The text is sent to OpenRouter (openrouter.ai), which passes it only to Together.");
  expect(k.estimateUsd).toBe(Math.ceil((CHARS * 4) / 100) / 10_000);
  expect(k.price).toMatchObject({ usdPerMillionChars: 4, unverified: true, reported: "2026-12-18" });
  const o = row(p, "openai:tts-1-hd:nova");
  expect(o).toMatchObject({ keyVariable: "OPENAI_API_KEY", keySet: false, available: false });
  expect(JSON.stringify(p)).not.toContain("secret");
});

test("clips already made cost nothing and are counted", () => {
  const key = clipKeyFor(KOKORO, SENTENCES[0] as string) as string;
  const p = plan({ sentences: SENTENCES, groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set([key]) });
  const k = row(p, KOKORO);
  const left = (SENTENCES[1] as string).length;
  expect([k.cachedSentences, k.cachedCharacters, k.characters]).toEqual([1, (SENTENCES[0] as string).length, left]);
  expect(k.estimateUsd).toBe(Math.ceil((left * 4) / 100) / 10_000);
  const all = plan({ sentences: [SENTENCES[0] as string], groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set([key]) });
  expect(row(all, KOKORO).estimateUsd).toBe(0);
});

test("sentences are trimmed and bounded", () => {
  expect(cleanSentences([" A. ", "B."])).toEqual(["A.", "B."]);
  for (const bad of [[], ["", "x"], "A.", [1], Array.from({ length: 61 }, () => "x"), ["x".repeat(601)]]) expect(() => cleanSentences(bad)).toThrow();
});

test("a make goes ahead only with the estimate seen, a key, and room under the cap; the Mac needs no confirm", () => {
  const p = plan({ sentences: SENTENCES, groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set() });
  const est = row(p, KOKORO).estimateUsd;
  expect(checkMake(p, "mac:Samantha", undefined, 0, 0).ok).toBe(true);
  expect(checkMake(p, "mac:Nobody", undefined, 0, 1)).toMatchObject({ ok: false, reason: "unknown-voice" });
  expect(checkMake(p, KOKORO, undefined, 0, 1)).toMatchObject({ ok: false, reason: "needs-confirm", estimateUsd: est });
  expect(checkMake(p, KOKORO, { estimateUsd: est + 0.0001 }, 0, 1)).toMatchObject({ ok: false, reason: "estimate-changed", estimateUsd: est });
  expect(checkMake(p, KOKORO, { estimateUsd: est }, 1 - est / 2, 1)).toMatchObject({ ok: false, reason: "cap", capUsd: 1 });
  expect(checkMake(p, KOKORO, { estimateUsd: est }, 0, 1)).toMatchObject({ ok: true });
  const refusal = checkMake(p, "openai:tts-1:nova", { estimateUsd: 0 }, 0, 1);
  expect(refusal).toMatchObject({ ok: false, reason: "missing-key", variable: "OPENAI_API_KEY" });
  expect(refusal.ok ? "" : refusal.message).toBe("this voice needs an OpenAI key on the Mac");
});

test("the receipt counts clips made and reused, and says when the charge is an estimate", () => {
  const p = plan({ sentences: SENTENCES, groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set() });
  const outcomes = [
    { sentence: 0, characters: 24, fromCache: true, seconds: 1.5 },
    { sentence: 1, characters: 26, fromCache: false, seconds: 2 },
  ];
  const paid = buildReceipt({ id: "n-1", at: "t", row: row(p, KOKORO), outcomes, secondsOfAudio: 3.5, reportedUsd: null });
  expect(paid).toMatchObject({ clipsMade: 1, clipsReused: 1, charactersSent: 26, secondsOfAudio: 3.5, chargedUsd: 0.0002, chargedBasis: "estimate" });
  expect(paid.note).toContain("estimate");
  expect(buildReceipt({ id: "n-1", at: "t", row: row(p, KOKORO), outcomes, secondsOfAudio: 3.5, reportedUsd: 0.00009 })).toMatchObject({ chargedUsd: 0.00009, chargedBasis: "provider" });
  expect(buildReceipt({ id: "n-1", at: "t", row: row(p, "mac:Samantha"), outcomes, secondsOfAudio: 3.5, reportedUsd: null })).toMatchObject({ chargedUsd: 0, chargedBasis: "free", charactersSent: 0 });
});

test("makeNarration makes each sentence in order, joins them, and writes narration, receipt and a ledger line that adds no spending", async () => {
  const dir = await tempDir("rost-making-");
  const p = plan({ sentences: SENTENCES, groups: groups(), prices: DEFAULT_PRICES, cachedKeys: new Set() });
  const spoken: string[] = [];
  const seen: number[] = [];
  const join2: Joiner = async (parts, format) => {
    expect(format).toBe("m4a");
    return { audio: new Uint8Array(parts.length), mediaType: "audio/mp4", seconds: 3, partSeconds: [1, 2] };
  };
  const deps: MakeDeps = {
    speak: async (voice, text) => {
      spoken.push(voice + "|" + text);
      return { clip: { audio: new TextEncoder().encode(text), mediaType: "audio/mp4", seconds: 1 }, key: "k", fileName: "a".repeat(64) + ".m4a", fromCache: spoken.length === 2, format: "m4a" };
    },
    join: join2,
    cacheDir: join(dir, "cache"),
    outDir: join(dir, "narrations", "n-1"),
    ledgerPath: join(dir, "ledger.jsonl"),
    clock: fixedClock,
    onProgress: (o) => void seen.push(o.sentence),
  };
  const made = await makeNarration({ id: "n-1", row: row(p, "mac:Samantha"), sentences: SENTENCES, speed: 1 }, deps);
  expect(spoken).toEqual(SENTENCES.map((s) => "mac:Samantha|" + s));
  expect(seen).toEqual([0, 1]);
  expect(made.narration.audio?.src).toMatch(/^[0-9a-f]{64}\.m4a$/);
  expect(made.narration.audio?.marks).toEqual([
    { sentence: 0, start: 0, end: 1 },
    { sentence: 1, start: 1, end: 3 },
  ]);
  expect(made.receipt).toMatchObject({ clipsMade: 1, clipsReused: 1, secondsOfAudio: 3, chargedBasis: "free" });
  const onDisk = JSON.parse(await readFile(join(dir, "narrations", "n-1", "receipt.json"), "utf8")) as unknown;
  expect(onDisk).toEqual(made.receipt);
  const ledgerText = await readFile(join(dir, "ledger.jsonl"), "utf8");
  expect(JSON.parse(ledgerText.trim())).toEqual({ receipt: made.receipt });
  expect(await readLedger(join(dir, "ledger.jsonl"))).toEqual([]);
  expect((await readFile(join(dir, "cache", made.narration.audio?.src ?? ""))).length).toBe(2);
});

test("a caption's mathematics is priced, keyed and made as the words a teacher says, never its dollar signs", async () => {
  const captions = ["Here is the graph of $y = x^2$.", "Plain words."];
  const said = ["Here is the graph of y equals x squared.", "Plain words."];
  const p = plan({ sentences: captions, groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set() });
  expect(p.sentences).toEqual(captions);
  expect(p.spoken).toEqual(said);
  const chars = said.join("").length;
  expect([p.characters, row(p, KOKORO).characters]).toEqual([chars, chars]);
  expect(row(p, KOKORO).estimateUsd).toBe(Math.ceil((chars * 4) / 100) / 10_000);
  // The key is the spoken words' key: a clip made from them is reused, and one keyed by the dollar text is not the same.
  expect(clipKeyFor(KOKORO, captions[0] as string)).toBe(clipKeyFor(KOKORO, said[0] as string));
  const cached = plan({ sentences: captions, groups: groups(["OPENROUTER_API_KEY"]), prices: DEFAULT_PRICES, cachedKeys: new Set([clipKeyFor(KOKORO, said[0] as string) as string]) });
  expect(row(cached, KOKORO).cachedSentences).toBe(1);

  const dir = await tempDir("rost-making-");
  const sent: string[] = [];
  const made = await makeNarration(
    { id: "n-2", row: row(p, "mac:Samantha"), sentences: captions, speed: 1 },
    {
      speak: async (_voice, text) => {
        sent.push(text);
        return { clip: { audio: new Uint8Array([1]), mediaType: "audio/mp4", seconds: 1 }, key: "k", fileName: "b".repeat(64) + ".m4a", fromCache: false, format: "m4a" };
      },
      join: async (parts) => ({ audio: new Uint8Array(parts.length), mediaType: "audio/mp4", seconds: 2, partSeconds: [1, 1] }),
      cacheDir: join(dir, "cache"),
      outDir: join(dir, "narrations", "n-2"),
      ledgerPath: join(dir, "ledger.jsonl"),
      clock: fixedClock,
    },
  );
  expect(sent).toEqual(said);
  expect(made.narration.clips.map((c) => c.text)).toEqual(said);
});
