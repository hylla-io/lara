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
