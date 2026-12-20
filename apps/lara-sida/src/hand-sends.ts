/**
 * What a box on "My hand" sends, and where, said once in one plain line beside it: the model by its name and how it is
 * paid ("Your words and your hand's shapes go to Claude Sonnet 5.5, paid per use."). Where it runs, the route, the
 * price list and today's spend sit behind one "Details" disclosure, with the way to Settings › Models. What one ask
 * cost is said after it (hand-review-view.ts). The jobs are read once a page from GET /api/models, as Settings shows
 * them; nothing here invents a model or a price.
 */
import { el } from "./dom.ts";
import { API_MODELS, type JobView, modelName, parseModels, type Price, priceWords, spendWords } from "./models-data.ts";
import { send } from "./transport.ts";

/** The job of each box: the agent on the page (words to tweaks), and the reader (a photo traced). */
export type SendsJob = "agent" | "read";

/** Where the models are chosen. */
export const MODELS_HREF = "/settings.html#models-sect";

/** How the model is paid, in plain words after its name; nothing when it is not known. */
export function paidWords(p: Price): string {
  if (p.kind === "subscription") return ", on your subscription";
  if (p.kind === "free") return ", free";
  if (p.kind === "list") return ", paid per use";
  return "";
}

export interface SendsWords {
  /** The one line shown. */
  readonly line: string;
  /** The details behind the disclosure, each a line; empty when there is nothing more to say. */
  readonly more: readonly string[];
}

/**
 * The words for a box that sends `what` ("Your words and your hand's shapes go to"): the job as the Mac said it,
 * null when the Mac did not say.
 */
export function sendsWords(what: string, job: JobView | null): SendsWords {
  if (job === null) return { line: what + " the model chosen in Settings › Models.", more: [] };
  if (job.model === null) return { line: "No model is chosen for this yet. Choose one in Settings › Models.", more: [] };
  const spend = spendWords(job);
  return {
    line: what + " " + modelName(job.model, job.name) + paidWords(job.price) + ".",
    more: [job.sends, job.where, "Price: " + priceWords(job.price), ...(spend === null ? [] : ["Spent: " + spend])].filter((s) => s.trim() !== ""),
  };
}

let jobs: Promise<readonly JobView[] | null> | null = null;
/** The jobs, asked of the Mac once a page; null when it did not answer. */
function loadJobs(): Promise<readonly JobView[] | null> {
  jobs ??= (async () => {
    try {
      const res = await send(API_MODELS);
      return res.ok ? parseModels(await res.json()) : null;
    } catch {
      return null;
    }
  })();
  return jobs;
}

let n = 0;
/** The line and its disclosure, filled once the Mac has said which model the job uses. */
export function mountSends(job: SendsJob, what: string): HTMLElement {
  const id = "sends-" + ++n;
  const line = el("p", { class: "small sends-line", attrs: { id } });
  const list = el("ul", { class: "sends-list" });
  const link = el("a", { text: "Change in Settings › Models", attrs: { href: MODELS_HREF } });
  const more = el("details", { class: "sends-more" }, [el("summary", { attrs: { "aria-describedby": id } }, [infoIcon(), el("span", { text: "Details" })]), el("div", { class: "small sends-body" }, [list, el("p", {}, [link])])]);
  const box = el("div", { class: "sends" }, [line, more]);
  const paint = (w: SendsWords): void => {
    line.textContent = w.line;
    list.replaceChildren(...w.more.map((m) => el("li", { text: m })));
    list.hidden = w.more.length === 0;
  };
  paint(sendsWords(what, null));
  void loadJobs().then((all) => paint(sendsWords(what, all?.find((j) => j.job === job) ?? null)));
  return box;
}

function infoIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.setAttribute("class", "i sm");
  for (const [tag, attrs] of [["circle", { cx: "12", cy: "12", r: "8.5" }], ["path", { d: "M12 11v5.5M12 7.6v.1" }]] as const) {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    s.append(e);
  }
  return s;
}
