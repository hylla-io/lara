/** The chooser page, its script and its styles: built on the server, escaped, nothing loaded from elsewhere. */
import { accentName, LEAVES, modelName, priceWords, recommendedVoices, type VoiceGroup, type VoiceInfo, voiceLabel } from "./catalog.ts";
import { DOCK_CSS, dockHtml, markPlaying, wireDock } from "./dock.ts";
import { FAVICON_LINKS, houseBar } from "./house.ts";
import { BLOCKED } from "./sound.ts";
import { applyVoiceFilter, filterChips, filterCounts, filterKeys, FIRST_FILTER, MAX_RECOMMENDED, pinVoice, rowShown, showCounts, VOICE_LIST_CSS } from "./voice-filter.ts";
import type { VoiceChoice } from "./settings.ts";

export const SAMPLE_TEXT =
  "A point walks once round the unit circle. Its height above the axis is the sine of the angle. Traced beside the circle, that height draws the sine wave.";

export const MAX_SAMPLE_CHARS = 600;
export const SPEEDS: readonly number[] = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The row's price for one explainer, in words: "Free", "under a cent", "about $0.05". */
function priceShort(v: VoiceInfo): string {
  return escapeHtml(priceWords(v.usdPerExplainer));
}

/** A voice's name as a person reads it ("Heart", not "af_heart"); ids stay in data attributes only. */
export const voiceName = (v: Pick<VoiceInfo, "id">): string => voiceLabel(v.id);

/** A voice's model in words ("Kokoro", "Qwen3 TTS", "OpenAI", "Mac voice"). */
export const voiceModel = (v: Pick<VoiceInfo, "provider" | "model">): string => modelName(v.provider, v.model);

/** The small line under a voice's name: its accent in words, then its model, which a phone leaves out so nothing is cut. */
function meta(v: VoiceInfo): string {
  return `${escapeHtml(accentName(v.language))}<span class="v-model"> · ${escapeHtml(voiceModel(v))}</span>`;
}

const PLAY_GLYPH = "\u{25B6}\u{FE0E}";

function actions(v: VoiceInfo): string {
  const name = escapeHtml(voiceName(v));
  const id = escapeHtml(v.id);
  const model = escapeHtml(voiceModel(v));
  return `<button type="button" class="h-btn h-btn--quiet v-play" data-action="play" data-voice="${id}" data-name="${name}" data-model="${model}" aria-label="Play ${name}, ${model}"><span aria-hidden="true">${PLAY_GLYPH}</span></button><button type="button" class="h-btn" data-action="choose" data-voice="${id}" data-name="${name}">Choose<span class="h-sr"> ${name}, ${model}</span></button>`;
}

/** One voice, one compact row: name and accent left, price and buttons right. Hidden when the first chip leaves it out. */
function voiceRow(v: VoiceInfo, order: number, recommended: boolean): string {
  const filter = filterKeys(v.provider, v.language, recommended);
  const hidden = rowShown(filter, FIRST_FILTER) ? "" : " hidden";
  return `<li class="h-row v-row" data-voice="${escapeHtml(v.id)}" data-order="${order}" data-filter="${filter}"${hidden}><div class="v-main"><span class="v-name">${escapeHtml(voiceName(v))}</span><span class="v-meta">${meta(v)}</span></div><span class="v-price">${priceShort(v)}</span><div class="v-act">${actions(v)}</div></li>`;
}

/** Every voice that can speak now, once, recommended first; a voice whose key is missing is said once above the list, not shown. */
function orderedVoices(groups: readonly VoiceGroup[]): { voice: VoiceInfo; recommended: boolean }[] {
  const rec = recommendedVoices(groups).slice(0, MAX_RECOMMENDED).map((r) => r.voice);
  const recIds = new Set(rec.map((v) => v.id));
  return [...rec.map((voice) => ({ voice, recommended: true })), ...groups.flatMap((g) => g.voices).filter((v) => !recIds.has(v.id)).map((voice) => ({ voice, recommended: false }))].filter((x) => x.voice.available);
}

export function choiceText(choice: VoiceChoice | null, groups: readonly VoiceGroup[]): string {
  if (choice === null) return "No voice chosen yet.";
  const name = groups.flatMap((g) => g.voices).find((v) => v.id === choice.voice);
  const label = name === undefined ? voiceLabel(choice.voice) : `${voiceName(name)} (${voiceModel(name)})`;
  return `Chosen voice: ${label}, ${choice.speed === 1 ? "normal speed" : `speed ${choice.speed}`}.`;
}

/** The one plain line for voices that are off: which, and what turns them on. Empty when every voice can speak. */
export function offLine(groups: readonly VoiceGroup[]): string {
  const off = new Set(groups.filter((g) => g.provider !== "mac" && !g.available && g.voices.length > 0).map((g) => g.provider));
  if (off.has("openai") && off.has("openrouter")) return "Paid voices are off: they need an OpenAI or OpenRouter key on the Mac.";
  if (off.has("openai")) return "OpenAI voices are off: they need an OpenAI key on the Mac.";
  if (off.has("openrouter")) return "Kokoro and Qwen3 TTS voices are off: they need an OpenRouter key on the Mac.";
  return "";
}

/** Each model once, behind one disclosure: its price for an explainer and where the text goes. */
function aboutVoices(groups: readonly VoiceGroup[]): string {
  const seen = new Map<string, VoiceInfo>();
  for (const g of groups) for (const v of g.voices) if (!seen.has(voiceModel(v))) seen.set(voiceModel(v), v);
  if (seen.size === 0) return "";
  const rows = [...seen].map(([model, v]) => {
    const price = v.usdPerExplainer === 0 ? "Free" : `${priceWords(v.usdPerExplainer)} an explainer${v.priceKnown ? "" : " (an estimate)"}`;
    const ends = v.provider === "openai" ? " OpenAI ends these voices on 6 January 2027." : "";
    return `<dt>${escapeHtml(model)}</dt><dd>${escapeHtml(`${price}. ${LEAVES[v.provider]}${ends}`)}</dd>`;
  });
  return `<details class="h-details about"><summary>About these voices</summary><p class="h-hint">Prices are for a three-minute explainer.</p><dl class="h-dl">${rows.join("")}</dl></details>`;
}

export function renderPage(groups: readonly VoiceGroup[], choice: VoiceChoice | null): string {
  const yours = choice?.voice ?? null;
  const all = orderedVoices(groups);
  const rows = all.map((x, i) => ({ ...x, order: i }));
  const pinned = rows.filter((x) => x.voice.id === yours);
  const listed = rows.filter((x) => x.voice.id !== yours);
  const counts = filterCounts(listed.map((x) => filterKeys(x.voice.provider, x.voice.language, x.recommended)));
  const off = offLine(groups);
  const speeds = SPEEDS.map((s) => `<option value="${s}"${s === 1 ? " selected" : ""}>${s === 1 ? "1 (normal)" : String(s)}</option>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark">
<title>Choose a narration voice</title>${FAVICON_LINKS}<link rel="stylesheet" href="/house.css"><link rel="stylesheet" href="/app.css"></head>
<body class="h-app"><a class="h-skip" href="#voices">Skip to the voices</a>
${houseBar("choose")}
${dockHtml("player")}
<main class="h-page is-wide">
<h1 class="h-title">Choose a narration voice</h1>
<p class="h-lede">Play a voice, then choose the one Lära reads with.</p>
<div id="voices">
<section class="yours" aria-labelledby="current"><p id="current" class="h-hint choice" aria-live="polite">${escapeHtml(choiceText(choice, groups))}</p>
<ul class="h-rows v-list v-pin" id="pin">${pinned.map((x) => voiceRow(x.voice, x.order, x.recommended)).join("")}</ul></section>
<section class="h-section list" aria-labelledby="list-h"><h2 class="h-h2" id="list-h">Voices</h2>
${filterChips(counts)}
${off === "" ? "" : `<p class="h-hint off-line">${escapeHtml(off)}</p>`}
<ul class="h-rows v-list" id="list">${listed.map((x) => voiceRow(x.voice, x.order, x.recommended)).join("\n")}</ul></section>
</div>
${aboutVoices(groups)}
<details class="h-details sample"><summary>Sample text and speed</summary>
<div class="h-field"><label for="text">Sample text (at most ${MAX_SAMPLE_CHARS} characters)</label>
<textarea class="h-textarea" id="text" rows="3" maxlength="${MAX_SAMPLE_CHARS}">${escapeHtml(SAMPLE_TEXT)}</textarea></div>
<div class="h-inline"><button type="button" class="h-btn h-btn--quiet" id="reset">Use the unit circle sample</button>
<label class="h-label" for="speed">Speed</label><select class="h-select" id="speed">${speeds}</select></div>
</details>
</main><script src="/app.js"></script></body></html>`;
}

/** What only this page needs on top of the house style; served as /app.css, so the policy needs no inline style. */
/**
 * Both voice pages: the bar and the dock are opaque and above the list, so no row shows through them; the dock's
 * status keeps to one line, so the dock never grows over the page; Play is a round icon button; a phone leaves the
 * model out of a row's small line, so nothing is cut. house.css reads --ink-2, --ink-3 and --line-2 but names its tokens
 * --ink2, --ink3 and --line2 (the site's lara.css fills the gap there); these pages have no lara.css, so the names are
 * joined here. Unlayered, so it wins over the house layers.
 */
export const VOICES_FIX_CSS = `
:root, [data-palette] { --ink-2: var(--ink2); --ink-3: var(--ink3); --line-2: var(--line2); }
.h-app .h-bar { z-index: 30; background: var(--bg); -webkit-backdrop-filter: none; backdrop-filter: none; }
.h-app .dock { z-index: 29; height: var(--dock-h); min-height: 0; box-sizing: border-box; background: var(--bg); -webkit-backdrop-filter: none; backdrop-filter: none; }
.dock-in { height: 100%; padding-top: 0; padding-bottom: 0; }
.dock-name, .dock-status { line-height: 1.3; }
.dock-status { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
.dock-status::before { display: inline-block; vertical-align: -2px; margin-right: 6px; }
.dock-status[data-tone="warn"]::before { display: inline-grid; }
.dock-status:not([data-tone])::before { display: none; }
.dock:has(#dock-toggle:disabled) .dock-name { color: var(--ink-3); font-weight: 450; }
.dock-toggle:disabled { display: none; }
.v-play { width: 44px; min-width: 44px; padding: 0 !important; border-radius: 50%; }
.v-play span { font-size: 15px; line-height: 1; }
.v-price { white-space: nowrap; }
@media (max-width: 599px) { .v-model { display: none; } .v-pin .v-model { display: inline; } }
`;

export const PAGE_CSS = `
.choice { margin: 20px 0 0; }
.v-pin:empty { display: none; }
.v-pin [data-action="choose"] { display: none; }
.list { margin-top: 24px; }
.off-line { margin-top: 12px; }
.about, .sample { margin-top: 24px; }
.about .h-hint { margin: 4px 10px 8px; }
.about .h-dl { margin: 0 10px; }
.sample .h-field { margin-top: 8px; }
.sample .h-inline { margin-top: 10px; }
${VOICE_LIST_CSS}
${DOCK_CSS}
${VOICES_FIX_CSS}`;

/** The page's behaviour. Plain browser script, sent as text; it reaches only this server. */
export const PAGE_JS = `
"use strict";
(function () {
  ${applyVoiceFilter.toString()}
  ${showCounts.toString()}
  ${pinVoice.toString()}
  ${wireDock.toString()}
  ${markPlaying.toString()}
  var BLOCKED = ${JSON.stringify(BLOCKED)};
  var text = document.getElementById("text");
  var speed = document.getElementById("speed");
  var player = document.getElementById("player");
  var status = document.getElementById("status");
  var current = document.getElementById("current");
  var voices = document.getElementById("voices");
  var pin = document.getElementById("pin");
  var list = document.getElementById("list");
  var filterKey = ${JSON.stringify(FIRST_FILTER)};
  var sample = text.value;
  var made = new Map();
  function say(message, tone) { status.textContent = message; if (tone) status.setAttribute("data-tone", tone); else status.removeAttribute("data-tone"); }
  wireDock(player, document.getElementById("dock-toggle"), document.getElementById("dock-bar"), function () { say(BLOCKED, "warn"); });
  // The made clip now on the player (null while the silent clip is), so its events tell the truth about it.
  var want = null;
  var press = 0;
  var reported = -1;
  function onWanted() { return want !== null && String(player.src).slice(-want.url.length) === want.url; }
  function failed() {
    if (want === null || reported === want.press) return;
    var w = want;
    reported = w.press;
    var media = player.error ? " (media error " + player.error.code + ")" : "";
    fetch(w.url, { method: "HEAD" }).then(function (r) { return r.status; }, function () { return null; }).then(function (http) {
      if (want !== w) return;
      if (http === null) say("The clip could not be loaded: the server did not answer" + media + ".", "danger");
      else if (http >= 200 && http < 300) say("The clip could not be loaded: the server sent it (HTTP " + http + ") but this browser could not play it" + media + ".", "danger");
      else say("The clip could not be loaded: HTTP " + http + ".", "danger");
    });
  }
  player.addEventListener("playing", function () { if (onWanted()) say("Playing " + want.name + ".", "ok"); });
  player.addEventListener("error", function () { if (onWanted()) failed(); });
  player.addEventListener("stalled", function () { if (onWanted()) say("The clip is slow to arrive; still waiting for it.", "busy"); });
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("Error " + r.status)); return j; }); });
  }
  document.getElementById("reset").addEventListener("click", function () { text.value = sample; });
  voices.addEventListener("click", function (event) {
    var target = event.target instanceof Element ? event.target : null;
    var chip = target ? target.closest("button[data-filter-key]") : null;
    if (chip) {
      var chips = voices.querySelectorAll("button[data-filter-key]");
      for (var c = 0; c < chips.length; c += 1) chips[c].setAttribute("aria-pressed", chips[c] === chip ? "true" : "false");
      filterKey = chip.getAttribute("data-filter-key");
      // Hides rows only: the scroll position, the player and focus stay as they are. The pinned voice is never hidden.
      applyVoiceFilter(list, filterKey);
      return;
    }
    var button = target ? target.closest("button[data-action]") : null;
    if (!button || button.disabled) return;
    var voice = button.getAttribute("data-voice");
    var name = button.getAttribute("data-name");
    var s = Number(speed.value);
    if (button.getAttribute("data-action") === "choose") {
      post("/api/choose", { voice: voice, speed: s }).then(function (j) {
        current.textContent = j.message;
        current.setAttribute("data-tone", "ok");
        // The chosen voice's row moves to the top; the one there before goes back to its place in the list.
        pinVoice(pin, list, voice);
        applyVoiceFilter(list, filterKey);
        showCounts(voices, list);
      }).catch(function (e) { say("Could not choose " + name + ": " + e.message, "danger"); });
      return;
    }
    var t = text.value.trim();
    if (!t) { say("Type some text first (under Sample text and speed).", "warn"); return; }
    var key = voice + "|" + s + "|" + t;
    // iOS plays sound only from a play() made inside the tap: start the element on same-origin silence now, before
    // any request, then give the same element the clip when it comes and play it again. The one player in the dock
    // stops the voice before and plays this one. Nothing here scrolls or moves focus: the pressed button keeps it.
    press += 1;
    var mine = press;
    want = null;
    player.src = "/silence.wav";
    try { var p = player.play(); if (p) p.catch(function () {}); } catch (e) {}
    markPlaying(document, voice, name, button.getAttribute("data-model") || "");
    var play = function (url) {
      if (mine !== press) return;
      want = { url: url, name: name, press: mine };
      player.src = url;
      var p2;
      try { p2 = player.play(); } catch (e) { p2 = Promise.reject(e); }
      if (p2) p2.catch(function (e) {
        if (mine !== press) return;
        if (e && e.name === "NotAllowedError") say(BLOCKED, "warn");
        else if (!e || e.name !== "AbortError") failed();
      });
    };
    if (made.has(key)) { play(made.get(key)); return; }
    button.setAttribute("aria-busy", "true");
    say("Making a sample with " + name + "...", "busy");
    post("/api/sample", { voice: voice, text: t, speed: s })
      .then(function (j) { made.set(key, j.audio); play(j.audio); })
      .catch(function (e) { if (mine === press) say("No sample from " + name + ": " + e.message, "danger"); })
      .finally(function () { button.removeAttribute("aria-busy"); });
  });
})();
`;
