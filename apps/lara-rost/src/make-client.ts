/**
 * The "Make narration" page's script, bundled for the browser at server start. It talks only to this server's
 * /api routes, shows every voice with its cost for this scene and where the text goes, makes the narration only
 * with the estimate on the button the person pressed, and plays the scene with paj's player and the made audio.
 */
import { createAutoNarrator, mountPlayer, withNarration, type MountedPlayer, type NarrationResult, type Scene } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { createTapPlayer } from "./sound.ts";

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
interface Plan { sentences: string[]; characters: number; rows: Row[] }
interface Voices { keys: { variable: string; set: boolean }[]; spentTodayUsd: number; capUsd: number; scenes: { index: number; title: string; sentences: string[] }[] }
interface Job {
  state: "making" | "done" | "failed";
  total: number;
  progress: { sentence: number; fromCache: boolean; seconds: number }[];
  made?: { narration: NarrationResult; receipt: Record<string, unknown> };
  error?: string;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const usd = (n: number): string => "$" + n.toFixed(4);
const say = (text: string): void => void ($("status").textContent = text);

async function call<T>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, init);
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw Object.assign(new Error(j.error ?? "Error " + r.status), { body: j });
  return j;
}

function cell(tr: HTMLTableRowElement, text: string, header = false): HTMLTableCellElement {
  const c = document.createElement(header ? "th" : "td");
  if (header) c.setAttribute("scope", "row");
  c.textContent = text;
  tr.appendChild(c);
  return c;
}

let voices: Voices | null = null;
let current: Plan | null = null;
let chosen: Row | null = null;
let mounted: MountedPlayer | null = null;
/** Each voice's price for the sample (the scene's first sentence), shown on its sample button. */
let samplePrices = new Map<string, Row>();
/** Same-origin silence that unlocks sound inside a tap; served by the chooser and by lara-server, ranges honoured. */
const SILENCE = "/silence.wav";
const samplePlayer = createTapPlayer($("sample") as HTMLAudioElement, { silentSrc: SILENCE, say });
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
  const keys = voices.keys.map((k) => k.variable + (k.set ? " is set" : " is not set")).join("; ");
  $("keys").textContent = "Keys: " + keys + ". Spent today " + usd(voices.spentTodayUsd) + " of the $" + voices.capUsd.toFixed(2) + " daily cap.";
  const none = voices.keys.every((k) => !k.set);
  $("nokey").hidden = !none;
  const select = $("scene") as HTMLSelectElement;
  if (select.options.length === 0) {
    for (const s of voices.scenes) select.add(new Option(s.index + 1 + ". " + s.title, String(s.index)));
    select.add(new Option("Paste my own sentences", "paste"));
  }
}

function priceText(r: Row): string {
  if (r.free) return "Free";
  if (r.price === null) return "No price on record";
  return "$" + r.price.usdPerMillionChars + " per million characters; " + r.price.source + "; reported " + r.price.reported + (r.price.unverified ? "; unverified" : "");
}

function renderPlan(plan: Plan): void {
  current = plan;
  chosen = null;
  const english = plan.rows.filter((r) => r.provider !== "mac" || r.language.startsWith("en_"));
  const other = plan.rows.filter((r) => !(r.provider !== "mac" || r.language.startsWith("en_")));
  fillTable($("rows"), english);
  fillTable($("other-rows"), other);
  $("other-count").textContent = String(other.length);
  $("table-caption").textContent = "Voices for this scene: " + plan.sentences.length + " sentences, " + plan.characters + " characters";
  $("plan").hidden = false;
  updateMake();
}

function fillTable(body: HTMLElement, rows: Row[]): void {
  body.replaceChildren();
  for (const r of rows) {
    const tr = document.createElement("tr");
    const pick = document.createElement("td");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "voice";
    radio.value = r.voice;
    radio.disabled = !r.available;
    radio.setAttribute("aria-label", "Choose " + r.voiceName + ", " + r.modelLabel);
    radio.addEventListener("change", () => {
      chosen = r;
      updateMake();
    });
    pick.appendChild(radio);
    tr.appendChild(pick);
    cell(tr, r.voiceName, true);
    cell(tr, r.modelLabel + (r.language ? " (" + r.language + ")" : ""));
    cell(tr, r.where);
    cell(tr, r.free ? "None" : String(r.characters));
    cell(tr, priceText(r));
    cell(tr, r.free ? "Free" : usd(r.estimateUsd));
    cell(tr, r.cachedSentences + " of " + (current?.sentences.length ?? 0));
    cell(tr, r.keyVariable === null ? "No key needed" : r.keyVariable + (r.keySet ? " is set" : " is not set"));
    const act = document.createElement("td");
    const b = document.createElement("button");
    b.type = "button";
    b.disabled = !r.available;
    const s = samplePrices.get(r.voice);
    const price = r.free ? " (free)" : s === undefined ? "" : " for " + usd(s.estimateUsd);
    b.textContent = "Hear a sample" + price;
    b.setAttribute("aria-label", "Hear a sample of " + r.voiceName + ", " + r.modelLabel + price);
    b.addEventListener("click", () => void sample(r, b));
    act.appendChild(b);
    tr.appendChild(act);
    body.appendChild(tr);
  }
}

function updateMake(): void {
  const button = $("make") as HTMLButtonElement;
  if (chosen === null) {
    button.disabled = true;
    button.textContent = "Make narration (choose a voice first)";
    return;
  }
  button.disabled = false;
  button.textContent = chosen.free ? "Make narration for $0.0000 (free, on this Mac)" : "Make narration for " + usd(chosen.estimateUsd);
}

async function sample(r: Row, button: HTMLButtonElement): Promise<void> {
  const text = sampleText();
  // The button carried the sample's price; pressing it confirms that figure, and the server checks it again.
  const row = samplePrices.get(r.voice);
  if (row === undefined) return;
  try {
    button.setAttribute("aria-busy", "true");
    say("Making a sample with " + r.voiceName + "...");
    // No await before this: the player starts the audio element inside this tap, then plays the clip when it comes.
    await samplePlayer.play("a sample of " + r.voiceName, async () => {
      const made = await call<{ audio: string }>("/api/narration/sample", { voice: r.voice, text, confirm: { estimateUsd: row.estimateUsd } });
      return made.audio;
    });
  } catch (e) {
    say("No sample: " + (e as Error).message);
    if ((e as { body?: { reason?: string } }).body?.reason === "estimate-changed") await showPlan();
  } finally {
    button.removeAttribute("aria-busy");
  }
}

async function showPlan(): Promise<void> {
  try {
    say("Pricing every voice for this scene...");
    const plan = await call<Plan>("/api/narration/plan", sceneChoice());
    const first = (plan.sentences[0] ?? "").slice(0, 300);
    const priced = await call<Plan>("/api/narration/plan", { sentences: [first] });
    samplePrices = new Map(priced.rows.map((x) => [x.voice, x]));
    renderPlan(plan);
    say("Choose a voice. Each row says where the text goes and what this scene costs with it.");
  } catch (e) {
    say("Could not price the voices: " + (e as Error).message);
  }
}

function sceneFor(plan: Plan): Scene {
  const choice = sceneChoice();
  const demo = choice.scene === undefined ? undefined : demoScenes[choice.scene];
  return demo ?? { title: "Your sentences", narration: plan.sentences, draw() {} };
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
    say("Making the narration, one sentence at a time...");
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
    say("Made. Press Play on the player to hear the scene.");
    await loadVoices();
  } catch (e) {
    say("Not made: " + (e as Error).message);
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
  say("Reading OpenRouter's public model list...");
  void call<{ updated: string[]; unchanged: { model: string; reason: string }[] }>("/api/prices/refresh", {})
    .then(async (r) => {
      const left = r.unchanged.map((u) => u.model + " (" + u.reason + ")").join(", ");
      say("Prices read: " + (r.updated.length === 0 ? "none updated" : r.updated.join(", ") + " updated") + (left ? "; kept as before: " + left : "") + ".");
      if (current !== null) await showPlan();
    })
    .catch((e: unknown) => say("Prices not read: " + (e as Error).message));
});
$("make").addEventListener("click", () => void make());
$("scene").addEventListener("change", () => {
  $("paste-box").hidden = ($("scene") as HTMLSelectElement).value !== "paste";
  $("plan").hidden = true;
});
void loadVoices().catch((e: unknown) => say("Could not read the voices: " + (e as Error).message));
