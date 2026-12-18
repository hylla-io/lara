/** The chooser page, its script and its styles: built on the server, escaped, nothing loaded from elsewhere. */
import { recommendedVoices, type Recommended, type VoiceGroup, type VoiceInfo } from "./catalog.ts";
import type { VoiceChoice } from "./settings.ts";

export const SAMPLE_TEXT =
  "A point walks once round the unit circle. Its height above the axis is the sine of the angle. Traced beside the circle, that height draws the sine wave.";

export const MAX_SAMPLE_CHARS = 600;
export const SPEEDS: readonly number[] = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function priceText(v: VoiceInfo): string {
  if (v.usdPerExplainer === 0) return "Free";
  const usd = `$${v.usdPerExplainer.toFixed(3)}`;
  return v.priceKnown ? usd : `about ${usd} (a cautious estimate; billed by tokens)`;
}

function row(v: VoiceInfo): string {
  return `<tr>
<th scope="row">${escapeHtml(v.name)}</th><td>${escapeHtml(v.language)}</td><td>${escapeHtml(v.modelLabel)}</td><td>${escapeHtml(priceText(v))}</td>
<td class="acts">${actions(v)}</td>
</tr>`;
}

function actions(v: VoiceInfo): string {
  const name = escapeHtml(v.name);
  const id = escapeHtml(v.id);
  const off = v.available ? "" : " disabled";
  return `<button type="button" data-action="play" data-voice="${id}" data-name="${name}"${off}>Play<span class="sr"> ${name}, ${escapeHtml(v.modelLabel)}</span></button>
<button type="button" data-action="choose" data-voice="${id}" data-name="${name}"${off}>Choose this voice<span class="sr">: ${name}, ${escapeHtml(v.modelLabel)}</span></button>`;
}

function recommendedRow(r: Recommended): string {
  const v = r.voice;
  const unavailable = v.available ? "" : " (needs a key; see its group below)";
  return `<tr>
<th scope="row">${escapeHtml(v.name)}</th><td>${escapeHtml(v.modelLabel)}</td><td>${escapeHtml(priceText(v))}</td><td>${escapeHtml(r.leaves)}</td><td>${escapeHtml(r.note + unavailable)}</td>
<td class="acts">${actions(v)}</td>
</tr>`;
}

/** The voices the reader ranked first, each with its price and where its text goes. */
function recommendedSection(groups: readonly VoiceGroup[]): string {
  const list = recommendedVoices(groups);
  if (list.length === 0) return "";
  return `<section aria-labelledby="rec-h"><h2 id="rec-h">Recommended voices</h2>
<p>Ranked first by the reader. Prices are for one three-minute explainer, about 2,700 characters.</p>
<table><caption>Recommended voices (${list.length})</caption>
<thead><tr><th scope="col">Voice</th><th scope="col">Model</th><th scope="col">Price per three-minute explainer</th><th scope="col">What leaves the Mac</th><th scope="col">Note</th><th scope="col">Actions</th></tr></thead>
<tbody>${list.map(recommendedRow).join("\n")}</tbody></table></section>`;
}

function table(voices: readonly VoiceInfo[], caption: string): string {
  return `<table><caption>${escapeHtml(caption)}</caption>
<thead><tr><th scope="col">Voice</th><th scope="col">Language</th><th scope="col">Model</th><th scope="col">Price per three-minute explainer</th><th scope="col">Actions</th></tr></thead>
<tbody>${voices.map(row).join("\n")}</tbody></table>`;
}

function group(g: VoiceGroup, index: number): string {
  const heading = `group-${index}`;
  const missing =
    g.missingKey === null
      ? ""
      : `<p class="warn">Unavailable: set the environment variable <code>${escapeHtml(g.missingKey)}</code> and start the chooser again.</p>`;
  let body: string;
  if (g.provider === "mac") {
    const english = g.voices.filter((v) => v.language.startsWith("en_"));
    const other = g.voices.filter((v) => !v.language.startsWith("en_"));
    body =
      table(english, `English voices on this Mac (${english.length})`) +
      (other.length === 0
        ? ""
        : `<details><summary>Voices in other languages (${other.length})</summary>${table(other, "Other languages on this Mac")}</details>`);
  } else {
    body = table(g.voices, `${g.title} voices (${g.voices.length})`);
  }
  return `<section aria-labelledby="${heading}"><h2 id="${heading}">${escapeHtml(g.title)}</h2><p>${escapeHtml(g.where)}</p>${missing}${body}</section>`;
}

export function choiceText(choice: VoiceChoice | null, groups: readonly VoiceGroup[]): string {
  if (choice === null) return "No voice chosen yet.";
  const name = groups.flatMap((g) => g.voices).find((v) => v.id === choice.voice);
  const label = name === undefined ? choice.voice : `${name.name} (${name.modelLabel})`;
  return `Chosen voice: ${label}, speed ${choice.speed}.`;
}

export function renderPage(groups: readonly VoiceGroup[], choice: VoiceChoice | null): string {
  const speeds = SPEEDS.map((s) => `<option value="${s}"${s === 1 ? " selected" : ""}>${s === 1 ? "1 (normal)" : String(s)}</option>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Choose a narration voice</title><link rel="stylesheet" href="/app.css"></head>
<body><a class="skip" href="#voices">Skip to the voices</a><main>
<h1>Choose a narration voice</h1>
<p id="current" aria-live="polite">${escapeHtml(choiceText(choice, groups))}</p>
<section aria-labelledby="sample-h"><h2 id="sample-h">What the voice reads</h2>
<label for="text">Sample text (at most ${MAX_SAMPLE_CHARS} characters)</label>
<textarea id="text" rows="4" maxlength="${MAX_SAMPLE_CHARS}">${escapeHtml(SAMPLE_TEXT)}</textarea>
<div class="row"><button type="button" id="reset">Use the unit circle sample</button>
<label for="speed">Speed</label><select id="speed">${speeds}</select></div>
<p>The first press of Play makes the sample and keeps it; later presses play the kept copy. Paid voices stop at a spending cap.</p>
<audio id="player" controls preload="none" aria-label="Sample player"></audio>
<p id="status" role="status" aria-live="polite"></p>
</section>
<div id="voices">${recommendedSection(groups)}${groups.map(group).join("\n")}</div>
</main><script src="/app.js"></script></body></html>`;
}

export const PAGE_CSS = `
:root { color-scheme: light dark; --fg: #111; --bg: #fff; --muted: #3d3d3d; --line: #8a8a8a; --accent: #0b4fa8; --warn: #7a2e00; }
@media (prefers-color-scheme: dark) { :root { --fg: #f2f2f2; --bg: #121212; --muted: #cfcfcf; --line: #777; --accent: #8cc4ff; --warn: #ffb37a; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, -apple-system, sans-serif; color: var(--fg); background: var(--bg); }
main { max-width: 72rem; margin: 0 auto; padding: 1rem; }
.skip { position: absolute; left: -999px; } .skip:focus { left: 1rem; top: 1rem; background: var(--bg); padding: .5rem; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
textarea, select, button { font: inherit; color: var(--fg); background: var(--bg); border: 2px solid var(--line); border-radius: 6px; min-height: 44px; }
textarea { width: 100%; padding: .5rem; display: block; }
button, select { min-width: 44px; padding: .4rem .8rem; cursor: pointer; }
button[disabled] { cursor: not-allowed; opacity: .75; }
button[aria-busy="true"] { border-style: dashed; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.row { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; margin: .5rem 0; }
audio { width: 100%; min-height: 44px; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0 1.5rem; }
caption { text-align: left; font-weight: 600; padding: .25rem 0; }
th, td { border-bottom: 1px solid var(--line); padding: .3rem .5rem; text-align: left; vertical-align: middle; }
.acts { display: flex; flex-wrap: wrap; gap: .5rem; }
.warn { color: var(--warn); font-weight: 600; }
summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
`;

/** The page's behaviour. Plain browser script, sent as text; it reaches only this server. */
export const PAGE_JS = `
"use strict";
(function () {
  var text = document.getElementById("text");
  var speed = document.getElementById("speed");
  var player = document.getElementById("player");
  var status = document.getElementById("status");
  var current = document.getElementById("current");
  var sample = text.value;
  var made = new Map();
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  function say(message) { status.textContent = message; }
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("Error " + r.status)); return j; }); });
  }
  document.getElementById("reset").addEventListener("click", function () { text.value = sample; text.focus(); });
  document.getElementById("voices").addEventListener("click", function (event) {
    var button = event.target instanceof Element ? event.target.closest("button[data-action]") : null;
    if (!button || button.disabled) return;
    var voice = button.getAttribute("data-voice");
    var name = button.getAttribute("data-name");
    var s = Number(speed.value);
    if (button.getAttribute("data-action") === "choose") {
      post("/api/choose", { voice: voice, speed: s }).then(function (j) { current.textContent = j.message; say(j.message); })
        .catch(function (e) { say("Could not choose " + name + ": " + e.message); });
      return;
    }
    var t = text.value.trim();
    if (!t) { say("Type some text first."); text.focus(); return; }
    var key = voice + "|" + s + "|" + t;
    var play = function (url) {
      player.src = url;
      // Bring the player into view without sliding when the reader asked for less motion.
      player.scrollIntoView({ block: "nearest", behavior: reduce.matches ? "auto" : "smooth" });
      player.play().then(function () { say("Playing " + name + "."); }, function () { say(name + " is ready: press play on the sample player."); });
    };
    if (made.has(key)) { play(made.get(key)); return; }
    button.setAttribute("aria-busy", "true");
    say("Making a sample with " + name + "...");
    post("/api/sample", { voice: voice, text: t, speed: s })
      .then(function (j) { made.set(key, j.audio); play(j.audio); })
      .catch(function (e) { say("No sample from " + name + ": " + e.message); })
      .finally(function () { button.removeAttribute("aria-busy"); });
  });
})();
`;
