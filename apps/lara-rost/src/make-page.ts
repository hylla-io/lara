/**
 * The "Make narration" page: its HTML, styles and script bundle (built from make-client.ts at start, from files on
 * this Mac; nothing is loaded from the internet), and a handler for its own paths under /make.
 */
import { SILENT_WAV_BYTES } from "@hylla-io/paj";
import { join } from "node:path";
import { DOCK_CSS, dockHtml } from "./dock.ts";
import { FAVICON_LINKS, HOUSE_CSS, houseBar } from "./house.ts";
import { VOICES_FIX_CSS } from "./page.ts";
import { filterChips, VOICE_LIST_CSS } from "./voice-filter.ts";
import type { RequestCheck } from "./narration-api.ts";

export const MAKE_PATH = "/make";

/** media from this server only; paj's player writes its own style element, so styles may be inline. */
export const MAKE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Content-Security-Policy": MAKE_CSP };

export function renderMakePage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark">
<title>Make narration</title>${FAVICON_LINKS}<link rel="stylesheet" href="/make/house.css"><link rel="stylesheet" href="/make/app.css"></head>
<body class="h-app"><a class="h-skip" href="#main">Skip to the page</a>
${houseBar("make")}
${dockHtml("sample")}
<main id="main" class="h-page is-wide">
<h1 class="h-title">Make narration</h1>
<p class="h-lede">Pick a scene and a voice, and see the cost before anything is made.</p>
<p id="keys" class="h-hint keys" hidden></p>
<section class="h-card step" aria-labelledby="scene-h"><h2 class="h-h2" id="scene-h"><span class="step-n" aria-hidden="true">1</span>The scene</h2>
<div class="h-inline"><label class="h-label" for="scene">Scene</label><select class="h-select" id="scene"></select></div>
<div id="paste-box" class="h-field paste" hidden><label for="pasted">Your sentences, one per line</label><textarea class="h-textarea" id="pasted" rows="5"></textarea>
<div class="h-btn-row step-actions"><button type="button" class="h-btn" id="show">Price these sentences</button></div></div>
</section>
<section id="plan" class="h-card step" aria-labelledby="plan-h" hidden><h2 class="h-h2" id="plan-h"><span class="step-n" aria-hidden="true">2</span>Voice</h2>
<p class="h-hint" id="plan-sum"></p>
<ul class="h-rows v-list v-pin" id="pin" aria-label="The voice to make with"></ul>
<button type="button" id="make" class="h-btn h-btn--primary h-btn--lg primary" disabled>Choose a voice below</button>
<p id="note" class="h-status page-note" role="status" aria-live="polite"></p>
<details class="h-details others" id="others"><summary>Other voices</summary>
${filterChips(null)}
<ul class="h-rows v-list" id="rows" aria-label="Other voices"></ul>
</details>
<details class="h-details about" id="about"><summary>About these prices</summary>
<p class="h-hint" id="plan-where"></p>
<p class="refresh-line"><button type="button" class="h-btn h-btn--quiet" id="refresh">Refresh prices<span class="h-sr"> from openrouter.ai; no key is sent</span></button></p>
</details>
</section>
<section id="making" class="step" aria-labelledby="making-h" hidden><h2 class="h-h2" id="making-h">Progress</h2>
<progress id="progress" class="h-progress" value="0" max="1" aria-label="Sentences made"></progress>
<ol id="progress-list" class="h-rows progress-list"></ol>
<figure class="h-stage player-frame" aria-label="The scene with the narration just made"><div id="player" class="h-stage-body is-bare"></div></figure>
<details id="receipt" class="h-details receipt" hidden><summary id="receipt-h">Receipt</summary><dl id="receipt-list" class="h-dl"></dl></details>
</section>
</main><script type="module" src="/make/app.js"></script></body></html>`;
}

/** What only this page needs on top of the house style; served as /make/app.css. */
export const MAKE_CSS = `
.keys { margin-top: 16px; }
.step { margin-top: 20px; }
.step .h-h2 { display: flex; align-items: center; gap: 12px; }
.step-n { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--sunk); color: var(--ink-2); font: 650 13px/1 var(--sans); flex: none; }
.step-actions, .paste { margin-top: 14px; }
.refresh-line { margin: 8px 0 0; }
.about .h-hint { margin: 4px 10px 0; }
#plan-sum { margin-top: 6px; }
.v-pin:empty { display: none; }
.v-pin [data-action="use"] { display: none; }
.primary { margin-top: 14px; max-width: 100%; }
.page-note { margin-top: 8px; }
.page-note:empty { display: none; }
.others { margin-top: 12px; }
.no-prices .v-price { display: none; }
#making { margin-top: 24px; }
.progress-list { margin-top: 12px; }
.progress-list li { display: flex; align-items: center; min-height: 44px; padding: 0 10px; font-variant-numeric: tabular-nums; color: var(--ink-2); }
.player-frame { margin-top: 18px; }
.receipt { margin-top: 12px; }
.receipt .h-dl { margin: 4px 10px 0; }
${VOICE_LIST_CSS}
${DOCK_CSS}
${VOICES_FIX_CSS}`;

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
    if (path === "/make/house.css") return reply(HOUSE_CSS, "text/css; charset=utf-8");
    if (path === "/make/silence.wav") return reply(new Uint8Array(SILENT_WAV_BYTES), "audio/wav");
    return reply('{"error":"not found"}', "application/json", 404);
  };
}
