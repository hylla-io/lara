/** The chooser page, its script and its styles: built on the server, escaped, nothing loaded from elsewhere. */
import { recommendedVoices, type Recommended, type VoiceGroup, type VoiceInfo } from "./catalog.ts";
import { houseBar } from "./house.ts";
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

/** The price cell: the figure, right-aligned in tabular numerals, and a quiet note when it is an estimate. */
function priceCell(v: VoiceInfo): string {
  if (v.usdPerExplainer === 0 || v.priceKnown) return `<td class="num">${escapeHtml(priceText(v))}</td>`;
  return `<td class="num">about $${v.usdPerExplainer.toFixed(3)}<span class="price-note">a cautious estimate; billed by tokens</span></td>`;
}

function row(v: VoiceInfo): string {
  return `<tr>
<th scope="row">${escapeHtml(v.name)}</th><td>${escapeHtml(v.language)}</td><td>${escapeHtml(v.modelLabel)}</td>${priceCell(v)}
<td class="is-act">${actions(v)}</td>
</tr>`;
}

function actions(v: VoiceInfo): string {
  const name = escapeHtml(v.name);
  const id = escapeHtml(v.id);
  const off = v.available ? "" : " disabled";
  return `<button type="button" class="h-btn h-btn--quiet" data-action="play" data-voice="${id}" data-name="${name}"${off}>Play<span class="h-sr"> ${name}, ${escapeHtml(v.modelLabel)}</span></button>
<button type="button" class="h-btn" data-action="choose" data-voice="${id}" data-name="${name}"${off}>Choose<span class="h-sr"> this voice: ${name}, ${escapeHtml(v.modelLabel)}</span></button>`;
}

function recommendedRow(r: Recommended): string {
  const v = r.voice;
  const unavailable = v.available ? "" : " (needs a key; see its group below)";
  return `<tr>
<th scope="row">${escapeHtml(v.name)}</th><td>${escapeHtml(v.modelLabel)}</td>${priceCell(v)}<td class="is-quiet">${escapeHtml(r.leaves)}</td><td class="is-quiet">${escapeHtml(r.note + unavailable)}</td>
<td class="is-act">${actions(v)}</td>
</tr>`;
}

const PRICE_HEAD = `<th scope="col" class="num">Price per three-minute explainer</th>`;

/** The voices the reader ranked first, each with its price and where its text goes. */
function recommendedSection(groups: readonly VoiceGroup[]): string {
  const list = recommendedVoices(groups);
  if (list.length === 0) return "";
  return `<section class="h-section" aria-labelledby="rec-h"><h2 class="h-h2" id="rec-h">Recommended voices</h2>
<p class="h-muted">Ranked first by the reader. Prices are for one three-minute explainer, about 2,700 characters.</p>
<div class="h-table"><table><caption>Recommended voices (${list.length})</caption>
<thead><tr><th scope="col">Voice</th><th scope="col">Model</th>${PRICE_HEAD}<th scope="col">What leaves the Mac</th><th scope="col">Note</th><th scope="col" class="is-act">Actions</th></tr></thead>
<tbody>${list.map(recommendedRow).join("\n")}</tbody></table></div></section>`;
}

function table(voices: readonly VoiceInfo[], caption: string): string {
  return `<div class="h-table"><table><caption>${escapeHtml(caption)}</caption>
<thead><tr><th scope="col">Voice</th><th scope="col">Language</th><th scope="col">Model</th>${PRICE_HEAD}<th scope="col" class="is-act">Actions</th></tr></thead>
<tbody>${voices.map(row).join("\n")}</tbody></table></div>`;
}

function group(g: VoiceGroup, index: number): string {
  const heading = `group-${index}`;
  const missing =
    g.missingKey === null
      ? ""
      : `<p class="h-callout is-warn"><span class="h-callout-k">! Unavailable</span>Set the environment variable <code>${escapeHtml(g.missingKey)}</code> and start the chooser again.</p>`;
  let body: string;
  if (g.provider === "mac") {
    const english = g.voices.filter((v) => v.language.startsWith("en_"));
    const other = g.voices.filter((v) => !v.language.startsWith("en_"));
    body =
      table(english, `English voices on this Mac (${english.length})`) +
      (other.length === 0
        ? ""
        : `<details class="h-details"><summary>Voices in other languages (${other.length})</summary>${table(other, "Other languages on this Mac")}</details>`);
  } else {
    body = table(g.voices, `${g.title} voices (${g.voices.length})`);
  }
  return `<section class="h-section" aria-labelledby="${heading}"><h2 class="h-h2" id="${heading}">${escapeHtml(g.title)}</h2><p class="h-muted">${escapeHtml(g.where)}</p>${missing}${body}</section>`;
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
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark">
<title>Choose a narration voice</title><link rel="stylesheet" href="/house.css"><link rel="stylesheet" href="/app.css"></head>
<body class="h-app"><a class="h-skip" href="#voices">Skip to the voices</a>
${houseBar("choose")}
<main class="h-page is-wide">
<p class="h-eyebrow">Narration</p>
<h1 class="h-title">Choose a narration voice</h1>
<p class="h-lede">Hear each voice read the same sentences, then choose the one Lära narrates with. <a href="/make">Make narration for a scene, with its cost shown first</a>.</p>
<p id="current" class="h-status is-bar choice" aria-live="polite">${escapeHtml(choiceText(choice, groups))}</p>
<section class="h-card sample" aria-labelledby="sample-h"><h2 class="h-h2" id="sample-h">What the voice reads</h2>
<div class="h-field"><label for="text">Sample text (at most ${MAX_SAMPLE_CHARS} characters)</label>
<textarea class="h-textarea" id="text" rows="3" maxlength="${MAX_SAMPLE_CHARS}">${escapeHtml(SAMPLE_TEXT)}</textarea></div>
<div class="h-inline"><button type="button" class="h-btn h-btn--quiet" id="reset">Use the unit circle sample</button>
<label class="h-label" for="speed">Speed</label><select class="h-select" id="speed">${speeds}</select></div>
<p class="h-hint">The first press of Play makes the sample and keeps it; later presses play the kept copy. Paid voices stop at a spending cap.</p>
<figure class="h-stage player"><div class="h-stage-body is-bare"><audio id="player" controls preload="none" aria-label="Sample player"></audio></div></figure>
<p id="status" class="h-status" role="status" aria-live="polite"></p>
</section>
<div id="voices">${recommendedSection(groups)}${groups.map(group).join("\n")}</div>
</main><script src="/app.js"></script></body></html>`;
}

/** What only this page needs on top of the house style. */
export const PAGE_CSS = `
.choice { margin: 24px 0 0; }
.sample { margin-top: 20px; }
.sample .h-field { margin-top: 12px; }
.sample .h-hint { margin-top: 10px; }
.player { margin-top: 14px; padding: 10px; }
.player audio { display: block; width: 100%; min-height: 44px; }
#status { margin-top: 12px; }
.h-table { margin-top: 12px; }
.h-table td.num { white-space: normal; min-width: 7.5em; }
.price-note { display: block; font-size: 12px; color: var(--ink-3); }
.h-details { margin-top: 8px; }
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
  function say(message, tone) { status.textContent = message; if (tone) status.setAttribute("data-tone", tone); else status.removeAttribute("data-tone"); }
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
      post("/api/choose", { voice: voice, speed: s }).then(function (j) { current.textContent = j.message; current.setAttribute("data-tone", "ok"); say(j.message, "ok"); })
        .catch(function (e) { say("Could not choose " + name + ": " + e.message, "danger"); });
      return;
    }
    var t = text.value.trim();
    if (!t) { say("Type some text first.", "warn"); text.focus(); return; }
    var key = voice + "|" + s + "|" + t;
    var play = function (url) {
      player.src = url;
      // Bring the player into view without sliding when the reader asked for less motion.
      player.scrollIntoView({ block: "nearest", behavior: reduce.matches ? "auto" : "smooth" });
      player.play().then(function () { say("Playing " + name + ".", "ok"); }, function () { say(name + " is ready: press play on the sample player.", "ok"); });
    };
    if (made.has(key)) { play(made.get(key)); return; }
    button.setAttribute("aria-busy", "true");
    say("Making a sample with " + name + "...", "busy");
    post("/api/sample", { voice: voice, text: t, speed: s })
      .then(function (j) { made.set(key, j.audio); play(j.audio); })
      .catch(function (e) { say("No sample from " + name + ": " + e.message, "danger"); })
      .finally(function () { button.removeAttribute("aria-busy"); });
  });
})();
`;
