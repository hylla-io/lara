/**
 * The world a tutorial runs in: lara-server in this process, on a free loopback port, with a fresh data folder, a
 * course, and fakes for everything that would leave the Mac: the reader, the tutor, the agent, speech to text and the
 * voice. No model is called, nothing is paid, nothing reaches a network. The same fakes the browser suite uses.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { testTmpBase } from "../scripts/test-tmp.ts";
import { dirname, join } from "node:path";
import { checkPicture, CHECK_TEXT } from "../apps/lara-delat/src/reader-check.ts";
import { createVoiceEngine } from "../apps/lara-rost/src/engine.ts";
import { envWith, fakeFetch, fakeMacRunner, fixedClock } from "../apps/lara-rost/src/testing/fakes.ts";
import { tutorialCourse } from "./course-world.ts";
import { startServer as startLara } from "../apps/lara-server/src/index.ts";
import type { Model, Request } from "../packages/uttag/src/index.ts";
import { fakeAgent } from "../tests/browser/src/page-agent.ts";
import { FAKE_MIC } from "../tests/browser/src/speech.ts";
import { silentMp3 } from "../tests/browser/src/voices.ts";

export interface WorldNeeds {
  /** What the fake reader reads any marked ink as (LaTeX). */
  readonly readsAs?: string;
  /** An https name in front of the server, so pairing links can be made. */
  readonly pairing?: boolean;
  /** Inside ro with the Mac off: a fake appletHost whose requests to the Mac fail, with one connection. */
  readonly macOff?: boolean;
}

export interface World {
  readonly base: string;
  /** Scripts each page gets before its own: a Pencil seen, a fake microphone, and the fake host when asked. */
  readonly initScripts: readonly string[];
  /** The user agent a page should claim (an iPad's when pairing, so the link offers to open ro). */
  readonly userAgent: string | null;
  stop(): Promise<void>;
}

export const PAIR_NAME = "mac.example.ts.net";
export const HEARD = "the koshy schwarz inequality";
export const FIXED = "the Cauchy–Schwarz inequality";
const READ_MODEL = "qwen/qwen3.8-27b";
/** Port 9 (discard): nothing listens there, so even a call past the fake would reach no service. */
const MATH_URL = "http://127.0.0.1:9";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1";

/**
 * The name the tutor and the agent go by on screen: what a person would see with a real model chosen. Only the name:
 * the transport behind it is the fake below, so nothing is called and nothing is paid.
 */
export const SHOWN_MODEL = "Claude Sonnet 5.5";

/** The explainer the fake tutor makes, about the section the tutorial "Ask and Explain" asks about. */
export const TUTORIAL_EXPLAINER = {
  lara: "explainer", v: 1, title: "Why x squared is an even function", concepts: ["c/function"],
  gist: "Squaring forgets the sign, so x and −x give the same value.",
  steps: [
    { title: "Graph of $x^2$", idea: "Here is the graph of $x^2$.", say: "Here is the graph of x squared.", scene: { kind: "graph", x: [-3, 3], curves: [{ fn: "x^2", label: "f" }], points: [{ x: -2, label: "A" }, { x: 2, label: "B" }] } },
    { title: "Same value at ±2", idea: "At $x = 2$ and at $x = -2$ it gives 4.", math: "(-2)^2 = 2^2 = 4", say: "At two, and at minus two, it gives four." },
    { title: "Each side mirrors", idea: "Squaring forgets the sign, so each side of the graph mirrors the other.", math: "(-x)^2 = x^2", say: "Squaring forgets the sign. So each side mirrors the other." },
  ],
  newIdeas: [{ name: "Odd function", why: "the other mirror: f(−x) = −f(x)" }],
};

const textOf = (r: Request): string => (r.system ?? "") + "\n" + r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");

/** The tutor: an explainer when asked for one; for a problem a hint first and the answer when asked plainly; else a short answer. */
function fakeTutor(): Model {
  return {
    id: SHOWN_MODEL,
    async complete(request: Request) {
      const asked = request.messages.at(-1)?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
      const all = textOf(request);
      let json: unknown;
      if (request.tag?.startsWith("explainer")) json = TUTORIAL_EXPLAINER;
      else if (all.includes("Find the limit") && !asked.endsWith("Please show me the answer.")) json = { blocks: [{ kind: "hint", level: 1, text: "Try $x = 2.9$, then $x = 2.99$. What does $2x$ come close to?" }, { kind: "concept", conceptId: "c/limit", text: "Limit" }] };
      else if (asked.endsWith("Please show me the answer.")) json = { blocks: [{ kind: "answer", text: "As $x$ comes close to $3$, $2x$ comes close to $2 \\cdot 3 = 6$." }] };
      else json = { blocks: [{ kind: "text", text: "Even means $f(-x) = f(x)$. Squaring forgets the sign: $(-2)^2 = 2^2 = 4$." }] };
      return { text: JSON.stringify(json), json, usage: { inputTokens: 900, outputTokens: 80, costUsd: 0.0021 }, model: SHOWN_MODEL };
    },
  };
}

/** The browser suite's fake agent, under the name a person would see. */
function shownAgent(): Model {
  const inner = fakeAgent();
  return {
    id: SHOWN_MODEL,
    async complete(request: Request) {
      return { ...(await inner.complete(request)), model: SHOWN_MODEL };
    },
  };
}

/** The start of the reader self-check's picture (Settings › Models › Test), as it is sent: base64. */
const CHECK_PNG = Buffer.from(checkPicture().png).toString("base64").slice(0, 120);

/** OpenRouter as the fakes answer it: the reader reads the marked ink as the latex given; speech hears and fixes a name. */
function fakeOpenRouter(readsAs: string): typeof globalThis.fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const where = new URL(String(url));
    const path = where.pathname;
    const raw = String(init?.body ?? "{}");
    // The math service, faked at an address where nothing listens: healthy, and Lean proves the claim.
    if (where.origin === MATH_URL) {
      if (path === "/health") return Response.json({});
      if (path === "/lean/check-statement") return Response.json({ elaborates: true, truth: { verdict: "proved", by: "positivity" } });
      return Response.json({ error: "not in a tutorial" }, { status: 404 });
    }
    if (path.endsWith("/audio/transcriptions")) return Response.json({ text: HEARD, usage: { seconds: 2, cost: 0.000015 } });
    if (!path.endsWith("/chat/completions")) throw new Error("no network in a tutorial");
    const body = JSON.parse(raw) as { messages?: { content: unknown }[] };
    const words = JSON.stringify(body.messages ?? []);
    const heard = /<<<\\n([\s\S]*?)\\n>>>/.exec(words);
    if (heard !== null) {
      const text = heard[1]!.replace("koshy schwarz", "Cauchy–Schwarz");
      const answer = { text, changes: text === heard[1] ? [] : [{ from: "koshy schwarz", to: "Cauchy–Schwarz", why: "the page's name" }] };
      return Response.json({ model: "deepseek/deepseek-v4.1-flash", choices: [{ message: { role: "assistant", content: JSON.stringify(answer) } }], usage: { prompt_tokens: 420, completion_tokens: 30, total_tokens: 450, cost: 0.00002 } });
    }
    // A claim typed in proof practice is read as Lean; the self-check's picture as what it says; anything else is ink,
    // read as the latex the tutorial wrote.
    const reading = raw.includes(CHECK_PNG)
      ? { kind: "text", text: CHECK_TEXT, latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] }
      : words.includes("The claim, as typed:")
      ? { kind: "lean", text: "", latex: "\\forall x \\in \\mathbb{R},\\ x^2 \\ge 0", lean: "theorem claim (x : ℝ) : x ^ 2 ≥ 0", nodes: [], edges: [], note: "", doubts: [] }
      : { kind: "latex", text: "", latex: readsAs, lean: "", nodes: [], edges: [], note: "", doubts: [] };
    return Response.json({ model: READ_MODEL, provider: "Wafer", choices: [{ message: { role: "assistant", content: JSON.stringify(reading) } }], usage: { prompt_tokens: 900, completion_tokens: 40, cost: 0.0003 } });
  }) as unknown as typeof globalThis.fetch;
}

/**
 * ro with the Mac away, as page script, on pages opened with "in-ro" in their query (the others are the browser on the
 * Mac): every request to the Mac fails with ro's words; one connection; kv and a log kept in the page.
 */
export const MAC_OFF_HOST = String.raw`(() => {
  if (!/[?&]in-ro(&|$)/.test(location.search)) return;
  const words = "the applet's server cannot be reached; check that Tailscale is on";
  const kv = new Map([["lara.device.connection", JSON.stringify("openrouter")]]);
  const entries = [];
  let order = 0;
  window.appletHost = Object.freeze({
    name: "ro", version: 1,
    pencil: { model: "unknown", hover: false, squeeze: false, roll: false, haptics: false },
    pencilStream() {}, pencilFeedback() {}, inkSurface() {},
    request: async () => { throw new Error(words); },
    log: Object.freeze({
      append: async (e) => { order += 1; entries.push(Object.assign({}, e, { order })); return { order }; },
      since: async (after, limit) => { const all = entries.filter((e) => e.order > (after || 0)); const out = all.slice(0, limit || 200); return { entries: out, last: out.length ? out[out.length - 1].order : (after || 0), more: all.length > out.length }; },
    }),
    blobs: Object.freeze({ put: async (d) => ({ hash: "0".repeat(64), size: d.byteLength || d.length || 0 }), get: async () => null }),
    kv: Object.freeze({ get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), set: async (k, v) => { kv.set(k, JSON.stringify(v)); }, delete: async (k) => kv.delete(k) }),
    sync: Object.freeze({
      status: async () => ({ name: "lara", server: "https://mac.example.ts.net", pendingEntries: entries.length, refusedEntries: 0, pendingBlobs: 0, lastSync: null, lastError: words, cursor: "", syncing: false }),
      now: async () => ({}),
    }),
    connections: Object.freeze({
      list: async () => [{ name: "openrouter", host: "openrouter.ai" }],
      usage: async () => ({ tokensToday: 1234, requestsToday: 7, tokenCap: 2000000, requestCap: 2000, resetsAt: Date.now() + 3600000 }),
      cancel: async () => false,
      request: async () => ({ status: 503, headers: { "content-type": "application/json" }, body: "{}" }),
    }),
  });
})();`;

export async function startWorld(needs: WorldNeeds = {}): Promise<World> {
  const data = await mkdtemp(join(testTmpBase(), "lara-tutorial-"));
  for (const [name, text] of tutorialCourse()) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  // A key that is only a name: the fakes never check it, and nothing reaches a network.
  // The tutor's choice, as a person makes it in Settings, so its row shows a model and its price; the fake above still
  // answers, since a tutor given in the options is the one used, and nothing is called.
  const env = envWith({ OPENROUTER_API_KEY: "tutorial-placeholder-not-a-key", FUNDERA_URL: MATH_URL, FUNDERA_SECRET: "tutorial-placeholder-not-a-secret", LARA_TUTOR: "anthropic:claude-sonnet-5-5", ANTHROPIC_API_KEY: "tutorial-placeholder-not-a-key" });
  const mp3 = silentMp3(77);
  const voiceEngine = await createVoiceEngine({ run: fakeMacRunner({ seconds: 2 }), fetch: fakeFetch(() => new Response(mp3, { status: 200, headers: { "content-type": "audio/mpeg" } })), env, clock: fixedClock, dir: join(data, "rost"), runId: "tutorial", capUsd: 1 });
  const running = await startLara({
    port: 0,
    tailscale: false,
    allowHosts: needs.pairing === true ? [PAIR_NAME] : [],
    ...(needs.pairing === true ? { behindHttps: true } : {}),
    dev: false,
    dataDir: data,
    log: () => undefined,
    env,
    fetch: fakeOpenRouter(needs.readsAs ?? "x^2 + 1 = 5"),
    readModel: READ_MODEL,
    providers: ["wafer", "sail-research", "together"],
    tutorModel: fakeTutor(),
    agentModel: shownAgent(),
    voiceEngine,
    speechHarness: false,
  });
  const initScripts = ["localStorage.setItem('lara-pen-seen', '1');", FAKE_MIC, ...(needs.macOff === true ? [MAC_OFF_HOST] : [])];
  return {
    base: "http://127.0.0.1:" + running.port,
    initScripts,
    userAgent: needs.pairing === true ? IPAD_UA : null,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}
