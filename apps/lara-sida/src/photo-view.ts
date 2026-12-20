/**
 * "From a photo": the person takes or chooses a photo, types what is written on it, and the
 * server's reader traces the letters. Each traced letter is listed with its own crop of the photo
 * (the traced shape when the server does not say where it is), its state in an icon and a word, and
 * accept and reject; it is boxed on the photo too. The writings left out are listed with their
 * reasons; only accepted ones go into the trainer as samples. What the photo is sent to is said once,
 * beside the button that takes it (hand-sends.ts).
 *
 * One status line, spoken only on a result (a photo opened, a tracing back, samples added); each
 * accept or reject is told by its button's state and the row's word, and the one primary action,
 * Add, counts what it will add.
 */
import { sampleThumb, type TrainerSample } from "handstil/trainer";
import { canvasIcon } from "./canvas-icons.ts";
import { el, must, ok, postJson } from "./dom.ts";
import { mountSends } from "./hand-sends.ts";
import { API_HAND_TRACE, handFailure, type LeftOut, parseTrace, traceBody } from "./hand-api.ts";
import { dataUrlParts, photoSize } from "./photo.ts";
import { acceptedSamples, decide, type Decision, addedWords, leftOutWords, overlayPath, type TraceItem, traceItems, traceResult } from "./trace-samples.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface PhotoTarget {
  /** The trainer's keys, to tell which characters it asks for. */
  queue(): readonly string[];
  /** Adds the samples; answers how many went in and a note when some did not. */
  add(samples: readonly { key: string; sample: TrainerSample }[]): { added: number; note: string };
  /** Moves focus to the trainer's writing box, where the added samples now are. */
  focusWriting(): void;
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
  const next = must<HTMLElement>("#photo-next");
  const status = must<HTMLElement>("#photo-status");
  const list = must<HTMLUListElement>("#photo-letters");
  const leftPart = must<HTMLElement>("#photo-left-out-part");
  const leftList = must<HTMLUListElement>("#photo-left-out");
  const addBtn = must<HTMLButtonElement>("#photo-add");
  must<HTMLElement>("#photo-sends").replaceWith(mountSends("read", "The photo goes to"));

  let photo: { mediaType: string; data: string; width: number; height: number } | null = null;
  let items: TraceItem[] = [];
  let leftOut: readonly LeftOut[] = [];
  let busy = false;

  const size = (): { width: number; height: number } => ({ width: photo?.width ?? 1, height: photo?.height ?? 1 });
  // The characters and the trace button show only once there is a photo to trace.
  const paintTraceButton = (): void => {
    next.hidden = photo === null;
    traceBtn.setAttribute("aria-disabled", String(busy));
  };

  function drawOverlay(): void {
    const s = size();
    overlay.setAttribute("viewBox", "0 0 " + s.width + " " + s.height);
    overlay.replaceChildren(...items.flatMap((it, n) => {
      const place = it.place;
      if (place === undefined) return [];
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "traced traced-" + it.decision);
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", overlayPath(place, s));
      p.setAttribute("stroke-width", String(Math.max(2, s.height / 250)));
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("x", String(place.box.x * s.width));
      r.setAttribute("y", String(place.box.y * s.height));
      r.setAttribute("width", String(place.box.w * s.width));
      r.setAttribute("height", String(place.box.h * s.height));
      r.setAttribute("stroke-width", String(Math.max(1, s.height / 500)));
      const t = document.createElementNS(SVG_NS, "text");
      t.setAttribute("x", String(place.box.x * s.width));
      t.setAttribute("y", String(Math.max(12, place.box.y * s.height - 4)));
      t.setAttribute("font-size", String(Math.max(12, s.height / 40)));
      t.textContent = String(n + 1);
      g.append(r, p, t);
      return [g];
    }));
  }

  /** A small picture of one traced writing, drawn from its sample. */
  function letterPicture(it: TraceItem): SVGSVGElement {
    const thumb = sampleThumb(it.sample);
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", thumb.viewBox);
    svg.setAttribute("width", "56");
    svg.setAttribute("height", "56");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Traced “" + it.char + "”");
    const box = thumb.viewBox.split(" ").map(Number);
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", thumb.paths.join(" "));
    p.setAttribute("stroke-width", String(Math.max(box[2] ?? 1, box[3] ?? 1) / 25));
    svg.append(p);
    return svg;
  }

  /** The letter as it is on the photo: its box, with a margin, square, from the photo itself. Null when the server did not say where. */
  function letterCrop(it: TraceItem): HTMLCanvasElement | null {
    const box = it.place?.box;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (box === undefined || w === 0 || h === 0) return null;
    const side = Math.max(box.w * w, box.h * h) * 1.4;
    const cx = (box.x + box.w / 2) * w;
    const cy = (box.y + box.h / 2) * h;
    // The part of the square inside the photo, drawn where it falls (Safari draws nothing for a source past the edge).
    const x0 = Math.max(0, cx - side / 2);
    const y0 = Math.max(0, cy - side / 2);
    const x1 = Math.min(w, cx + side / 2);
    const y1 = Math.min(h, cy + side / 2);
    const px = 112;
    const k = px / side;
    const c = document.createElement("canvas");
    c.width = px;
    c.height = px;
    c.className = "letter-crop";
    c.setAttribute("role", "img");
    c.setAttribute("aria-label", "“" + it.char + "” on your photo");
    const g = c.getContext("2d");
    if (g === null || x1 <= x0 || y1 <= y0) return null;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, px, px);
    g.drawImage(img, x0, y0, x1 - x0, y1 - y0, (x0 - (cx - side / 2)) * k, (y0 - (cy - side / 2)) * k, (x1 - x0) * k, (y1 - y0) * k);
    return c;
  }

  const STATE: Readonly<Record<Decision, { icon: "check" | "x"; words: string } | null>> = {
    accepted: { icon: "check", words: "Accepted" },
    rejected: { icon: "x", words: "Rejected" },
    undecided: null,
  };

  function render(focusKey?: string): void {
    drawOverlay();
    list.replaceChildren(...items.map((it, n) => {
      const choice = (label: string, d: Decision, disabled: boolean): HTMLButtonElement | null => {
        if (disabled) return null;
        const b = el("button", { class: "btn", text: label, attrs: { type: "button", "aria-pressed": String(it.decision === d), "data-focus": it.id + ":" + d } });
        b.addEventListener("click", () => {
          items = decide(items, it.id, it.decision === d ? "undecided" : d);
          render(it.id + ":" + d);
        });
        return b;
      };
      const noKey = it.key === undefined;
      // A character the trainer does not ask for cannot be accepted, so it offers only Reject.
      const choices = [choice("Accept", "accepted", noKey), choice("Reject", "rejected", false)].filter((b): b is HTMLButtonElement => b !== null);
      const state = STATE[it.decision];
      return el("li", { class: "row traced-item traced-" + it.decision }, [
        letterCrop(it) ?? letterPicture(it),
        el("span", { class: "t" }, [
          el("b", { text: "Letter " + (n + 1) + ": “" + it.char + "”" }),
          ...(noKey ? [el("span", { class: "small muted", text: "Lära does not ask for this one." })] : []),
          ...(state === null ? [] : [el("span", { class: "traced-state" }, [canvasIcon(state.icon, true), state.words])]),
        ]),
        el("div", { class: "btns", attrs: { role: "group", "aria-label": "Letter " + (n + 1) } }, choices),
      ]);
    }));
    const accepted = items.filter((i) => i.decision === "accepted").length;
    addBtn.hidden = items.length === 0;
    addBtn.setAttribute("aria-disabled", String(accepted === 0));
    addBtn.textContent = accepted === 0 ? "Add letters to your hand" : "Add " + accepted + (accepted === 1 ? " letter" : " letters") + " to your hand";
    leftPart.hidden = leftOut.length === 0;
    leftList.replaceChildren(...leftOut.map((l) => el("li", { text: leftOutWords(l) })));
    if (focusKey) list.querySelector<HTMLElement>('[data-focus="' + CSS.escape(focusKey) + '"]')?.focus();
  }

  input.addEventListener("change", async () => {
    const f = input.files?.[0];
    if (!f) return;
    items = [];
    leftOut = [];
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
    const trace = parseTrace(answer.body, size());
    items = traceItems(trace.writings, target.queue());
    leftOut = trace.leftOut;
    status.textContent = traceResult(items.length, leftOut.length);
    render();
  });

  addBtn.addEventListener("click", () => {
    if (addBtn.getAttribute("aria-disabled") === "true") return;
    const { added, note } = target.add(acceptedSamples(items));
    items = items.filter((i) => i.decision !== "accepted");
    render();
    // The accepted items are gone with the focused button, so focus goes where the samples went.
    target.focusWriting();
    status.textContent = addedWords(added, note);
  });
}
