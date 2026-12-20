import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";

import { join } from "node:path";
import { SILENT_WAV_BYTES } from "@hylla-io/paj";
import { createChooser, hostHeaderFor, MAX_BODY_BYTES } from "./chooser.ts";
import { createVoiceEngine } from "./engine.ts";
import { SAMPLE_TEXT } from "./page.ts";
import { readChoice } from "./settings.ts";
import { recommendedVoices } from "./catalog.ts";
import { audioResponse, envWith, fakeFetch, fakeMacRunner, fixedClock } from "./testing/fakes.ts";

afterAll(removeTempDirs);

const HOST = "127.0.0.1:4555";

async function setup(env: Record<string, string> = {}) {
  const dir = await tempDir("rost-chooser-");
  const fetch = fakeFetch(() => audioResponse());
  const engine = await createVoiceEngine({ macVoices: true, run: fakeMacRunner(), fetch, env: envWith(env), clock: fixedClock, dir, runId: "t", capUsd: 0 });
  const settingsPath = join(dir, "voice.json");
  const handle = createChooser({ engine, host: "127.0.0.1", port: 4555, settingsPath, clock: fixedClock });
  return { handle, settingsPath, fetch };
}

const get = (path: string, host = HOST) => new Request(`http://${host}${path}`, { headers: { host } });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://${HOST}${path}`, {
    method: "POST",
    headers: { host: HOST, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("the Host header must be the bound address and port", async () => {
  const { handle } = await setup();
  expect((await handle(get("/", "evil.example:4555"))).status).toBe(421);
  expect((await handle(get("/", "localhost:4555"))).status).toBe(421);
  expect((await handle(get("/"))).status).toBe(200);
  expect(hostHeaderFor("::1", 80)).toBe("[::1]:80");
});

test("the page has the sample, says once which voices are off and why in words, and has a strict policy", async () => {
  const { handle } = await setup();
  const response = await handle(get("/"));
  const html = await response.text();
  expect(html).toContain(SAMPLE_TEXT);
  expect(html).toContain("This Mac");
  expect(html).toContain("Nothing leaves the Mac.");
  expect(html).toContain("The text goes to OpenRouter and from there only to Together.");
  // A voice whose key is missing is not offered with dead buttons: one plain line says which are off and why.
  expect(html.split("need an OpenAI or OpenRouter key on the Mac").length).toBe(2);
  expect(html).not.toContain('data-voice="openai:tts-1:nova"');
  expect(html).toContain("Eddy (English (UK))");
  // No variable name, model slug, locale code or four-decimal price is shown; ids live only in data attributes.
  const visible = html.replace(/<[^>]*>/g, " ");
  expect(visible).not.toMatch(/OPENAI_API_KEY|OPENROUTER_API_KEY|[a-z]+\/[a-z0-9.-]+|\ben_[A-Z]{2}\b|\$0\.\d{3}/);
  expect(html).toContain("No voice chosen yet.");
  const policy = response.headers.get("content-security-policy") ?? "";
  expect(policy).toContain("default-src 'none'");
  // The page's own styles come from /app.css and /house.css: no inline style is needed, so none is allowed.
  expect(policy).toContain("style-src 'self';");
  expect(policy).not.toContain("unsafe-inline");
  expect(html).not.toMatch(/<style|style="/);
  expect(html).not.toMatch(/https?:\/\//);
  expect((await handle(get("/app.js"))).headers.get("content-type")).toContain("javascript");
  expect((await handle(get("/app.css"))).headers.get("content-type")).toContain("css");
});

test("a sample is made once, cached, and served from the cache folder only", async () => {
  const { handle } = await setup();
  const r = await handle(post("/api/sample", { voice: "mac:Samantha", text: "Hello.", speed: 1 }));
  expect(r.status).toBe(200);
  const body = (await r.json()) as { audio: string; fromCache: boolean };
  expect(body.audio).toMatch(/^\/audio\/[0-9a-f]{64}\.m4a$/);
  expect(body.fromCache).toBe(false);
  const again = (await (await handle(post("/api/sample", { voice: "mac:Samantha", text: "Hello.", speed: 1 }))).json()) as { fromCache: boolean };
  expect(again.fromCache).toBe(true);
  const audio = await handle(get(body.audio));
  expect(audio.status).toBe(200);
  expect(audio.headers.get("content-type")).toBe("audio/mp4");
  for (const bad of ["/audio/", "/audio/..%2Fvoice.json", "/audio/" + "a".repeat(64) + ".json", "/audio/" + "b".repeat(64) + ".m4a", "/cache/"]) {
    expect((await handle(get(bad))).status).toBe(404);
  }
});

test("a sample's audio answers a byte range with 206, and /silence.wav is served for unlocking sound", async () => {
  const { handle } = await setup();
  const body = (await (await handle(post("/api/sample", { voice: "mac:Samantha", text: "Hello.", speed: 1 }))).json()) as { audio: string };
  const ranged = (path: string, range: string) => handle(new Request(`http://${HOST}${path}`, { headers: { host: HOST, range } }));
  const part = await ranged(body.audio, "bytes=0-1");
  expect([part.status, part.headers.get("accept-ranges"), part.headers.get("content-length"), part.headers.get("content-type")]).toEqual([206, "bytes", "2", "audio/mp4"]);
  expect(part.headers.get("content-range")).toMatch(/^bytes 0-1\/\d+$/);
  const silence = await handle(get("/silence.wav"));
  expect([silence.status, silence.headers.get("content-type"), silence.headers.get("accept-ranges")]).toEqual([200, "audio/wav", "bytes"]);
  expect((await silence.arrayBuffer()).byteLength).toBe(SILENT_WAV_BYTES.length);
  expect((await ranged("/silence.wav", "bytes=0-3")).status).toBe(206);
});

test("posts are small JSON from this origin, with a known voice, speed and capped text", async () => {
  const { handle, fetch } = await setup({ OPENAI_API_KEY: "k" });
  expect((await handle(post("/api/sample", "voice=x", { "content-type": "application/x-www-form-urlencoded" }))).status).toBe(415);
  expect((await handle(post("/api/sample", { voice: "mac:Samantha", text: "x".repeat(MAX_BODY_BYTES) }))).status).toBe(413);
  expect((await handle(post("/api/sample", { voice: "mac:Samantha", text: "x" }, { origin: "http://evil.example" }))).status).toBe(403);
  expect((await handle(post("/api/sample", "[1]"))).status).toBe(400);
  expect((await handle(post("/api/sample", "{"))).status).toBe(400);
  expect((await handle(post("/api/sample", { voice: "mac:Samantha", text: "x", speed: 7 }))).status).toBe(400);
  expect((await handle(post("/api/sample", { voice: "mac:Samantha", text: "x".repeat(601) }))).status).toBe(400);
  expect((await handle(post("/api/sample", { voice: "mac:Nobody", text: "x" }))).status).toBe(400);
  // The cap in this setup is zero dollars: a paid sample is refused before any request.
  const capped = await handle(post("/api/sample", { voice: "openai:tts-1:nova", text: "Hello." }));
  expect(capped.status).toBe(402);
  expect(fetch.requests.length).toBe(0);
  expect((await handle(new Request(`http://${HOST}/api/sample`, { method: "PUT", headers: { host: HOST } }))).status).toBe(405);
  expect((await handle(post("/api/other", {}))).status).toBe(404);
});

test("choosing writes the settings file and the page shows it", async () => {
  const { handle, settingsPath } = await setup();
  const r = await handle(post("/api/choose", { voice: "mac:Samantha", speed: 1.1 }, { origin: `http://${HOST}` }));
  expect(r.status).toBe(200);
  expect(await readChoice(settingsPath)).toEqual({ voice: "mac:Samantha", speed: 1.1, chosenAt: "2026-12-18T12:00:00.000Z" });
  expect(await (await handle(get("/"))).text()).toContain("Chosen voice: Samantha (Mac voice), speed 1.1.");
  expect((await handle(post("/api/choose", { voice: "mac:Nobody", speed: 1 }))).status).toBe(400);
});

test("the reader's ranked voices that can speak come first and are what the page opens on, each with its price in words", async () => {
  const { handle } = await setup({ OPENROUTER_API_KEY: "k" });
  const html = await (await handle(get("/"))).text();
  const rows = [...html.matchAll(/<li class="h-row v-row" data-voice="([^"]+)" data-order="(\d+)" data-filter="([^"]*)"( hidden)?>([\s\S]*?)<\/li>/g)];
  const rec = rows.filter((m) => m[3]!.split(" ").includes("rec"));
  expect(rec.map((m) => m[1])).toEqual([
    "openrouter:hexgrad/kokoro-82m:af_heart",
    "openrouter:hexgrad/kokoro-82m:bm_george",
    "openrouter:qwen/qwen3-tts-1.7b:ryan",
    "openrouter:qwen/qwen3-tts-1.7b:serena",
    "mac:Samantha",
    "mac:Allison (Enhanced)",
  ]);
  // They come first, and only they are shown when the page opens.
  expect(rec.map((m) => Number(m[2]))).toEqual([0, 1, 2, 3, 4, 5]);
  expect(rows.filter((m) => m[4] === undefined).map((m) => m[1])).toEqual(rec.map((m) => m[1]));
  const section = rec.map((m) => m[5]).join("\n");
  expect(section).toContain('<span class="v-price">about $0.01</span>');
  expect(section).toContain('<span class="v-price">about $0.05</span>');
  expect(section).toContain('<span class="v-price">Free</span>');
  // OpenAI has no key in this setup: its voices are not offered, and one line says so.
  expect(section).not.toContain("openai:");
  expect(html).toContain("OpenAI voices are off: they need an OpenAI key on the Mac.");
  // Each model once, behind About these voices, with its price and the OpenAI end date.
  expect(html).toContain("<dt>OpenAI</dt><dd>about $0.08 an explainer (an estimate).");
  expect(html).toContain("OpenAI ends these voices on 6 January 2027.");
  // Each voice by the name a person reads, its accent in words and its model (which a phone leaves out); the id in no text.
  const names = rec.map((m) => /<span class="v-name">([^<]*)<\/span><span class="v-meta">([^<]*<span class="v-model">[^<]*)<\/span>/.exec(m[5]!)!);
  expect(names.map((n) => n[1])).toEqual(["Heart", "George", "Ryan", "Serena", "Samantha", "Allison (Enhanced)"]);
  expect(names[0]![2]).toBe('US English<span class="v-model"> · Kokoro');
  expect(names[1]![2]).toBe('UK English<span class="v-model"> · Kokoro');
  expect(names[2]![2]).toBe('Many languages<span class="v-model"> · Qwen3 TTS');
  expect(section).not.toContain('data-name="af_heart"');
  expect(recommendedVoices([])).toEqual([]);
});

test("behind tailscale serve: the allowed name answers, and writes from its https page are taken", async () => {
  const dir = await tempDir("rost-chooser-");
  const engine = await createVoiceEngine({ macVoices: true, run: fakeMacRunner(), fetch: fakeFetch(() => audioResponse()), env: envWith({}), clock: fixedClock, dir, runId: "t", capUsd: 0 });
  const handle = createChooser({ engine, host: "127.0.0.1", port: 4555, allowHosts: ["mac.tail-1.ts.net"], behindHttps: true, settingsPath: join(dir, "voice.json"), clock: fixedClock });
  const name = "mac.tail-1.ts.net:4555";
  expect((await handle(get("/", name))).status).toBe(200);
  expect((await handle(get("/", "other.ts.net:4555"))).status).toBe(421);
  const choose = (origin: string) =>
    handle(new Request(`http://${name}/api/choose`, { method: "POST", headers: { host: name, origin, "content-type": "application/json" }, body: JSON.stringify({ voice: "mac:Samantha", speed: 1 }) }));
  expect((await choose("https://mac.tail-1.ts.net:4555")).status).toBe(200);
  expect((await choose("http://mac.tail-1.ts.net:4555")).status).toBe(403);
  expect((await choose("https://evil.example")).status).toBe(403);
});

test("the favicon is served as SVG and PNG, behind the Host rule, and the policy lets the page show it", async () => {
  const { handle } = await setup();
  const site = join(import.meta.dir, "../../lara-sida/site/brand");
  const svg = await handle(get("/favicon.svg"));
  expect([svg.status, svg.headers.get("content-type"), svg.headers.get("x-content-type-options")]).toEqual([200, "image/svg+xml", "nosniff"]);
  expect(await svg.text()).toBe(await Bun.file(join(site, "icon.svg")).text());
  const png = await handle(get("/favicon-32.png"));
  expect([png.status, png.headers.get("content-type")]).toEqual([200, "image/png"]);
  expect(new Uint8Array(await png.arrayBuffer())).toEqual(await Bun.file(join(site, "favicon-32.png")).bytes());
  expect(png.headers.get("content-security-policy")).toContain("img-src 'self'");
  expect((await handle(get("/favicon.svg", "evil.example:4555"))).status).toBe(421);
});
