/**
 * Settings: how pages look (light, dark or the system's), and the openness facts the server
 * offers at GET /api/config: what reads your ink, the math service, and today's spend against
 * the cap. Only the server's values are shown.
 */
import { API_CONFIG } from "./api.ts";
import { getJson, must, ok, sendJson } from "./dom.ts";
import { mathRow, meaningFacts, parseOpenness, readerRow, type Row, setupLines, spendFacts } from "./settings-data.ts";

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
import { mountDeviceCheck } from "./device-check.ts";
import { mountStorage } from "./storage-view.ts";

const shell = mountShell({ place: "settings" });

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

  const rows: HTMLLIElement[] = [];
  if (o.reader) rows.push(row(readerRow(o.reader)));
  if (o.math) rows.push(row(mathRow(o.math)));
  must<HTMLElement>("#work").replaceChildren(...rows);
  must<HTMLElement>("#work-sect").hidden = rows.length === 0;

  // Search by meaning: one switch, what it sends and to whom, and today's spend.
  const meaningSect = must<HTMLElement>("#meaning-sect");
  if (o.embeddings) {
    const m = meaningFacts(o.embeddings);
    must<HTMLElement>("#meaning-title").textContent = m.title;
    must<HTMLElement>("#meaning-note").textContent = m.note;
    const spend = must<HTMLElement>("#meaning-spend");
    spend.textContent = m.spend ?? "";
    spend.hidden = m.spend === null;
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
  said.textContent = next ? "Search by meaning is on." : "Search by meaning is off. Nothing more is sent.";
});

retry.addEventListener("click", () => void load());
void load();

// ---- when the Mac is off (inside Zephium only) -------------------------------------------------------

const awaySect = must<HTMLElement>("#away-sect");
const awayNone = must<HTMLElement>("#away-none");
const awayNoneWords = must<HTMLElement>("#away-none-words");
const awaySet = must<HTMLElement>("#away-set");
const awayConns = must<HTMLUListElement>("#away-conns");
const awayRead = must<HTMLInputElement>("#away-read");
const awayTutor = must<HTMLInputElement>("#away-tutor");
const awayCap = must<HTMLInputElement>("#away-cap");
const awayUsed = must<HTMLElement>("#away-used");
const awaySpend = must<HTMLElement>("#away-spend");
const awaySaid = must<HTMLElement>("#away-said");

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
    return;
  }
  awayNone.hidden = true;
  awaySet.hidden = false;
  const chosen = state.kind === "ready" ? state.connection : null;
  awayConns.replaceChildren(
    ...state.list.map((c) => {
      const id = "away-conn-" + c.name;
      const input = Object.assign(document.createElement("input"), { type: "radio", name: "away-conn", id, value: c.name, checked: c.name === chosen });
      input.addEventListener("change", () => void saveAway(KV_CONNECTION, c.name, "Lära uses " + c.name + " when the Mac is off."));
      const label = el("label", { attrs: { for: id } }, [el("b", { text: c.name }), el("span", { class: "muted", text: " · " + c.host })]);
      return el("li", {}, [input, label]);
    }),
  );
  if (chosen === null) awaySaid.textContent = "Choose a connection to use when the Mac is off.";
  awayRead.value = state.settings.readModel;
  awayTutor.value = state.settings.tutorModel;
  awayCap.value = String(state.settings.capTokens);
  await drawUsage(host, state.settings.capTokens, chosen);
}

async function drawUsage(host: DeviceHost, cap: number, connection: string | null): Promise<void> {
  awayUsed.textContent = usageWords(await usedToday(host), cap);
  const c = connectionsOf(host);
  let counted: Parameters<typeof hostCapWords>[0] = null;
  if (connection !== null && c?.usage !== undefined) counted = await c.usage(connection).catch(() => null);
  awaySpend.textContent = hostCapWords(counted);
}

async function saveAway(key: string, value: string | number, said: string): Promise<void> {
  const applet = appletParts();
  if (applet === null) return;
  try {
    await applet.host.kv.set(key, value);
    awaySaid.textContent = said;
  } catch {
    awaySaid.textContent = "That was not kept. Try again.";
  }
  const host = applet.host as unknown as DeviceHost;
  const s = await keptSettings(host);
  await drawUsage(host, s.capTokens, (await deviceState(host)).kind === "ready" ? s.connection : null);
}

awayRead.addEventListener("change", () => {
  const v = awayRead.value.trim();
  if (!isModelId(v)) return void (awaySaid.textContent = "A model id is like " + DEFAULT_READ_MODEL + ". The one before is kept.");
  void saveAway(KV_READ_MODEL, v, "Handwriting is read by " + v + " when the Mac is off.");
});
awayTutor.addEventListener("change", () => {
  const v = awayTutor.value.trim();
  if (!isModelId(v)) return void (awaySaid.textContent = "A model id is like " + DEFAULT_TUTOR_MODEL + ". The one before is kept.");
  void saveAway(KV_TUTOR_MODEL, v, "The tutor uses " + v + " when the Mac is off.");
});
awayCap.addEventListener("change", () => {
  const n = readCapInput(awayCap.value);
  if (n === null) return void (awaySaid.textContent = "Write a whole number of tokens, such as 200000. The number before is kept.");
  void saveAway(KV_CAP_TOKENS, n, "Lära stops at " + n.toLocaleString("en-US") + " tokens a day.");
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

// ---- Models: the person's choice for each job (models-view.ts) --------------------------------------

void mountModels(must<HTMLElement>("#models-sect"), must<HTMLElement>("#models-list"), must<HTMLElement>("#models-failed")).load();
