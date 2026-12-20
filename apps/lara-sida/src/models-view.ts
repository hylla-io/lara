/**
 * The Models section of Settings: one closed row per job a model does, each with the chosen model,
 * where it runs and today's and this month's spend at rest; opened, the choices: where it runs, the
 * model (the server's short list, each with its price, or any OpenAI-compatible id typed under
 * "Other…"), reading's fallback models, OpenRouter's provider order within the allowed list, and one
 * plain line of what is sent where. A change is saved for every device at once; one quiet line under
 * it offers to keep it on this device only. The data and words are models-data.ts.
 */
import { el, getJson, ok, sendJson } from "./dom.ts";
import { deviceKeep } from "./device-keep.ts";
import {
  API_MODELS, CHANGE_IN, modelsFailedWords, type Choice, type Price, choiceOf, fallbacksChoice, isTypedModelId, type JobView, LOCAL_KEY, modelChoice, modelName, moveProvider, parseModels, priceOf, priceShort, priceWords, providerName,
  providersChoice, readLocal, routeChoice, savedWords, spendWords, summaryWords, toggleProvider, withLocal,
  thinkChoice,
} from "./models-data.ts";
import { macReadCheck, thinkSwitch, withThinkWords } from "./models-think-view.ts";

const OTHER = "__other__";

/** The price line under the model list: "Price: $4 per million characters", "Price not known", "Free", "On your Claude plan, no charge per call". */
function priceLine(p: Price): string {
  if (p.kind === "unknown") return "Price not known";
  if (p.kind === "free") return "Free";
  if (p.kind === "subscription") return "On your Claude plan, no charge per call";
  return "Price: " + priceShort(p);
}

/**
 * Where a choice can be kept on one device: the jobs the Mac runs for each request (reading, the tutor,
 * explainers, the agent). The device sends its choices with each request: a header in a browser, a query field
 * inside ro, whose bridge drops other headers (transport.ts). Search by meaning keeps one index per model on the Mac.
 */
const canKeepHere = (job: string): boolean => job === "read" || job === "tutor" || job === "explainer" || job === "agent";

/** This device's own choices: localStorage in a browser, the host's kv inside ro (device-keep.ts), read before the rows are drawn. */
function localChoices(): Record<string, Choice> {
  return readLocal(deviceKeep.get(LOCAL_KEY));
}

function keepLocal(all: Record<string, Choice>): Promise<boolean> {
  return deviceKeep.set(LOCAL_KEY, Object.keys(all).length === 0 ? null : JSON.stringify(all));
}

/**
 * Mounts the section into its list; hidden until the Mac answers. extra gives a job's row what Settings keeps beside the
 * model (search by meaning's switch; the model this device uses with the Mac off), so each thing is said in one row.
 * onDevice: inside ro, where no answer at all means the Mac is off, and the device has models of its own.
 * load says what it drew: the rows, the Mac off, or a Mac that answered badly.
 */
export function mountModels(
  section: HTMLElement,
  list: HTMLElement,
  failed: HTMLElement,
  extra: (job: string) => readonly HTMLElement[] = () => [],
  onDevice = false,
): { load(): Promise<"rows" | "mac-off" | "failed"> } {
  let jobs: JobView[] = [];
  /** The last words said under each job, and what it offers next. */
  const said = new Map<string, { words: string; offer: "only-here" | null; before: Choice | null }>();

  const shown = (j: JobView): JobView => withLocal(j, localChoices()[j.job]);

  async function put(job: string, choice: Choice | null): Promise<{ ok: true } | { ok: false; words: string }> {
    const answer = await sendJson("PUT", API_MODELS, JSON.stringify({ patch: { [job]: choice } }));
    if (ok(answer)) {
      jobs = parseModels(answer.body);
      return { ok: true };
    }
    if (answer.status === null) return { ok: false, words: "Lära on your Mac is not answering, so nothing changed." };
    const message = typeof (answer.body as { message?: unknown } | null)?.message === "string" ? (answer.body as { message: string }).message : "That was not kept. Try again.";
    return { ok: false, words: message };
  }

  /** A change from the row: kept on this device when the job is kept here, else saved for every device. */
  async function change(j: JobView, next: Choice): Promise<void> {
    const local = localChoices();
    if (local[j.job] !== undefined) {
      local[j.job] = next;
      said.set(j.job, { words: (await keepLocal(local)) ? "Kept on this device only." : "This device could not keep it. Try again.", offer: null, before: null });
      return draw(j.job);
    }
    const before = j.saved ? choiceOf(j) : null;
    const done = await put(j.job, next);
    const now = jobs.find((x) => x.job === j.job) ?? j;
    said.set(j.job, done.ok ? { words: savedWords(now), offer: canKeepHere(j.job) ? "only-here" : null, before } : { words: done.words, offer: null, before: null });
    draw(j.job);
  }

  /** "Only on this device": the change stays here, and every other device goes back to the choice before. */
  async function onlyHere(job: string): Promise<void> {
    const entry = said.get(job);
    const j = jobs.find((x) => x.job === job);
    if (entry === undefined || j === undefined) return;
    const mine = choiceOf(j);
    if (mine === null) return;
    const done = await put(job, entry.before);
    if (!done.ok) {
      said.set(job, { words: done.words, offer: null, before: null });
      return draw(job);
    }
    const local = localChoices();
    local[job] = mine;
    said.set(job, { words: (await keepLocal(local)) ? "Kept on this device only. Your other devices use the choice before." : "This device could not keep it. Try again.", offer: null, before: null });
    draw(job);
  }

  /** "Use everywhere": this device's choice is saved for every device, and no longer kept apart. */
  async function everywhere(job: string): Promise<void> {
    const local = localChoices();
    const mine = local[job];
    if (mine === undefined) return;
    const done = await put(job, mine);
    if (!done.ok) {
      said.set(job, { words: done.words, offer: null, before: null });
      return draw(job);
    }
    delete local[job];
    await keepLocal(local);
    said.set(job, { words: "Saved for all your devices.", offer: null, before: null });
    draw(job);
  }

  function routeField(j: JobView, id: string): HTMLElement | null {
    if (j.routes.length < 2) return null;
    const items = j.routes.map((r) => {
      const rid = id + "-route-" + r.route;
      const input = el("input", { attrs: { type: "radio", name: id + "-route", id: rid, value: r.route } });
      input.checked = r.route === j.route;
      input.addEventListener("change", () => void change(j, routeChoice(j, r.route)));
      return el("li", {}, [input, el("label", { attrs: { for: rid }, text: r.words })]);
    });
    return el("fieldset", { class: "choices" }, [el("legend", { class: "more-h", text: "Where it runs" }), el("ul", { class: "options" }, items)]);
  }

  function modelField(j: JobView, id: string): HTMLElement[] {
    const r = j.routes.find((x) => x.route === j.route);
    if (r === undefined || (r.options.length === 0 && !r.other)) return [];
    const sid = id + "-model";
    const select = el("select", { class: "select", attrs: { id: sid } });
    const known = r.options.some((o) => o.model === j.model);
    // Each option is the model's name only; its price is said once, on the line below the list.
    for (const o of r.options) select.append(new Option(modelName(o.model, o.name), o.model, false, o.model === j.model));
    if (!known && j.model !== null) select.append(new Option(modelName(j.model, j.name), j.model, false, true));
    if (r.other) select.append(new Option("Other…", OTHER));
    const otherId = id + "-other";
    const input = el("input", { attrs: { id: otherId, type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "vendor/model", "aria-describedby": id + "-said" } });
    const use = el("button", { class: "btn", text: "Use", attrs: { type: "button", id: id + "-use" } });
    const otherBox = el("div", { class: "m-other" }, [el("label", { attrs: { for: otherId }, text: "Any OpenAI-compatible model id" }), el("div", { class: "m-line" }, [el("div", { class: "field" }, [input]), use])]);
    otherBox.hidden = true;
    select.addEventListener("change", () => {
      if (select.value === OTHER) {
        otherBox.hidden = false;
        input.focus();
        return;
      }
      otherBox.hidden = true;
      void change(j, modelChoice(j, select.value));
    });
    const typed = (): void => {
      const v = input.value.trim();
      if (!isTypedModelId(v)) {
        said.set(j.job, { words: "A model id is like vendor/model. The one before is kept.", offer: null, before: null });
        const p = document.getElementById(id + "-said");
        if (p) p.textContent = "A model id is like vendor/model. The one before is kept.";
        return;
      }
      void change(j, modelChoice(j, v));
    };
    use.addEventListener("click", typed);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") typed();
    });
    return [
      el("label", { class: "more-h m-label", attrs: { for: sid }, text: j.route === "catalog" ? "Choice" : "Model" }),
      el("div", { class: "select-wrap" }, [select]),
      otherBox,
    ];
  }

  function fallbackField(j: JobView, id: string): HTMLElement | null {
    if (j.job !== "read" || j.route !== "openrouter" || j.fallbacks === null) return null;
    const rows = j.fallbacks.map((m) =>
      el("li", { class: "m-item" }, [
        el("span", { class: "t", text: modelName(m) }),
        Object.assign(el("button", { class: "btn quiet", text: "Remove", attrs: { type: "button", "aria-label": "Remove " + modelName(m) + " from the models tried next" } }), {
          onclick: () => void change(j, fallbacksChoice(j, j.fallbacks!.filter((x) => x !== m))),
        }),
      ]),
    );
    const r = j.routes.find((x) => x.route === "openrouter");
    const more = (r?.options ?? []).filter((o) => o.model !== j.model && !j.fallbacks!.includes(o.model));
    const parts: HTMLElement[] = [el("h3", { class: "more-h", text: "If the provider refuses it, try next" })];
    parts.push(rows.length > 0 ? el("ol", { class: "m-list" }, rows) : el("p", { class: "small muted", text: "No other model is tried." }));
    if (more.length > 0 && j.fallbacks.length < 4) {
      const aid = id + "-add-fallback";
      const add = el("select", { class: "select", attrs: { id: aid } });
      add.append(new Option("Add a model to try next…", "", true, true));
      for (const o of more) add.append(new Option(modelName(o.model, o.name), o.model));
      add.addEventListener("change", () => {
        if (add.value !== "") void change(j, fallbacksChoice(j, [...j.fallbacks!, add.value]));
      });
      add.setAttribute("aria-label", "Add a model to try next");
      parts.push(el("div", { class: "select-wrap" }, [add]));
    }
    return el("div", {}, parts);
  }

  function providerField(j: JobView): HTMLElement | null {
    if (j.route !== "openrouter" || j.providers === null || j.allowedProviders.length === 0) return null;
    const list = j.providers;
    const btn = (text: string, label: string, disabled: boolean, run: () => void): HTMLButtonElement => {
      const b = el("button", { class: "btn quiet m-icon", text, attrs: { type: "button", "aria-label": label } });
      b.disabled = disabled;
      b.addEventListener("click", run);
      return b;
    };
    const rows = list.map((s, i) =>
      el("li", { class: "m-item" }, [
        el("span", { class: "t", text: i + 1 + ". " + providerName(s) }),
        btn("↑", "Ask " + providerName(s) + " sooner", i === 0, () => void change(j, providersChoice(j, moveProvider(list, s, -1)))),
        btn("↓", "Ask " + providerName(s) + " later", i === list.length - 1, () => void change(j, providersChoice(j, moveProvider(list, s, 1)))),
        btn("Remove", "Do not ask " + providerName(s), list.length === 1, () => void change(j, providersChoice(j, toggleProvider(list, j.allowedProviders, s)))),
      ]),
    );
    const missing = j.allowedProviders.filter((s) => !list.includes(s));
    const adds = missing.map((s) => el("button", { class: "btn quiet", text: "Add " + providerName(s), attrs: { type: "button" } }));
    adds.forEach((b, i) => b.addEventListener("click", () => void change(j, providersChoice(j, toggleProvider(list, j.allowedProviders, missing[i]!)))));
    return el("div", {}, [
      el("h3", { class: "more-h", text: "Providers, in the order asked" }),
      el("ol", { class: "m-list" }, rows),
      ...(adds.length > 0 ? [el("div", { class: "btns" }, adds)] : []),
      el("p", { class: "small muted", text: "Only these providers may serve it; Lära refuses any other." }),
    ]);
  }

  function row(raw: JobView): HTMLLIElement {
    const j = shown(raw);
    const here = localChoices()[raw.job] !== undefined;
    const id = "m-" + raw.job;
    const spend = spendWords(j);
    // At rest: the job, then its model and price once. Opened, the model and price are the list and the line under it,
    // so the line at the top steps aside (lara.css, .m-sum) and nothing is said twice.
    const summary = el("summary", {}, [
      el("span", { class: "t" }, [
        el("b", { text: j.title }),
        el("span", { class: "small muted m-sum", text: summaryWords(j) }),
        ...(spend !== null ? [el("span", { class: "small m-spend", text: spend })] : []),
      ]),
      ...(here ? [el("span", { class: "mark local", text: "This device" })] : []),
    ]);
    const body: (HTMLElement | null)[] = [];
    if (j.editable) body.push(...modelField(j, id));
    else if (j.model !== null && j.route !== "same-as-tutor") body.push(el("p", { class: "m-now", text: modelName(j.model, j.name) }));
    else if (j.route === "same-as-tutor" && j.model !== null) body.push(el("p", { class: "m-now", text: modelName(j.model, j.name) + ", the tutor's choice" }));
    // The price once, under the list; with what thinking does to cost and time when it is on (lara-delat think.ts).
    const price = priceOf(raw, j.route, j.model);
    if (j.route !== "same-as-tutor") body.push(el("p", { class: "small", attrs: { id: id + "-price" }, text: withThinkWords(priceLine(price), j) }));
    // "Let it think": a quiet switch on a chat model's row (also fixing's, which is otherwise chosen in Speech).
    body.push(thinkSwitch(j, id, (on) => void change(j, thinkChoice(j, on))));
    // What is sent where, in one plain line.
    if (j.sends !== "") body.push(el("p", { class: "small muted", attrs: { id: id + "-sends" }, text: j.sends }));
    // Chosen in another section (listening and fixing, in Speech): one editor for one setting, and a quiet link to it.
    if (j.changeIn !== null) {
      const to = CHANGE_IN[j.changeIn];
      const link = el("a", { class: "btn quiet", text: to.words, attrs: { href: to.href, id: id + "-change-in" } });
      link.addEventListener("click", (e) => {
        const target = document.querySelector<HTMLElement>(to.href);
        if (target === null) return;
        e.preventDefault();
        target.scrollIntoView({ block: "start" });
        // The focus goes to the section's first choice, so a keyboard or a screen reader lands there too.
        const first = target.querySelector<HTMLElement>("input:not([disabled]), button:not([disabled]), select, summary");
        (first ?? target).focus({ preventScroll: true });
      });
      body.push(el("p", { class: "m-link" }, [link]));
    }
    body.push(...extra(raw.job));
    // Details, closed: where it runs, the models tried next, the providers and their order, the day the price was read,
    // and reading's Test. Opened on request only.
    const more: (HTMLElement | null)[] = [];
    if (j.editable) more.push(routeField(j, id));
    if (j.route !== null && j.route !== "same-as-tutor" && j.where !== "" && (!j.editable || j.routes.length < 2)) more.push(el("p", { class: "small", text: "Runs: " + j.where + "." }));
    if (j.editable) more.push(fallbackField(j, id), providerField(j));
    if (price.kind === "list" && price.checked !== null) more.push(el("p", { class: "small muted", attrs: { id: id + "-price-checked" }, text: "List price: " + priceWords(price) + "." }));
    if (j.applies === "next-start" && j.editable) more.push(el("p", { class: "small muted", text: "A change is used from the next start of Lära on your Mac." }));
    // The reading row's self-check: one built-in picture through the chain above.
    if (raw.job === "read" && j.route !== null) more.push(macReadCheck(id));
    const moreParts = more.filter((x): x is HTMLElement => x !== null);
    if (moreParts.length > 0) {
      body.push(el("details", { class: "more m-more", attrs: { id: id + "-more" } }, [el("summary", { text: "Details" }), el("div", { class: "body" }, moreParts)]));
    }
    const last = said.get(raw.job);
    const status = el("p", { class: "small", attrs: { id: id + "-said", role: "status" }, text: last?.words ?? "" });
    const quiet: HTMLElement[] = [];
    if (here) {
      const b = el("button", { class: "btn quiet", text: "Use everywhere", attrs: { type: "button", id: id + "-everywhere" } });
      b.addEventListener("click", () => void everywhere(raw.job));
      quiet.push(b);
    } else if (last?.offer === "only-here") {
      const b = el("button", { class: "btn quiet", text: "Only on this device", attrs: { type: "button", id: id + "-only-here" } });
      b.addEventListener("click", () => void onlyHere(raw.job));
      quiet.push(b);
    }
    body.push(el("div", { class: "m-said" }, [status, ...quiet]));
    const details = el("details", { class: "more", attrs: { id: id + "-d" } }, [summary, el("div", { class: "body" }, body.filter((x): x is HTMLElement => x !== null))]);
    return el("li", { attrs: { id } }, [details]);
  }

  /** Draws one job again in place, kept open, with the focus where it was (or on its status). */
  function draw(job: string): void {
    const j = jobs.find((x) => x.job === job);
    const old = document.getElementById("m-" + job);
    if (j === undefined || old === null) return;
    const focused = document.activeElement?.id ?? "";
    const moreOpen = (document.getElementById("m-" + job + "-more") as HTMLDetailsElement | null)?.open === true;
    const next = row(j);
    (next.querySelector("details") as HTMLDetailsElement).open = true;
    const nextMore = next.querySelector<HTMLDetailsElement>("#m-" + job + "-more");
    if (nextMore !== null) nextMore.open = moreOpen;
    old.replaceWith(next);
    const again = focused !== "" ? document.getElementById(focused) : null;
    (again ?? (document.getElementById("m-" + job + "-only-here") as HTMLElement | null) ?? (next.querySelector("summary") as HTMLElement)).focus();
  }

  return {
    async load() {
      const [answer] = await Promise.all([getJson(API_MODELS), deviceKeep.load(LOCAL_KEY)]);
      if (answer.status !== 200) {
        const macOff = onDevice && answer.status === null;
        failed.textContent = modelsFailedWords(macOff);
        failed.hidden = false;
        list.replaceChildren();
        section.hidden = false;
        return macOff ? "mac-off" : "failed";
      }
      failed.hidden = true;
      jobs = parseModels(answer.body);
      list.replaceChildren(...jobs.map(row));
      section.hidden = jobs.length === 0;
      return "rows";
    },
  };
}
