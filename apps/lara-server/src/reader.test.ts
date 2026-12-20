import { expect, test } from "bun:test";
import type { Model as BlickaModel } from "blicka";
import { BUSY_PROGRESS, busyWords } from "lara-delat";
import { memoryLedger } from "uttag";
import { createCanvasStore } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { createConverter } from "./convert.ts";
import type { MathDoor } from "./math.ts";
import { makeReader, spent } from "./reader.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const H = "a".repeat(64);
const empty = { kind: "text", text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const good = (model: string): Response =>
  new Response(JSON.stringify({ model, choices: [{ message: { role: "assistant", content: JSON.stringify({ ...empty, text: "hello" }) } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 } }), { status: 200 });
const limited = (): Response =>
  new Response(JSON.stringify({ error: { message: "vendor/a is temporarily rate-limited upstream", code: 429, metadata: { provider_name: "Wafer" } } }), { status: 429, headers: { "retry-after": "1" } });

/** A fetch that answers from a script and keeps which model each request named. */
function scripted(answers: ((model: string) => Response)[]) {
  const asked: string[] = [];
  const fake = (async (_url: unknown, init?: RequestInit) => {
    const model = (JSON.parse(String(init?.body)) as { model: string }).model;
    asked.push(model);
    const next = answers.shift();
    if (!next) throw new Error("no more answers");
    return next(model);
  }) as unknown as typeof globalThis.fetch;
  return { fetch: fake, asked };
}

function reader(fetch: typeof globalThis.fetch, fallbackModels: string[] = []) {
  const ledger = memoryLedger();
  const waits: number[] = [];
  let t = 0;
  const r = makeReader({
    env: (n) => (n === "OPENROUTER_API_KEY" ? "test-key" : undefined),
    readModel: "vendor/a",
    fallbackModels,
    providers: ["wafer"],
    maxUsdPerDay: 1,
    estimateUsdPerCall: 0.05,
    ledger,
    now: () => t,
    onLedgerError: () => undefined,
    fetch,
    sleep: async (ms) => void (waits.push(ms), (t += ms)),
  });
  if (!r.ready) throw new Error("not ready");
  return { model: r.model, ledger, waits, reader: r };
}

const math: MathDoor = { ready: () => false } as unknown as MathDoor;

async function convertOnce(model: BlickaModel) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  let clock = 1;
  const canvas = createCanvasStore({ log, now: () => clock++, newId: counterIds() });
  const seen: (string | undefined)[] = [];
  const watched = {
    ...canvas,
    setState: async (...a: Parameters<typeof canvas.setState>) => {
      seen.push(a[2].progress);
      return canvas.setState(...a);
    },
  };
  const converter = createConverter({ canvas: watched, model, math, log: () => undefined });
  await canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
  await canvas.setState("p1", "r1", { state: "converting", want: "text", image: { blob: H, width: 1, height: 1 } });
  converter.claim("p1", "r1");
  await converter.run({ page: "p1", id: "r1", want: "text", base64: "AA==" });
  return { region: await canvas.region("p1", "r1"), seen };
}

test("a 429 is tried again after its Retry-After; the busy line shows while it waits; failed tries cost nothing", async () => {
  const s = scripted([limited, limited, good]);
  const r = reader(s.fetch);
  const out = await convertOnce(r.model);
  expect(out.region).toMatchObject({ state: "converted", result: { kind: "text", text: "hello" }, model: "vendor/a", by: "reader" });
  expect(out.seen).toContain(BUSY_PROGRESS);
  expect(r.waits).toEqual([1000, 2000]);
  const entries = await r.ledger.entries();
  expect(entries.map((e) => [e.outcome, e.costUsd ?? null, e.costEstimateUsd ?? null])).toEqual([
    ["provider-error", 0, null],
    ["provider-error", 0, null],
    ["ok", 0.001, null],
  ]);
  expect(spent(entries)).toBeCloseTo(0.001);
});

test("still busy after four tries: the region fails with the busy words, naming the provider; nothing is booked", async () => {
  const s = scripted([limited, limited, limited, limited]);
  const r = reader(s.fetch);
  const out = await convertOnce(r.model);
  expect(out.region).toMatchObject({ state: "failed", error: busyWords("provider: Wafer is rate-limited") });
  expect(s.asked).toEqual(["vendor/a", "vendor/a", "vendor/a", "vendor/a"]);
  expect(spent(await r.ledger.entries())).toBe(0);
});

test("a fallback model reads it when the first stays refused, with the same providers, and the region names it", async () => {
  const s = scripted([limited, limited, limited, limited, good]);
  const r = reader(s.fetch, ["vendor/b"]);
  expect(r.reader.fallbackModels).toEqual(["vendor/b"]);
  const out = await convertOnce(r.model);
  expect(s.asked).toEqual(["vendor/a", "vendor/a", "vendor/a", "vendor/a", "vendor/b"]);
  expect(out.region).toMatchObject({ state: "converted", model: "vendor/b" });
});

test("no fallback models: off by default", () => {
  const r = reader(scripted([]).fetch);
  expect(r.reader.fallbackModels).toBeUndefined();
});
