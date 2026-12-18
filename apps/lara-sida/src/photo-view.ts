/**
 * "From a photo": the person takes or chooses a photo, types what is written on it, and the
 * server's reader traces the letters. Each traced letter is drawn over the photo with its number
 * and listed with accept and reject; only accepted ones go into the trainer as samples.
 */
import type { TrainerSample } from "handstil/trainer";
import { el, must, ok, postJson } from "./dom.ts";
import { API_HAND_TRACE, handFailure, parseTrace, type TracedLetter, traceBody } from "./hand-api.ts";
import { dataUrlParts, photoSize } from "./photo.ts";
import { acceptedSamples, decide, decisionSummary, type Decision, overlayPath, type TraceItem, traceItems } from "./trace-samples.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface PhotoTarget {
  /** The trainer's keys, to tell which characters it asks for. */
  queue(): readonly string[];
  /** Adds the samples; answers how many went in and a note when some did not. */
  add(samples: readonly { key: string; sample: TrainerSample }[]): { added: number; note: string };
}

function readFile(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => (typeof r.result === "string" ? resolve(r.result) : reject(new Error("unreadable")));
    r.onerror = () => reject(new Error("unreadable"));
    r.readAsDataURL(f);
  });
}

function loadImage(img: HTMLImageElement, src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("unreadable"));
    img.src = src;
  });
}

/** The photo drawn at a size a reader needs, as JPEG; the original when the page cannot draw. */
function shrink(img: HTMLImageElement, original: string): { url: string; width: number; height: number } {
  const size = photoSize(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx || size.width === 0) return { url: original, width: img.naturalWidth, height: img.naturalHeight };
  ctx.drawImage(img, 0, 0, size.width, size.height);
  return { url: canvas.toDataURL("image/jpeg", 0.85), ...size };
}

export function initPhoto(target: PhotoTarget): void {
  const input = must<HTMLInputElement>("#photo-file");
  const stage = must<HTMLElement>("#photo-stage");
  const img = must<HTMLImageElement>("#photo-img");
  const overlay = must<SVGSVGElement>("#photo-overlay");
  const expect = must<HTMLInputElement>("#photo-expect");
  const traceBtn = must<HTMLButtonElement>("#photo-trace");
  const status = must<HTMLElement>("#photo-status");
  const list = must<HTMLUListElement>("#photo-letters");
  const addBtn = must<HTMLButtonElement>("#photo-add");

  let photo: { mediaType: string; data: string; width: number; height: number } | null = null;
  let letters: TracedLetter[] = [];
  let items: TraceItem[] = [];
  let busy = false;

  const size = (): { width: number; height: number } => ({ width: photo?.width ?? 1, height: photo?.height ?? 1 });
  const paintTraceButton = (): void => traceBtn.setAttribute("aria-disabled", String(photo === null || busy));

  function drawOverlay(): void {
    const s = size();
    overlay.setAttribute("viewBox", "0 0 " + s.width + " " + s.height);
    overlay.replaceChildren(...items.map((it, n) => {
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "traced traced-" + it.decision);
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", overlayPath(it.traced, s));
      p.setAttribute("stroke-width", String(Math.max(2, s.height / 250)));
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("x", String(it.traced.box.x * s.width));
      r.setAttribute("y", String(it.traced.box.y * s.height));
      r.setAttribute("width", String(it.traced.box.w * s.width));
      r.setAttribute("height", String(it.traced.box.h * s.height));
      r.setAttribute("stroke-width", String(Math.max(1, s.height / 500)));
      const t = document.createElementNS(SVG_NS, "text");
      t.setAttribute("x", String(it.traced.box.x * s.width));
      t.setAttribute("y", String(Math.max(12, it.traced.box.y * s.height - 4)));
      t.setAttribute("font-size", String(Math.max(12, s.height / 40)));
      t.textContent = String(n + 1);
      g.append(r, p, t);
      return g;
    }));
  }

  /** A small picture of one traced letter, cut from its box. */
  function letterPicture(it: TraceItem): SVGSVGElement {
    const s = size();
    const svg = document.createElementNS(SVG_NS, "svg");
    const b = it.traced.box;
    const pad = 0.15;
    const [x, y, w, h] = [(b.x - b.w * pad) * s.width, (b.y - b.h * pad) * s.height, b.w * (1 + 2 * pad) * s.width, b.h * (1 + 2 * pad) * s.height];
    svg.setAttribute("viewBox", [x, y, w, h].map((v) => v.toFixed(1)).join(" "));
    svg.setAttribute("width", "56");
    svg.setAttribute("height", "56");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Traced “" + it.char + "”");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", overlayPath(it.traced, s));
    p.setAttribute("stroke-width", String(Math.max(w, h) / 25));
    svg.append(p);
    return svg;
  }

  function render(focusKey?: string): void {
    drawOverlay();
    list.replaceChildren(...items.map((it, n) => {
      const choice = (label: string, d: Decision, disabled: boolean): HTMLButtonElement => {
        const b = el("button", { text: label, attrs: { type: "button", "aria-pressed": String(it.decision === d), "data-focus": it.id + ":" + d } });
        if (disabled) b.setAttribute("aria-disabled", "true");
        b.addEventListener("click", () => {
          if (disabled) return;
          items = decide(items, it.id, it.decision === d ? "undecided" : d);
          render(it.id + ":" + d);
        });
        return b;
      };
      const noKey = it.key === undefined;
      const words = "Letter " + (n + 1) + ": “" + it.char + "”" + (noKey ? ". The trainer does not ask for this character." : "");
      return el("li", { class: "traced-item traced-" + it.decision }, [
        letterPicture(it),
        el("span", { text: words }),
        el("div", { class: "hand-row", attrs: { role: "group", "aria-label": "Letter " + (n + 1) } }, [choice("Accept", "accepted", noKey), choice("Reject", "rejected", false)]),
      ]);
    }));
    addBtn.hidden = items.length === 0;
    addBtn.setAttribute("aria-disabled", String(!items.some((i) => i.decision === "accepted")));
    if (items.length > 0 && !busy) status.textContent = decisionSummary(items);
    if (focusKey) list.querySelector<HTMLElement>('[data-focus="' + CSS.escape(focusKey) + '"]')?.focus();
  }

  input.addEventListener("change", async () => {
    const f = input.files?.[0];
    if (!f) return;
    items = [];
    letters = [];
    render();
    try {
      const original = await readFile(f);
      await loadImage(img, original);
      const shown = shrink(img, original);
      const parts = dataUrlParts(shown.url);
      if (!parts) throw new Error("kind");
      photo = { ...parts, width: shown.width, height: shown.height };
      stage.hidden = false;
      status.textContent = "Photo ready. Type the characters on it, then trace the letters.";
    } catch {
      photo = null;
      stage.hidden = true;
      status.textContent = "This photo could not be opened. Try a JPEG or PNG photo.";
    }
    paintTraceButton();
  });

  traceBtn.addEventListener("click", async () => {
    if (!photo || busy) return;
    busy = true;
    paintTraceButton();
    status.textContent = "Tracing the letters…";
    const answer = await postJson(API_HAND_TRACE, traceBody({ mediaType: photo.mediaType, data: photo.data, expect: expect.value }));
    busy = false;
    paintTraceButton();
    if (!ok(answer)) {
      status.textContent = handFailure(answer.status, answer.body, "trace");
      return;
    }
    letters = parseTrace(answer.body);
    items = traceItems(letters, target.queue());
    status.textContent = items.length === 0 ? "No letters were found on this photo." : "Found " + items.length + (items.length === 1 ? " letter. " : " letters. ") + "Accept or reject each one below.";
    render();
  });

  addBtn.addEventListener("click", () => {
    if (addBtn.getAttribute("aria-disabled") === "true") return;
    const samples = acceptedSamples(items, letters, size());
    const { added, note } = target.add(samples);
    items = items.filter((i) => i.decision !== "accepted");
    render();
    const said = "Added " + added + (added === 1 ? " sample" : " samples") + " to the trainer." + (note ? " " + note : "");
    status.textContent = said;
  });
}
