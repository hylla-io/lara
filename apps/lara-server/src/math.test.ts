import { expect, test } from "bun:test";
import { HEALTH_TTL_MS, LEAN_TIMEOUT_MS, LEAN_WARMING_WORDS, leanWarmOf, mathDoor } from "./math.ts";

const SECRET = "f".repeat(40);

function door(options: { env?: Record<string, string>; answer?: () => Promise<Response> } = {}) {
  const env = options.env ?? { FUNDERA_SECRET: SECRET };
  let clock = 1_000_000;
  const calls: Array<{ url: string; method: string; secret: string | null }> = [];
  const aborts: AbortController[] = [];
  const timeouts: number[] = [];
  const math = mathDoor({
    url: "http://127.0.0.1:8791/",
    env: (n) => env[n],
    fetch: (url, init) => {
      calls.push({ url, method: String(init.method), secret: new Headers(init.headers).get("x-fundera-secret") });
      return (options.answer ?? (async () => new Response('{"status":"ok"}', { status: 200 })))();
    },
    timeout: (ms) => {
      timeouts.push(ms);
      const c = new AbortController();
      aborts.push(c);
      return c.signal;
    },
    now: () => clock,
  });
  return { math, calls, aborts, timeouts, env, tick: (ms: number) => (clock += ms) };
}

test("ready only after the health call answered 200, with the secret in a header", async () => {
  const d = door();
  expect(await d.math.status()).toEqual({ ready: true });
  expect(d.calls).toEqual([{ url: "http://127.0.0.1:8791/health", method: "GET", secret: SECRET }]);
});

test("the service's lean.warm is read from /health: while it warms, the config says Lean is warming up", async () => {
  const health = (warm: unknown) => async () => new Response(JSON.stringify({ status: "ok", lean: { lean: { found: true }, warm } }), { status: 200 });
  expect(await door({ answer: health("warming") }).math.status()).toEqual({ ready: true, lean: "warming", leanNote: LEAN_WARMING_WORDS });
  expect(await door({ answer: health("ready") }).math.status()).toEqual({ ready: true, lean: "ready" });
  expect(await door({ answer: health("failed") }).math.status()).toEqual({ ready: true, lean: "failed" });
  // An older service, Lean off ("off (no secret)"), or a body that does not read: just ready.
  expect(await door({ answer: health(undefined) }).math.status()).toEqual({ ready: true });
  expect(await door({ answer: async () => new Response("not json", { status: 200 }) }).math.status()).toEqual({ ready: true });
  expect([leanWarmOf({ lean: "off (no secret)" }), leanWarmOf(null), leanWarmOf({ lean: { warm: "odd" } })]).toEqual(["off", "off", "off"]);
  expect(LEAN_WARMING_WORDS).toBe("Lean is warming up");
});

test("no secret: not ready, and no call is made", async () => {
  const d = door({ env: {} });
  expect(await d.math.status()).toEqual({ ready: false, why: "FUNDERA_SECRET is not set in the server's environment" });
  expect(d.calls).toEqual([]);
});

test("the health answer is kept for 30 seconds, then asked again", async () => {
  let up = true;
  const d = door({ answer: async () => (up ? new Response("{}", { status: 200 }) : Promise.reject(new Error("refused"))) });
  expect((await d.math.status()).ready).toBe(true);
  up = false;
  d.tick(HEALTH_TTL_MS - 1);
  expect((await d.math.status()).ready).toBe(true);
  expect(d.calls.length).toBe(1);
  d.tick(1);
  expect(await d.math.status()).toEqual({ ready: false, why: "the math service did not answer its health check" });
  expect(d.calls.length).toBe(2);
  up = true;
  d.tick(HEALTH_TTL_MS);
  expect((await d.math.status()).ready).toBe(true);
});

test("calls at the same time share one health call", async () => {
  const d = door();
  const all = await Promise.all([d.math.status(), d.math.status(), d.math.status()]);
  expect(all.every((s) => s.ready)).toBe(true);
  expect(d.calls.length).toBe(1);
});

test("a refused secret, another status, or silence is not ready", async () => {
  expect(await door({ answer: async () => new Response("{}", { status: 401 }) }).math.status()).toEqual({ ready: false, why: "the math service refused this server; check FUNDERA_SECRET" });
  expect(await door({ answer: async () => new Response("{}", { status: 500 }) }).math.status()).toEqual({ ready: false, why: "the math service's health check answered 500" });
  const silentAbort: Array<() => void> = [];
  const silent = door({ answer: () => new Promise((_, reject) => silentAbort.push(() => reject(new Error("aborted")))) });
  const pending = silent.math.status();
  await Promise.resolve();
  silent.aborts.at(-1)!.abort();
  for (const f of silentAbort) f();
  expect((await pending).ready).toBe(false);
});

test("a new secret is checked again at once", async () => {
  const d = door();
  await d.math.status();
  d.env.FUNDERA_SECRET = "g".repeat(40);
  await d.math.status();
  expect(d.calls.map((c) => c.secret)).toEqual([SECRET, "g".repeat(40)]);
});

test("the Lean routes go through the same door: same secret, POST under /lean/, the longer Lean time limit", async () => {
  const d = door({ answer: async () => new Response('{"elaborates":true}', { status: 200 }) });
  expect(await d.math.lean({ route: "check-statement", body: '{"lean":"theorem t : True"}' })).toEqual({ kind: "passed", status: 200, body: '{"elaborates":true}' });
  expect(d.calls).toEqual([{ url: "http://127.0.0.1:8791/lean/check-statement", method: "POST", secret: SECRET }]);
  expect(d.timeouts).toEqual([LEAN_TIMEOUT_MS]);
  const none = door({ env: {} });
  expect((await none.math.lean({ route: "skeleton", body: "{}" })).kind).toBe("no-math");
  expect(none.calls).toEqual([]);
  const refused = door({ answer: async () => new Response("{}", { status: 401 }) });
  expect((await refused.math.lean({ route: "skeleton", body: "{}" })).kind).toBe("no-math");
});
