/**
 * Settings: how pages look (light, dark or the system's), and the openness facts the server
 * offers at GET /api/config: what reads your ink, the math service, and today's spend against
 * the cap. Only the server's values are shown.
 */
import { API_CONFIG } from "./api.ts";
import { getJson, must, ok, sendJson } from "./dom.ts";
import { connectionWords, modelWords } from "lara-delat";
import { mathRow, meaningFacts, parseOpenness, type Row, setupLines, spendFacts } from "./settings-data.ts";

/** The switch for search by meaning (CONTRACT.md, "Search"). */
const API_SEARCH_MEANING = "/api/search/meaning";
import { mountShell, parseTheme, setTheme, themeChoice } from "./shell.ts";
import { appletParts } from "./applet-boot.ts";
import { connectionsOf, type DeviceHost, deviceState, keptSettings, usedToday } from "./device-models.ts";
import {
  DEFAULT_READ_MODEL, DEFAULT_TUTOR_MODEL, hostCapWords, isModelId, KV_CAP_TOKENS, KV_CONNECTION, KV_READ_MODEL, KV_TUTOR_MODEL, NO_CONNECTION_LINE, readCapInput, usageWords,
} from "./device-settings.ts";
import { el } from "./dom.ts";
import { inApplet } from "./transport.ts";
import { mountZephiumPair } from "./zephium-pair.ts";
import { mountSpeechSettings } from "./speech-settings.ts";
import { mountModels } from "./models-view.ts";
import { awayModelWords } from "./models-data.ts";
import { mountDeviceCheck } from "./device-check.ts";
import { mountStorage } from "./storage-view.ts";
import { FINGER_KEY, MEASURES_KEY, parsePenInUse, PEN_IN_USE_KEY } from "./canvas-prefs.ts";
import { mountFingerSwitches, storedFingerHost } from "./finger-switches.ts";
import { deviceKeep } from "./device-keep.ts";
import { announce } from "./dom.ts";

const shell = mountShell({ place: "settings" });

// ---- pen and fingers: the notebook's own view of the finger choices (finger-switches.ts), kept on this device ----

void deviceKeep.load(FINGER_KEY).then(() => must<HTMLElement>("#finger-sets").append(...mountFingerSwitches(storedFingerHost(), announce).rows));

// ---- appearance ----------------------------------------------------------------------------------

const themeButtons = [...document.querySelectorAll<HTMLButtonElement>("#theme button[data-theme-choice]")];
const showTheme = (): void => {
  const now = themeChoice();
  for (const b of themeButtons) b.setAttribute("aria-pressed", String(b.dataset.themeChoice === now));
};
for (const b of themeButtons) {
  b.addEventListener("click", () => {
    setTheme(parseTheme(b.dataset.themeChoice));
    showTheme();
  });
}
showTheme();
addEventListener("storage", showTheme);

// ---- openness ------------------------------------------------------------------------------------

const facts = must<HTMLElement>("#facts");
const loading = must<HTMLElement>("#facts-loading");
const failed = must<HTMLElement>("#facts-failed");
const failedWords = must<HTMLElement>("#facts-failed-words");
const retry = must<HTMLButtonElement>("#facts-retry");

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, children: readonly (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

const row = (r: Row): HTMLLIElement =>
  make("li", "row", [make("span", "mark " + r.mark, [r.markText]), make("span", "t", [make("b", "", [r.title]), make("span", "", [r.note])])]);

async function load(): Promise<void> {
  loading.hidden = false;
  failed.hidden = true;
  retry.disabled = true;
  const answer = await getJson(API_CONFIG);
  retry.disabled = false;
  loading.hidden = true;
  if (answer.status !== 200) {
    facts.hidden = true;
    failed.hidden = false;
    failedWords.textContent = answer.status === null ? "Lära on your Mac is not answering, so what it uses and spends is not known right now." : "Lära on your Mac did not say what it uses. Try again in a moment.";
    shell.sync("offline", "Lära on your Mac is not answering");
    return;
  }
  shell.sync(null);
  const o = parseOpenness(answer.body);

  const spend = must<HTMLElement>("#spend");
  if (o.limits) {
    const s = spendFacts(o.limits);
    must<HTMLElement>("#spend-spent").textContent = s.spent;
    must<HTMLElement>("#spend-cap").textContent = "of " + s.cap;
    must<HTMLElement>("#spend-fill").style.setProperty("--v", s.percent + "%");
    must<HTMLElement>("#spend-left").textContent = s.percent + "% of the cap";
    spend.hidden = false;
  } else spend.hidden = true;

  // Reading is said once, in its Models row (where it runs, the model, its price and spend); here only the rest.
  const rows: HTMLLIElement[] = [];
  if (o.math) rows.push(row(mathRow(o.math)));
  must<HTMLElement>("#work").replaceChildren(...rows);
  must<HTMLElement>("#work-sect").hidden = rows.length === 0;

  // Search by meaning: its switch and what it sends, in its Models row (its spend is the row's, said once).
  const meaningSect = must<HTMLElement>("#meaning-sect");
  if (o.embeddings) {
    const m = meaningFacts(o.embeddings);
    must<HTMLElement>("#meaning-note").textContent = m.inRow;
    const sw = must<HTMLButtonElement>("#meaning-switch");
    sw.hidden = !m.switchable;
    sw.setAttribute("aria-checked", String(m.on));
    meaningSect.hidden = false;
  } else meaningSect.hidden = true;

  // The exact names and reasons, setting names included, wait in one closed row for whoever sets the Mac up.
  const lines = setupLines(o);
  must<HTMLElement>("#setup-list").replaceChildren(...lines.flatMap((l) => [make("dt", "", [l.term]), make("dd", "", [l.detail])]));
  must<HTMLElement>("#setup").hidden = lines.length === 0;
  facts.hidden = false;
}

const meaningSwitch = must<HTMLButtonElement>("#meaning-switch");
meaningSwitch.addEventListener("click", async () => {
  const next = meaningSwitch.getAttribute("aria-checked") !== "true";
  const said = must<HTMLElement>("#meaning-said");
  meaningSwitch.disabled = true;
  const answer = await sendJson("PUT", API_SEARCH_MEANING, JSON.stringify({ on: next }));
  meaningSwitch.disabled = false;
  if (!ok(answer)) {
    said.textContent = answer.status === null ? "Lära on your Mac is not answering, so the switch did not change." : "The switch did not change. Try again.";
    return;
  }
  meaningSwitch.setAttribute("aria-checked", String(next));
  // The switch shows on or off itself; only what changes beyond it is said.
  said.textContent = next ? "" : "Nothing more is sent.";
});

retry.addEventListener("click", () => void load());
void load();

// ---- when the Mac is off (inside Zephium only) -------------------------------------------------------

const awaySect = must<HTMLElement>("#away-sect");
const awayNone = must<HTMLElement>("#away-none");
const awayNoneWords = must<HTMLElement>("#away-none-words");
const awaySet = must<HTMLElement>("#away-set");
const awayConns = must<HTMLUListElement>("#away-conns");
const awayReadBox = must<HTMLDetailsElement>("#away-read-d");
const awayTutorBox = must<HTMLDetailsElement>("#away-tutor-d");
const awayRead = must<HTMLInputElement>("#away-read");
const awayTutor = must<HTMLInputElement>("#away-tutor");
const awayCap = must<HTMLInputElement>("#away-cap");
const awayUsed = must<HTMLElement>("#away-used");
const awaySpend = must<HTMLElement>("#away-spend");
const awaySaid = must<HTMLElement>("#away-said");

/** Models could not be read because the Mac is off (inside ro): its rows are this device's models. */
let macOffModels = false;
/** The Mac off and no connection, so no model on this device either: Models has nothing true to say, and When the Mac is off says why. */
function paintModelsAway(): void {
  if (macOffModels) must<HTMLElement>("#models-sect").hidden = awayReadBox.hidden && awayTutorBox.hidden;
}

/** The section, drawn from kv and the host's connections; a browser has neither, and the section stays hidden. */
async function loadAway(): Promise<void> {
  const applet = appletParts();
  if (applet === null || !inApplet()) return;
  const host = applet.host as unknown as DeviceHost;
  awaySect.hidden = false;
  const state = await deviceState(host);
  if (state.kind === "no-connections") {
    awayNoneWords.textContent = NO_CONNECTION_LINE;
    awayNone.hidden = false;
    awaySet.hidden = true;
    awayReadBox.hidden = true;
    awayTutorBox.hidden = true;
    paintModelsAway();
    return;
  }
  awayNone.hidden = true;
  awaySet.hidden = false;
  // The models used with the Mac off are in the reading and tutor rows of Models, beside the Mac's.
  awayReadBox.hidden = false;
  awayTutorBox.hidden = false;
  paintModelsAway();
  const chosen = state.kind === "ready" ? state.connection : null;
  awayConns.replaceChildren(
    ...state.list.map((c) => {
      const id = "away-conn-" + c.name;
      const input = Object.assign(document.createElement("input"), { type: "radio", name: "away-conn", id, value: c.name, checked: c.name === chosen });
      input.addEventListener("change", () => void saveAway(KV_CONNECTION, c.name, "Saved."));
      const label = el("label", { attrs: { for: id } }, [el("b", { text: connectionWords(c.name) }), el("span", { class: "muted", text: " · " + c.host })]);
      return el("li", {}, [input, label]);
    }),
  );
  if (chosen === null) awaySaid.textContent = "Choose a connection to use when the Mac is off.";
  awayRead.value = state.settings.readModel;
  awayTutor.value = state.settings.tutorModel;
  awayKept.read = state.settings.readModel;
  awayKept.tutor = state.settings.tutorModel;
  paintAwayNow();
  awayCap.value = state.settings.capTokens.toLocaleString("en-US");
  await drawUsage(host, state.settings.capTokens, chosen);
}

async function drawUsage(host: DeviceHost, cap: number, connection: string | null): Promise<void> {
  awayUsed.textContent = usageWords(await usedToday(host), cap);
  const c = connectionsOf(host);
  let counted: Parameters<typeof hostCapWords>[0] = null;
  if (connection !== null && c?.usage !== undefined) counted = await c.usage(connection).catch(() => null);
  awaySpend.textContent = hostCapWords(counted);
}

/** The models kept for use with the Mac off (not what is being typed): each row's disclosure says its own when closed. */
const awayKept = { read: "", tutor: "" };
function paintAwayNow(): void {
  // The model's name as a person reads it (Qwen 3.6 27B); its id stays in the field below.
  must<HTMLElement>("#away-read-now").textContent = awayKept.read === "" ? "" : "· " + modelWords(awayKept.read);
  must<HTMLElement>("#away-tutor-now").textContent = awayKept.tutor === "" ? "" : "· " + modelWords(awayKept.tutor);
}

async function saveAway(key: string, value: string | number, said: string, where: HTMLElement = awaySaid): Promise<void> {
  const applet = appletParts();
  if (applet === null) return;
  try {
    await applet.host.kv.set(key, value);
    where.textContent = said;
    if (key === KV_READ_MODEL) awayKept.read = String(value);
    if (key === KV_TUTOR_MODEL) awayKept.tutor = String(value);
  } catch {
    where.textContent = "That was not kept. Try again.";
  }
  paintAwayNow();
  const host = applet.host as unknown as DeviceHost;
  const s = await keptSettings(host);
  await drawUsage(host, s.capTokens, (await deviceState(host)).kind === "ready" ? s.connection : null);
}

awayRead.addEventListener("change", () => {
  const v = awayRead.value.trim();
  const said = must<HTMLElement>("#away-read-said");
  if (!isModelId(v)) return void (said.textContent = "A model id is like " + DEFAULT_READ_MODEL + ". The one before is kept.");
  void saveAway(KV_READ_MODEL, v, "Saved: " + modelWords(v) + " reads handwriting when the Mac is off.", said);
});
awayTutor.addEventListener("change", () => {
  const v = awayTutor.value.trim();
  const said = must<HTMLElement>("#away-tutor-said");
  if (!isModelId(v)) return void (said.textContent = "A model id is like " + DEFAULT_TUTOR_MODEL + ". The one before is kept.");
  void saveAway(KV_TUTOR_MODEL, v, "Saved: the tutor uses " + modelWords(v) + " when the Mac is off.", said);
});
awayCap.addEventListener("change", () => {
  const n = readCapInput(awayCap.value);
  if (n === null) return void (awaySaid.textContent = "Write a whole number, such as 200,000. The number before is kept.");
  awayCap.value = n.toLocaleString("en-US");
  void saveAway(KV_CAP_TOKENS, n, "Saved.");
});

void loadAway();
// The reader's self-check on this device (device-check.ts).
mountDeviceCheck(must<HTMLElement>("#away-check"));

// ---- speech to text (speech-settings.ts) ------------------------------------------------------------------

mountSpeechSettings(must<HTMLElement>("#speech-sect"));

// ---- Storage: kept original ink, how long and how much, and what everything takes (storage-view.ts) -------

void mountStorage().load();

// ---- Zephium: pairing from this page (zephium-pair.ts) ----------------------------------------------

mountZephiumPair();

// ---- Advanced: the expert choices of this device, out of the way (the notebook reads them) ------------

{
  const local = (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const keep = (k: string, v: string | null): boolean => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  };
  const measures = must<HTMLButtonElement>("#measures-switch");
  const penInUse = must<HTMLSelectElement>("#pen-in-use");
  const advSaid = must<HTMLElement>("#advanced-said");
  const paintAdvanced = (): void => {
    measures.setAttribute("aria-checked", String(local(MEASURES_KEY) === "on"));
    penInUse.value = String(parsePenInUse(local(PEN_IN_USE_KEY)));
  };
  measures.addEventListener("click", () => {
    const on = local(MEASURES_KEY) !== "on";
    const kept = keep(MEASURES_KEY, on ? "on" : null);
    paintAdvanced();
    advSaid.textContent = !kept ? "This device could not keep it." : on ? "The measures show in the notebook's menu, under Pen and fingers." : "The measures are hidden.";
  });
  penInUse.addEventListener("change", () => {
    const s = parsePenInUse(penInUse.value);
    const kept = keep(PEN_IN_USE_KEY, s === 8 ? null : String(s));
    advSaid.textContent = kept ? "The pen counts as in use for " + s + " seconds." : "This device could not keep it.";
  });
  paintAdvanced();
  addEventListener("storage", paintAdvanced);
}

// ---- Models: the person's choice for each job (models-view.ts) --------------------------------------

// Each row holds what belongs to its job: search by meaning's switch; the model this device uses with the Mac off.
// (The models used with the Mac off only inside ro, where there is a device to use them.)
const onDevice = appletParts() !== null && inApplet();
const ROW_PARTS: Readonly<Record<string, readonly string[]>> = onDevice ? { meaning: ["#meaning-sect"], read: ["#away-read-d"], tutor: ["#away-tutor-d"] } : { meaning: ["#meaning-sect"] };
void mountModels(must<HTMLElement>("#models-sect"), must<HTMLElement>("#models-list"), must<HTMLElement>("#models-failed"), (job) => (ROW_PARTS[job] ?? []).map((s) => must<HTMLElement>(s)), onDevice)
  .load()
  .then((drawn) => {
    if (!onDevice) return;
    const holder = must<HTMLElement>("#row-parts");
    // The Mac off: Models says so, and lists this device's models under it. A Mac that answered without rows: they stay
    // in reach, in When the Mac is off. Out of a job's row, each is named by its job.
    const to = must<HTMLElement>(drawn === "mac-off" ? "#models-away" : "#away-models");
    for (const job of ["read", "tutor"] as const) {
      const part = must<HTMLElement>("#away-" + job + "-d");
      const inRow = part.parentElement !== holder;
      if (!inRow) to.append(part);
      must<HTMLElement>("#away-" + job + "-what").textContent = awayModelWords(job, inRow);
    }
    macOffModels = drawn === "mac-off";
    paintModelsAway();
  });
