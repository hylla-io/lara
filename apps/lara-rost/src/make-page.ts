/**
 * The "Make narration" page: its HTML, styles and script bundle (built from make-client.ts at start, from files on
 * this Mac; nothing is loaded from the internet), and a handler for its own paths under /make.
 */
import { SILENT_WAV_BYTES } from "@hylla-io/paj";
import { join } from "node:path";
import type { RequestCheck } from "./narration-api.ts";

export const MAKE_PATH = "/make";

/** media from this server only; paj's player writes its own style element, so styles may be inline. */
export const MAKE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Content-Security-Policy": MAKE_CSP };

export function renderMakePage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Make narration</title><link rel="stylesheet" href="/make/app.css"></head>
<body><a class="skip" href="#main">Skip to the page</a><main id="main">
<h1>Make narration</h1>
<p id="keys" class="lead">Reading which keys are present...</p>
<p id="nokey" class="warn" hidden>No paid voice key is present, so only this Mac's own voices can be used. For the others, start this program in a shell where OPENROUTER_API_KEY (or OPENAI_API_KEY) is set.</p>
<p>A narrated scene gets its sound from a voice model. Every voice below says where the text goes and what this scene costs with it, before anything is made. This Mac's own voices are free and send nothing anywhere.</p>
<section aria-labelledby="scene-h"><h2 id="scene-h">1. The scene</h2>
<div class="row"><label for="scene">Scene</label><select id="scene"></select></div>
<div id="paste-box" hidden><label for="pasted">Your sentences, one per line</label><textarea id="pasted" rows="5"></textarea></div>
<div class="row"><button type="button" id="show">Show voices and costs</button>
<button type="button" id="refresh">Read OpenRouter's current prices (one request to openrouter.ai, no key sent)</button></div>
</section>
<p id="status" role="status" aria-live="polite"></p>
<section id="plan" aria-labelledby="plan-h" hidden><h2 id="plan-h">2. Choose a voice</h2>
<p>Prices marked unverified were reported by a reader and not read from the provider's own list by this program. A sample is the scene's first sentence; its button shows its price, and pressing it agrees to that price.</p>
<audio id="sample" controls preload="none" aria-label="Sample player"></audio>
<div class="scroll"><table><caption id="table-caption">Voices</caption>
<thead><tr><th scope="col">Choose</th><th scope="col">Voice</th><th scope="col">Model</th><th scope="col">Where the text goes</th><th scope="col">Characters sent</th><th scope="col">Price basis</th><th scope="col">Cost for this scene</th><th scope="col">Already made</th><th scope="col">Key</th><th scope="col">Sample</th></tr></thead>
<tbody id="rows"></tbody></table></div>
<details><summary>This Mac's voices in other languages (<span id="other-count">0</span>)</summary>
<div class="scroll"><table><caption>Other languages on this Mac</caption>
<thead><tr><th scope="col">Choose</th><th scope="col">Voice</th><th scope="col">Model</th><th scope="col">Where the text goes</th><th scope="col">Characters sent</th><th scope="col">Price basis</th><th scope="col">Cost for this scene</th><th scope="col">Already made</th><th scope="col">Key</th><th scope="col">Sample</th></tr></thead>
<tbody id="other-rows"></tbody></table></div></details>
<h2 id="make-h">3. Make it</h2>
<button type="button" id="make" class="primary" disabled>Make narration (choose a voice first)</button>
</section>
<section id="making" aria-labelledby="making-h" hidden><h2 id="making-h">Progress</h2>
<progress id="progress" value="0" max="1" aria-label="Sentences made"></progress>
<ol id="progress-list"></ol>
<div id="player"></div>
<section id="receipt" aria-labelledby="receipt-h" hidden><h2 id="receipt-h">Receipt</h2><dl id="receipt-list"></dl></section>
</section>
<p><a href="/">Back to choosing a voice</a></p>
</main><script type="module" src="/make/app.js"></script></body></html>`;
}

export const MAKE_CSS = `
:root { color-scheme: light dark; --fg: #111; --bg: #fff; --line: #8a8a8a; --accent: #0b4fa8; --warn: #7a2e00; }
@media (prefers-color-scheme: dark) { :root { --fg: #f2f2f2; --bg: #121212; --line: #777; --accent: #8cc4ff; --warn: #ffb37a; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, -apple-system, sans-serif; color: var(--fg); background: var(--bg); }
main { max-width: 80rem; margin: 0 auto; padding: 1rem; }
a { color: var(--accent); }
.skip { position: absolute; left: -999px; } .skip:focus { left: 1rem; top: 1rem; background: var(--bg); padding: .5rem; }
textarea, select, button { font: inherit; color: var(--fg); background: var(--bg); border: 2px solid var(--line); border-radius: 6px; min-height: 44px; }
textarea { width: 100%; padding: .5rem; display: block; }
button, select { min-width: 44px; padding: .4rem .8rem; cursor: pointer; }
button.primary { font-weight: 700; border-color: var(--accent); }
button[disabled] { cursor: not-allowed; opacity: .75; }
button[aria-busy="true"] { border-style: dashed; }
input[type="radio"] { width: 28px; height: 28px; margin: 8px; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.row { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; margin: .5rem 0; }
.lead { font-weight: 600; }
.warn { color: var(--warn); font-weight: 600; }
.scroll { overflow-x: auto; }
audio, progress { width: 100%; min-height: 44px; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0 1.5rem; }
caption { text-align: left; font-weight: 600; padding: .25rem 0; }
th, td { border-bottom: 1px solid var(--line); padding: .3rem .5rem; text-align: left; vertical-align: middle; }
summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
dt { font-weight: 600; } dd { margin: 0 0 .5rem 0; }
@media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; transition: none !important; animation: none !important; } }
`;

/** Bundles the page's script from make-client.ts and paj, from files on this Mac. */
export async function buildMakeScript(): Promise<string> {
  const result = await Bun.build({ entrypoints: [join(import.meta.dir, "make-client.ts")], target: "browser", format: "esm", minify: true, throw: false });
  if (!result.success) throw new Error("lara-rost: the make page does not build:\n" + result.logs.map(String).join("\n"));
  const entry = result.outputs.find((o) => o.kind === "entry-point");
  if (entry === undefined) throw new Error("lara-rost: the make page built nothing");
  return entry.text();
}

export interface MakePageOptions {
  readonly check: RequestCheck;
  /** The bundled script; buildMakeScript() at start. */
  readonly script: string;
}

/** Answers /make and its files; null for any other path. */
export function createMakePage(options: MakePageOptions): (request: Request) => Response | null {
  const reply = (body: BodyInit, type: string, status = 200) => new Response(body, { status, headers: { ...HEADERS, "Content-Type": type } });
  return (request) => {
    const path = new URL(request.url).pathname;
    if (path !== MAKE_PATH && !path.startsWith(MAKE_PATH + "/")) return null;
    if (!options.check.host(request.headers.get("host"))) return reply('{"error":"wrong host"}', "application/json", 421);
    if (request.method !== "GET" && request.method !== "HEAD") return reply('{"error":"method not allowed"}', "application/json", 405);
    if (path === MAKE_PATH || path === MAKE_PATH + "/") return reply(renderMakePage(), "text/html; charset=utf-8");
    if (path === "/make/app.js") return reply(options.script, "text/javascript; charset=utf-8");
    if (path === "/make/app.css") return reply(MAKE_CSS, "text/css; charset=utf-8");
    if (path === "/make/silence.wav") return reply(new Uint8Array(SILENT_WAV_BYTES), "audio/wav");
    return reply('{"error":"not found"}', "application/json", 404);
  };
}
