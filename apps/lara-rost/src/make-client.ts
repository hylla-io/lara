/**
 * The "Make narration" page's script, bundled for the browser at server start. It talks only to this server's
 * /api routes, shows every voice with its cost for this scene and where the text goes, makes the narration only
 * with the estimate on the button the person pressed, and plays the scene with paj's player and the made audio.
 */
import { createAutoNarrator, mountPlayer, withNarration, type MountedPlayer, type NarrationResult, type Scene } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { markPlaying, wireDock } from "./dock.ts";
import { BLOCKED, createTapPlayer } from "./sound.ts";
import { applyVoiceFilter, filterKeys, FIRST_FILTER, pinVoice, showCounts } from "./voice-filter.ts";

interface Row {
  voice: string;
  provider: string;
  model: string | null;
  modelLabel: string;
  voiceName: string;
  language: string;
  where: string;
  characters: number;
  price: { usdPerMillionChars: number; source: string; reported: string; unverified: boolean; note: string } | null;
  estimateUsd: number;
  cachedSentences: number;
  keyVariable: string | null;
  keySet: boolean;
  available: boolean;
  free: boolean;
}
interface Plan { sentences: string[]; spoken: string[]; characters: number; rows: Row[] }
interface Voices {
  keys: { variable: string; set: boolean }[];
  spentTodayUsd: number;
  capUsd: number;
  scenes: { index: number; title: string; sentences: string[] }[];
  chosen: string | null;
  recommended: string[];
}
interface Job {
  state: "making" | "done" | "failed";
  total: number;
  progress: { sentence: number; fromCache: boolean; seconds: number }[];
  made?: { narration: NarrationResult; receipt: Record<string, unknown> };
  error?: string;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const usd = (n: number): string => "$" + n.toFixed(4);
/** A price as short as it stays exact to the tenth of a cent: $0.0110 is "$0.011", $0.0022 stays. */
const money = (n: number): string => "$" + n.toFixed(4).replace(/(\.\d{3})0$/, "$1");
/** The status line: words always, and a tone the page shows as a glyph (busy, ok, warn, danger). */
const say = (text: string, tone?: "busy" | "ok" | "warn" | "danger"): void => {
  const s = $("status");
  s.textContent = text;
  if (tone === undefined) s.removeAttribute("data-tone");
  else s.setAttribute("data-tone", tone);
};

async function call<T>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, init);
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw Object.assign(new Error(j.error ?? "Error " + r.status), { body: j });
  return j;
}

let voices: Voices | null = null;
let current: Plan | null = null;
let chosen: Row | null = null;
let mounted: MountedPlayer | null = null;
/** Each voice's price for the sample (the scene's first sentence), shown on its sample button. */
let samplePrices = new Map<string, Row>();
/** Same-origin silence that unlocks sound inside a tap; served by the chooser and by lara-server, ranges honoured. */
const SILENCE = "/silence.wav";
const sampleAudio = $("sample") as HTMLAudioElement;
const samplePlayer = createTapPlayer(sampleAudio, { silentSrc: SILENCE, say });
// The dock's play or pause button plays the same element inside its own tap, so a refused clip plays from there.
wireDock(sampleAudio, $<HTMLButtonElement>("dock-toggle"), $("dock-bar"), () => say(BLOCKED, "warn"));
/** The voice on the dock now, so a re-priced list marks its row again; and the filter chip that is on. */
let playing: { voice: string; name: string; model: string } | null = null;
let filterKey: string = FIRST_FILTER;
const sampleText = (): string => (current?.sentences[0] ?? "").slice(0, 300);

function sceneChoice(): { scene?: number; sentences?: string[] } {
  const v = ($("scene") as HTMLSelectElement).value;
  if (v === "paste") {
    const lines = ($("pasted") as HTMLTextAreaElement).value.split("\n").map((s) => s.trim()).filter((s) => s !== "");
    return { sentences: lines };
  }
  return { scene: Number(v) };
}

async function loadVoices(): Promise<void> {
  voices = await call<Voices>("/api/voices");
  const spent = " Spent today " + usd(voices.spentTodayUsd) + " of the $" + voices.capUsd.toFixed(2) + " daily cap.";
  const none = voices.keys.every((k) => !k.set);
  $("keys").textContent = none
    ? "No paid voice key is set, so only this Mac's voices work." + spent
    : "Keys: " + voices.keys.map((k) => k.variable + (k.set ? " is set" : " is not set")).join("; ") + "." + spent;
  const select = $("scene") as HTMLSelectElement;
  if (select.options.length === 0) {
    for (const s of voices.scenes) select.add(new Option(s.index + 1 + ". " + s.title, String(s.index)));
    select.add(new Option("Paste my own sentences", "paste"));
  }
}

/** The small line under a voice's name: language, model, and the sample's price or the key it lacks. */
function metaText(r: Row): string {
  const parts = [r.language, r.modelLabel];
  const s = samplePrices.get(r.voice);
  if (!r.available && r.keyVariable !== null) parts.push("needs " + r.keyVariable);
  else if (!r.free && s !== undefined) parts.push("sample " + money(s.estimateUsd));
  // The id, last and small: the name above is the one a person reads.
  if (!r.free) parts.push(r.voice);
  return parts.join(" · ");
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== "") e.className = className;
  if (text !== "") e.textContent = text;
  return e;
}

/** One voice, one compact row: name and details left, the scene's cost and the buttons right. */
function voiceRow(r: Row, order: number, recommended: boolean): HTMLLIElement {
  const li = el("li", "h-row v-row");
  li.dataset.voice = r.voice;
  li.dataset.order = String(order);
  li.dataset.filter = filterKeys(r.provider, r.language, recommended);
  const main = el("div", "v-main");
  main.append(el("span", "v-name", r.voiceName), el("span", "v-meta", metaText(r)));
  const price = el("span", "v-price", r.free ? "Free" : (r.price?.unverified ? "~" : "") + money(r.estimateUsd));
  if (r.price?.unverified) price.append(el("span", "h-sr", " (a price reported by a reader, not checked)"));
  const act = el("div", "v-act");
  const s = samplePrices.get(r.voice);
  const samplePrice = r.free ? " (free)" : s === undefined ? "" : " for " + money(s.estimateUsd);
  const sample = el("button", "h-btn h-btn--quiet", "Sample");
  sample.type = "button";
  sample.dataset.action = "sample";
  sample.disabled = !r.available;
  sample.setAttribute("aria-label", "Hear a sample of " + r.voiceName + ", " + r.modelLabel + samplePrice);
  const use = el("button", "h-btn", "Use");
  use.type = "button";
  use.dataset.action = "use";
  use.disabled = !r.available;
  use.setAttribute("aria-label", "Use " + r.voiceName + ", " + r.modelLabel + ", for " + (r.free ? "free" : money(r.estimateUsd)));
  act.append(sample, use);
  li.append(main, price, act);
  return li;
}

function renderPlan(plan: Plan): void {
  current = plan;
  const recommended = voices?.recommended ?? [];
  const rec = recommended.map((id) => plan.rows.find((r) => r.voice === id)).filter((r): r is Row => r !== undefined);
  const ordered = [...rec.map((row) => ({ row, rec: true })), ...plan.rows.filter((r) => !recommended.includes(r.voice)).map((row) => ({ row, rec: false }))];
  rowsByVoice = new Map(plan.rows.map((r) => [r.voice, r]));
  const list = $("rows");
  list.replaceChildren(...ordered.map((x, i) => voiceRow(x.row, i, x.rec)));
  $("pin").replaceChildren();
  // The voice to make with: the one chosen here before, else the one chosen on the chooser page, if it can be used.
  const keep = [chosen?.voice, voices?.chosen].find((v) => v != null && rowsByVoice.get(v)?.available === true) ?? null;
  chosen = keep === null ? null : (rowsByVoice.get(keep) ?? null);
  if (chosen !== null) pinVoice($("pin"), list, chosen.voice);
  applyVoiceFilter(list, filterKey);
  showCounts($("others"), list);
  if (playing !== null) markPlaying(document, playing.voice, playing.name, playing.model);
  ($("others") as HTMLDetailsElement).open = chosen === null;
  $("plan").hidden = false;
  updateMake();
}

let rowsByVoice = new Map<string, Row>();

function updateMake(): void {
  const button = $("make") as HTMLButtonElement;
  // What this scene is, and where its text would go with the voice to make with.
  const scene = current === null ? "" : "This scene: " + current.sentences.length + " sentences, " + current.characters + " characters; prices are for all of it.";
  $("plan-sum").textContent = scene + (chosen === null ? "" : " " + chosen.where);
  if (chosen === null) {
    button.disabled = true;
    button.textContent = "Choose a voice below";
    return;
  }
  button.disabled = false;
  button.textContent = chosen.free ? "Make with " + chosen.voiceName + " (free, on this Mac)" : "Make with " + chosen.voiceName + " for " + money(chosen.estimateUsd);
}

/** Makes this voice the one to make with: its row moves above the list, the one there before goes back. */
function use(r: Row): void {
  chosen = r;
  const list = $("rows");
  pinVoice($("pin"), list, r.voice);
  applyVoiceFilter(list, filterKey);
  showCounts($("others"), list);
  updateMake();
  // The pressed Use button left with its row; focus goes to the button it filled in, without scrolling to it.
  $("make").focus({ preventScroll: true });
  say(r.voiceName + " is the voice to make with. Its button is at the top of step 2.", "ok");
}

async function sample(r: Row, button: HTMLButtonElement): Promise<void> {
  const text = sampleText();
  // The button carried the sample's price; pressing it confirms that figure, and the server checks it again.
  const row = samplePrices.get(r.voice);
  if (row === undefined) return;
  try {
    button.setAttribute("aria-busy", "true");
    say("Making a sample with " + r.voiceName + "...", "busy");
    // One player, in the dock: this press stops the voice before and marks this row, in place. Nothing scrolls,
    // nothing is redrawn, and focus stays on the pressed button.
    playing = { voice: r.voice, name: r.voiceName, model: r.modelLabel };
    markPlaying(document, playing.voice, playing.name, playing.model);
    // No await before this: the player starts the audio element inside this tap, then plays the clip when it comes.
    await samplePlayer.play("a sample of " + r.voiceName, async () => {
      const made = await call<{ audio: string }>("/api/narration/sample", { voice: r.voice, text, confirm: { estimateUsd: row.estimateUsd } });
      return made.audio;
    });
  } catch (e) {
    say("No sample: " + (e as Error).message, "danger");
    if ((e as { body?: { reason?: string } }).body?.reason === "estimate-changed") await showPlan();
  } finally {
    button.removeAttribute("aria-busy");
  }
}

async function showPlan(): Promise<void> {
  try {
    say("Pricing every voice for this scene...", "busy");
    const plan = await call<Plan>("/api/narration/plan", sceneChoice());
    const first = (plan.sentences[0] ?? "").slice(0, 300);
    const priced = await call<Plan>("/api/narration/plan", { sentences: [first] });
    samplePrices = new Map(priced.rows.map((x) => [x.voice, x]));
    renderPlan(plan);
    say(chosen === null ? "Choose a voice under Other voices." : "Ready: " + chosen.voiceName + ". Other voices are below it.");
  } catch (e) {
    say("Could not price the voices: " + (e as Error).message, "danger");
  }
}

function sceneFor(plan: Plan): Scene {
  const choice = sceneChoice();
  const demo = choice.scene === undefined ? undefined : demoScenes[choice.scene];
  // The voice said the spoken words; the captions stay as they were written.
  return demo ?? { title: "Your sentences", narration: { sentences: plan.sentences, spoken: plan.spoken }, draw() {} };
}

async function make(): Promise<void> {
  if (chosen === null || current === null) return;
  const plan = current;
  const row = chosen;
  const button = $("make") as HTMLButtonElement;
  button.disabled = true;
  const list = $("progress-list");
  list.replaceChildren();
  const bar = $("progress") as HTMLProgressElement;
  bar.max = plan.sentences.length;
  bar.value = 0;
  $("making").hidden = false;
  try {
    const started = await call<{ id: string }>("/api/narration/make", { ...sceneChoice(), voice: row.voice, confirm: { estimateUsd: row.estimateUsd } });
    say("Making the narration, one sentence at a time...", "busy");
    let job: Job;
    for (;;) {
      job = await call<Job>("/api/narration/" + started.id);
      bar.value = job.progress.length;
      while (list.children.length < job.progress.length) {
        const p = job.progress[list.children.length];
        if (p === undefined) break;
        const li = document.createElement("li");
        li.textContent = "Sentence " + (p.sentence + 1) + ": " + (p.fromCache ? "reused" : "made") + ", " + p.seconds.toFixed(1) + " seconds";
        list.appendChild(li);
      }
      if (job.state !== "making") break;
      await new Promise((r) => setTimeout(r, 400));
    }
    if (job.state === "failed" || job.made === undefined) throw new Error(job.error ?? "the narration failed");
    play(sceneFor(plan), job.made.narration);
    showReceipt(job.made.receipt);
    say("Made. Press Play on the player to hear the scene.", "ok");
    await loadVoices();
  } catch (e) {
    say("Not made: " + (e as Error).message, "danger");
    // A changed estimate: show the new figures so the person can look again.
    const reason = (e as { body?: { reason?: string } }).body?.reason;
    if (reason === "estimate-changed") await showPlan();
  } finally {
    updateMake();
  }
}

function play(scene: Scene, narration: NarrationResult): void {
  mounted?.destroy();
  const voiced = withNarration(scene, narration, { base: "/api/narration/clip/" });
  mounted = mountPlayer($("player"), {
    scenes: [voiced],
    label: "Scene player with the made narration",
    narrator: createAutoNarrator({ unlockSrc: SILENCE }),
  });
}

function showReceipt(receipt: Record<string, unknown>): void {
  const dl = $("receipt-list");
  dl.replaceChildren();
  const add = (term: string, value: string) => {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    dl.append(dt, dd);
  };
  const n = (k: string) => Number(receipt[k] ?? 0);
  add("Voice", String(receipt.voice));
  add("Where the text went", String(receipt.where));
  add("Characters sent", String(n("charactersSent")));
  add("Clips made", String(n("clipsMade")));
  add("Clips reused", String(n("clipsReused")));
  add("Seconds of audio", n("secondsOfAudio").toFixed(1));
  add("Estimate you confirmed", usd(n("estimateShownUsd")));
  add("Charged", usd(n("chargedUsd")) + (receipt.chargedBasis === "estimate" ? " (an estimate: the provider reports no charge)" : receipt.chargedBasis === "free" ? " (free)" : " (as the provider reported)"));
  add("Note", String(receipt.note));
  $("receipt").hidden = false;
}

$("show").addEventListener("click", () => void showPlan());
$("refresh").addEventListener("click", () => {
  say("Reading OpenRouter's public model list...", "busy");
  void call<{ updated: string[]; unchanged: { model: string; reason: string }[] }>("/api/prices/refresh", {})
    .then(async (r) => {
      const left = r.unchanged.map((u) => u.model + " (" + u.reason + ")").join(", ");
      // The plan is priced again first, so its own status line does not cover what the refresh found.
      if (current !== null) await showPlan();
      say("Prices read: " + (r.updated.length === 0 ? "none updated" : r.updated.join(", ") + " updated") + (left ? "; kept as before: " + left : "") + ".", "ok");
    })
    .catch((e: unknown) => say("Prices not read: " + (e as Error).message, "danger"));
});
$("make").addEventListener("click", () => void make());
$("plan").addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const chip = target?.closest<HTMLButtonElement>("button[data-filter-key]") ?? null;
  if (chip !== null) {
    filterKey = chip.dataset.filterKey ?? FIRST_FILTER;
    for (const b of document.querySelectorAll("#plan button[data-filter-key]")) b.setAttribute("aria-pressed", String(b === chip));
    // Hides rows only: the scroll position, the player and focus stay as they are.
    applyVoiceFilter($("rows"), filterKey);
    return;
  }
  const button = target?.closest<HTMLButtonElement>("button[data-action]") ?? null;
  const row = button?.closest<HTMLElement>(".v-row") ?? null;
  const r = row?.dataset.voice === undefined ? undefined : rowsByVoice.get(row.dataset.voice);
  if (button === null || button.disabled || r === undefined) return;
  if (button.dataset.action === "use") use(r);
  else if (button.dataset.action === "sample") void sample(r, button);
});
$("scene").addEventListener("change", () => {
  $("paste-box").hidden = ($("scene") as HTMLSelectElement).value !== "paste";
  $("plan").hidden = true;
});
void loadVoices().catch((e: unknown) => say("Could not read the voices: " + (e as Error).message, "danger"));
