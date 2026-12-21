/**
 * The Models section of Settings: one closed row per job a model does, each with the chosen model,
 * where it runs and today's and this month's spend at rest; opened, the choices: where it runs, the
 * model (the server's short list, each with its price, or any OpenAI-compatible id typed under
 * "Other…"), reading's fallback models, OpenRouter's provider order within the allowed list, and one
 * plain line of what is sent where. A change is saved for every device at once; one quiet line under
 * it offers to keep it on this device only. The data and words are models-data.ts; a press waits its turn in
 * models-queue.ts, and its row is drawn again only when nothing of it waits.
 */
import { el, getJson, ok, sendJson } from "./dom.ts";
import { deviceKeep } from "./device-keep.ts";
import {
  API_MODELS, CHANGE_IN, modelsFailedWords, type Choice, type Price, fallbacksChoice, isTypedModelId, type JobView, LOCAL_KEY, modelChoice, modelName, moveProvider, parseModels, priceOf, priceShort, priceWords, providerName,
  providersChoice, readLocal, routeChoice, spendWords, summaryWords, toggleProvider, withLocal,
  thinkChoice,
} from "./models-data.ts";
import { createModelChanges } from "./models-queue.ts";
import { macReadCheck, thinkSwitch, withThinkWords } from "./models-think-view.ts";

const OTHER = "__other__";

/** The price line under the model list: "Price: $4 per million characters", "Price not known", "Free", "On your Claude plan, no charge per call". */
function priceLine(p: Price): string {
  if (p.kind === "unknown") return "Price not known";
  if (p.kind === "free") return "Free";
  if (p.kind === "subscription") return "On your Claude plan, no charge per call";
  return "Price: " + priceShort(p);
}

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
  const changes = createModelChanges({
    async send(job, choice) {
      const answer = await sendJson("PUT", API_MODELS, JSON.stringify({ patch: { [job]: choice } }));
      if (ok(answer)) {
        const jobs = parseModels(answer.body);
        return jobs.length > 0 ? { ok: true, jobs } : { ok: false, words: modelsFailedWords(false) };
      }
      if (answer.status === null) return { ok: false, words: "Lära on your Mac is not answering, so nothing changed." };
      const message = typeof (answer.body as { message?: unknown } | null)?.message === "string" ? (answer.body as { message: string }).message : "That was not kept. Try again.";
      return { ok: false, words: message };
    },
    local: localChoices,
    keep: keepLocal,
    saving: (job) => say(job, "Saving…"),
    draw,
  });

  const shown = (j: JobView): JobView => withLocal(j, localChoices()[j.job]);

  /** The words under a job's row, changed in place: every control stays where it is. */
  function say(job: string, words: string): void {
    const line = document.getElementById("m-" + job + "-said");
    if (line !== null) line.textContent = words;
  }

  /**
   * A change to one part of the choice j's row shows, made on the job as it is at its turn. Null when a press before
   * it moved the job to another route: that part went with the route.
   */
  const part = (j: JobView, next: (now: JobView) => Choice | null): void =>
    void changes.change(j.job, (now) => (now.route === j.route ? next(now) : null));

  /** Another model, picked from the list the row shows: the last pick wins, on the route it was listed for. */
  const pick = (j: JobView, model: string): void => void changes.change(j.job, (now) => modelChoice(now.route === j.route ? now : j, model));

  function routeField(j: JobView, id: string): HTMLElement | null {
    if (j.routes.length < 2) return null;
    const items = j.routes.map((r) => {
      const rid = id + "-route-" + r.route;
      const input = el("input", { attrs: { type: "radio", name: id + "-route", id: rid, value: r.route } });
      input.checked = r.route === j.route;
      input.addEventListener("change", () => void changes.change(j.job, (now) => routeChoice(now, r.route)));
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
      pick(j, select.value);
    });
    const typed = (): void => {
      const v = input.value.trim();
      if (!isTypedModelId(v)) {
        const words = "A model id is like vendor/model. The one before is kept.";
        changes.say(j.job, words);
        return say(j.job, words);
      }
      pick(j, v);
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
        Object.assign(el("button", { class: "btn", text: "Remove", attrs: { type: "button", "aria-label": "Remove " + modelName(m) + " from the models tried next" } }), {
          onclick: () => part(j, (now) => fallbacksChoice(now, (now.fallbacks ?? []).filter((x) => x !== m))),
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
        const m = add.value;
        if (m === "") return;
        part(j, (now) => {
          const list = now.fallbacks ?? [];
          return list.includes(m) || list.length >= 4 ? null : fallbacksChoice(now, [...list, m]);
        });
      });
      add.setAttribute("aria-label", "Add a model to try next");
      parts.push(el("div", { class: "select-wrap" }, [add]));
    }
    return el("div", {}, parts);
  }

  function providerField(j: JobView, id: string): HTMLElement | null {
    if (j.route !== "openrouter" || j.providers === null || j.allowedProviders.length === 0) return null;
    const list = j.providers;
    /** The provider moved, taken out or added, in the order as it is then; a second press on the same finds it done. */
    const move = (s: string, delta: -1 | 1): void => part(j, (now) => providersChoice(now, moveProvider(now.providers ?? list, s, delta)));
    const ask = (s: string, on: boolean): void =>
      part(j, (now) => {
        const order = now.providers ?? list;
        return order.includes(s) === on ? null : providersChoice(now, toggleProvider(order, now.allowedProviders, s));
      });
    // Each has an id, so the focus finds it again when the row is drawn (draw).
    const btn = (text: string, bid: string, label: string, disabled: boolean, run: () => void): HTMLButtonElement => {
      const b = el("button", { class: "btn m-icon", text, attrs: { type: "button", id: bid, "aria-label": label } });
      b.disabled = disabled;
      b.addEventListener("click", run);
      return b;
    };
    const rows = list.map((s, i) =>
      el("li", { class: "m-item" }, [
        el("span", { class: "t", text: i + 1 + ". " + providerName(s) }),
        btn("↑", id + "-sooner-" + s, "Ask " + providerName(s) + " sooner", i === 0, () => move(s, -1)),
        btn("↓", id + "-later-" + s, "Ask " + providerName(s) + " later", i === list.length - 1, () => move(s, 1)),
        btn("Remove", id + "-drop-" + s, "Do not ask " + providerName(s), list.length === 1, () => ask(s, false)),
      ]),
    );
    const missing = j.allowedProviders.filter((s) => !list.includes(s));
    const adds = missing.map((s) => el("button", { class: "btn", text: "Add " + providerName(s), attrs: { type: "button" } }));
    adds.forEach((b, i) => b.addEventListener("click", () => ask(missing[i]!, true)));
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
    body.push(thinkSwitch(j, id, (on) => part(j, (now) => thinkChoice(now, on))));
    // What is sent where, in one plain line.
    if (j.sends !== "") body.push(el("p", { class: "small muted", attrs: { id: id + "-sends" }, text: j.sends }));
    // Chosen in another section (listening and fixing, in Speech): one editor for one setting, and a quiet link to it.
    if (j.changeIn !== null) {
      const to = CHANGE_IN[j.changeIn];
      const link = el("a", { class: "btn link", text: to.words, attrs: { href: to.href, id: id + "-change-in" } });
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
    if (j.editable) more.push(fallbackField(j, id), providerField(j, id));
    if (price.kind === "list" && price.checked !== null) more.push(el("p", { class: "small muted", attrs: { id: id + "-price-checked" }, text: "List price: " + priceWords(price) + "." }));
    if (j.applies === "next-start" && j.editable) more.push(el("p", { class: "small muted", text: "A change is used from the next start of Lära on your Mac." }));
    // The reading row's self-check: one built-in picture through the chain above.
    if (raw.job === "read" && j.route !== null) more.push(macReadCheck(id));
    const moreParts = more.filter((x): x is HTMLElement => x !== null);
    if (moreParts.length > 0) {
      body.push(el("details", { class: "more m-more", attrs: { id: id + "-more" } }, [el("summary", { text: "Details" }), el("div", { class: "body" }, moreParts)]));
    }
    const last = changes.said(raw.job);
    const status = el("p", { class: "small", attrs: { id: id + "-said", role: "status" }, text: last?.words ?? "" });
    const quiet: HTMLElement[] = [];
    if (here) {
      const b = el("button", { class: "btn", text: "Use everywhere", attrs: { type: "button", id: id + "-everywhere" } });
      b.addEventListener("click", () => void changes.everywhere(raw.job));
      quiet.push(b);
    } else if (last?.offer === "only-here") {
      const b = el("button", { class: "btn", text: "Only on this device", attrs: { type: "button", id: id + "-only-here" } });
      b.addEventListener("click", () => void changes.onlyHere(raw.job));
      quiet.push(b);
    }
    body.push(el("div", { class: "m-said" }, [status, ...quiet]));
    const details = el("details", { class: "more", attrs: { id: id + "-d" } }, [summary, el("div", { class: "body" }, body.filter((x): x is HTMLElement => x !== null))]);
    return el("li", { attrs: { id, "data-route": j.route ?? "" } }, [details]);
  }

  /** The id being typed under Other… goes on in the row drawn again, unless it is the model now chosen or the route changed. */
  function keepTyping(old: HTMLElement, next: HTMLElement, id: string): void {
    const was = old.querySelector<HTMLInputElement>("#" + id + "-other");
    const now = next.querySelector<HTMLInputElement>("#" + id + "-other");
    const select = next.querySelector<HTMLSelectElement>("#" + id + "-model");
    const box = now?.closest<HTMLElement>(".m-other") ?? null;
    if (was === null || now === null || select === null || box === null) return;
    if (was.closest<HTMLElement>(".m-other")?.hidden !== false || old.dataset.route !== next.dataset.route || was.value.trim() === select.value) return;
    box.hidden = false;
    select.value = OTHER;
    now.value = was.value;
    now.setSelectionRange(was.selectionStart, was.selectionEnd);
  }

  /** Draws one job again in place, open or closed as it is, with what is being typed, and the focus where it was (or on its status). */
  function draw(job: string): void {
    const j = changes.jobs().find((x) => x.job === job);
    const id = "m-" + job;
    const old = document.getElementById(id);
    if (j === undefined || old === null) return;
    const active = document.activeElement;
    const inRow = old.contains(active);
    // Nothing holds the focus (a tap gives a button none in Safari): it goes to the row, as after any change.
    const nowhere = active === null || active === document.body;
    const focused = active?.id ?? "";
    const isOpen = (d: string): boolean => (document.getElementById(id + d) as HTMLDetailsElement | null)?.open === true;
    const open = isOpen("-d");
    const moreOpen = isOpen("-more");
    const next = row(j);
    const details = next.querySelector("details") as HTMLDetailsElement;
    details.open = open;
    const nextMore = next.querySelector<HTMLDetailsElement>("#" + id + "-more");
    if (nextMore !== null) nextMore.open = moreOpen;
    keepTyping(old, next, id);
    old.replaceWith(next);
    if (!inRow && !(nowhere && open)) return;
    const summary = next.querySelector("summary") as HTMLElement;
    const again = open && focused !== "" ? document.getElementById(focused) : null;
    const usable = again !== null && !(again instanceof HTMLButtonElement && again.disabled);
    (usable ? again : ((open ? document.getElementById(id + "-only-here") : null) ?? summary)).focus();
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
      const jobs = parseModels(answer.body);
      changes.setJobs(jobs);
      list.replaceChildren(...jobs.map(row));
      section.hidden = jobs.length === 0;
      return "rows";
    },
  };
}
