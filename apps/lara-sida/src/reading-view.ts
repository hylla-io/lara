/**
 * The reading panel: each read block beside its ink (below the ink on a narrow screen). Text is
 * text; math is laid out by kvot with a raw-LaTeX toggle; every doubt is an underlined button
 * that opens its alternatives; an edited reading asks whether the reader erred or the work
 * changed, and says so to the server.
 */
import type { Block } from "blicka";
import type { Hand } from "handstil";
import { type Stroke, strokePath, type WidthProfile } from "linje";
import {
  API_READINGS, type CorrectReason, correctBody, correctPath, parseReadings, type ReadingRecord, shownBlocks,
} from "./api.ts";
import { type Field, resolveDoubt, shownDoubts, splitDoubts } from "./doubts.ts";
import { announce, el, getJson, must, ok, postJson } from "./dom.ts";
import { handPicture as drawInHand } from "./hand.ts";
import { doubtLabel, handLabel, othersLabel } from "./labels.ts";
import { mathSvg } from "./math-view.ts";
import { inkTops, stackTops } from "./placement.ts";
import { mathLines, type StepMark } from "./steps-check.ts";
import { createStepsChecker, stepMarkView } from "./steps-view.ts";
import { myHand } from "./stored-hand.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const WIDE = "(min-width: 761px)";
const GAP = 12;
/** A 404 from a server that has corrections but not this reading, as against one without the endpoint. */
const isMissingReading = (body: unknown): boolean =>
  typeof body === "object" && body !== null && (body as { error?: unknown }).error === "not-found";

const KIND_NAMES: Record<Block["kind"], string> = { text: "Text", math: "Math", figure: "Figure", "crossed-out": "Crossed out" };

export interface ReadingView {
  load(): Promise<void>;
  add(record: ReadingRecord): void;
  records(): readonly ReadingRecord[];
  /** Places the blocks at their ink again, after the page or the panel changed size. */
  place(): void;
  /** Shows every block in the person's hand, or goes back to each block's own choice. */
  wholePageInHand(on: boolean): void;
}

export function initReading(options: { readonly page: string }): ReadingView {
  const { page } = options;
  const panel = must<HTMLElement>("#reading");
  const holder = must<HTMLElement>("#reading-blocks");
  const empty = must<HTMLElement>("#reading-empty");
  const wide = globalThis.matchMedia?.(WIDE);

  let records: ReadingRecord[] = [];
  /** Blocks a person edited, by reading id, not yet sent as a correction. */
  const edits = new Map<string, readonly Block[]>();
  /** Readings whose correction the server could not take: the edit stays on this page only. */
  const localOnly = new Set<string>();
  const rawShown = new Set<string>();
  const handShown = new Set<string>();
  /** A new variation is a new seed, per block. */
  const variations = new Map<string, number>();
  let allInHand = false;
  let hand: Hand | null = null;
  let handAsked = false;
  const inHandNow = (key: string): boolean => allInHand || handShown.has(key);
  function askHand(): void {
    if (handAsked) return;
    handAsked = true;
    void myHand().then((h) => {
      hand = h;
      if (h) render();
    });
  }
  let openDoubt: string | null = null;
  let typing: string | null = null;
  const steps = createStepsChecker({ rerender: (key) => render(key) });

  const blocksOf = (r: ReadingRecord): readonly Block[] => edits.get(r.id) ?? shownBlocks(r);

  function setEdited(record: ReadingRecord, blocks: readonly Block[], focusKey: string): void {
    edits.set(record.id, blocks);
    localOnly.delete(record.id);
    openDoubt = null;
    typing = null;
    render(focusKey);
    announce("Changed. Below the reading, say whether the reader got it wrong or you changed your work.");
  }

  // ---- doubts ----

  function doubtButton(record: ReadingRecord, blocks: readonly Block[], b: number, field: Field, text: string, index: number): HTMLElement {
    const block = blocks[b]!;
    const mark = block.doubts[index]!;
    const key = record.id + ":" + b + ":d" + index;
    const popId = "pop-" + key.replace(/[^a-z0-9-]/gi, "-");
    const n = mark.alternatives.length;
    const button = el("button", {
      class: "doubt",
      attrs: {
        type: "button",
        "aria-expanded": String(openDoubt === key),
        "aria-controls": popId,
        "aria-label": doubtLabel({ text, field, others: n, why: mark.why }),
        "data-focus": key,
      },
    }, [text === "" ? "∅" : text, el("sup", { text: String(n), attrs: { "aria-hidden": "true" } })]);
    button.addEventListener("click", () => {
      openDoubt = openDoubt === key ? null : key;
      typing = null;
      render(openDoubt === key ? key + ":0" : key);
    });
    const wrap = el("span", { class: "doubt-wrap" }, [button]);
    if (openDoubt !== key) return wrap;

    const choose = (replacement: string): void => setEdited(record, blocks.map((x, i) => (i === b ? resolveDoubt(x, index, replacement) : x)), record.id + ":" + b);
    const items: HTMLElement[] = mark.alternatives.map((alt, i) => {
      const choice = el("button", { text: alt === "" ? "(nothing)" : alt, attrs: { type: "button", "data-focus": key + ":" + i } });
      choice.addEventListener("click", () => choose(alt));
      return el("li", {}, [choice]);
    });
    if (typing === key) {
      const input = el("input", { attrs: { type: "text", value: mark.read, "aria-label": "The right reading", "data-focus": key + ":typed" } });
      const save = el("button", { text: "Use this", attrs: { type: "button" } });
      save.addEventListener("click", () => choose(input.value));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          choose(input.value);
        }
      });
      items.push(el("li", { class: "typed" }, [input, save]));
    } else {
      const type = el("button", { text: "Type it", attrs: { type: "button", "data-focus": key + ":" + mark.alternatives.length } });
      type.addEventListener("click", () => {
        typing = key;
        render(key + ":typed");
      });
      items.push(el("li", {}, [type]));
    }
    const pop = el("div", { class: "doubt-pop", attrs: { id: popId, role: "group", "aria-label": othersLabel(text, field) } }, [
      el("ul", {}, items),
    ]);
    pop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        openDoubt = null;
        typing = null;
        render(key);
      }
    });
    wrap.append(pop);
    return wrap;
  }

  /** The field as runs of text and doubt buttons; line breaks stay line breaks. */
  function segments(record: ReadingRecord, blocks: readonly Block[], b: number, field: Field): (Node | string)[] {
    const block = blocks[b]!;
    const out: (Node | string)[] = [];
    for (const seg of splitDoubts(block[field] ?? "", block.doubts, field)) {
      if (seg.doubt !== undefined) {
        out.push(doubtButton(record, blocks, b, field, seg.text, seg.doubt));
        continue;
      }
      seg.text.split("\n").forEach((line, i) => {
        if (i > 0) out.push(el("br"));
        if (line !== "") out.push(line);
      });
    }
    return out;
  }

  // ---- a block ----

  function toggle(label: string, on: boolean, key: string, flip: () => void): HTMLButtonElement {
    const b = el("button", { text: label, attrs: { type: "button", "aria-pressed": String(on), "data-focus": key } });
    b.addEventListener("click", () => {
      flip();
      render(key);
    });
    return b;
  }

  function handPicture(block: Block, key: string): Element {
    const pic = drawInHand({ block, blockId: key, size: 28, ...(hand ? { hand } : {}), variation: variations.get(key) ?? 0 });
    const svg = document.createElementNS(SVG_NS, "svg");
    let maxX = 1;
    let maxY = 1;
    const draw = (strokes: readonly Stroke[], profile: WidthProfile | undefined): void => {
      for (const stroke of strokes) {
        const out = strokePath(stroke, profile ? { profile } : {});
        if (out.bounds) {
          maxX = Math.max(maxX, out.bounds.maxX);
          maxY = Math.max(maxY, out.bounds.maxY);
        }
        const p = document.createElementNS(SVG_NS, "path");
        p.setAttribute("d", out.d);
        p.setAttribute("fill", "currentColor");
        svg.append(p);
      }
    };
    if (pic.kind === "text") draw(pic.written.strokes, pic.written.widthProfile);
    else {
      draw(pic.math.strokes, pic.math.profile);
      maxX = Math.max(maxX, pic.math.width - 6);
      maxY = Math.max(maxY, pic.math.height - 6);
      for (const t of pic.math.texts) {
        const n = document.createElementNS(SVG_NS, "text");
        n.setAttribute("x", t.x.toFixed(1));
        n.setAttribute("y", t.y.toFixed(1));
        n.setAttribute("font-size", t.size.toFixed(1));
        n.textContent = t.text;
        svg.append(n);
      }
    }
    const w = Math.ceil(maxX + 6);
    const h = Math.ceil(maxY + 6);
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", handLabel(block) + (hand ? "" : " (the built-in hand; make your own on the My hand page)"));
    svg.classList.add("hand");
    const again = el("button", { text: "New variation", attrs: { type: "button", "data-focus": key + ":variation" } });
    again.addEventListener("click", () => {
      variations.set(key, (variations.get(key) ?? 0) + 1);
      render(key + ":variation");
      announce("Written again, a little differently.");
    });
    return el("div", { class: "hand-wrap" }, [svg, again]);
  }

  function blockView(record: ReadingRecord, blocks: readonly Block[], b: number, step?: { readonly mark: StepMark; readonly line: number }): HTMLElement {
    const block = blocks[b]!;
    const key = record.id + ":" + b;
    const count = shownDoubts(block);
    const head = el("div", { class: "block-head" }, [el("span", { class: "kind", text: KIND_NAMES[block.kind] })]);
    if (count > 0) head.append(el("span", { class: "count", text: count + (count === 1 ? " doubt" : " doubts") }));
    const markView = step ? stepMarkView(step.mark, step.line) : null;
    if (markView) head.append(markView);
    const body = el("div", { class: "block-body" });
    if (block.latex !== undefined && block.kind === "math") {
      const svg = rawShown.has(key) ? null : mathSvg({ latex: block.latex, em: 22 });
      if (svg) {
        body.append(svg);
        const doubtsOnly = splitDoubts(block.latex, block.doubts, "latex").filter((s) => s.doubt !== undefined);
        if (doubtsOnly.length > 0) {
          body.append(el("p", { class: "doubt-line" }, ["Unsure: ", ...doubtsOnly.map((s) => doubtButton(record, blocks, b, "latex", s.text, s.doubt!))]));
        }
      } else {
        body.append(el("code", { class: "latex" }, segments(record, blocks, b, "latex")));
      }
    }
    if (block.text !== undefined) body.append(el("p", { class: "text" }, segments(record, blocks, b, "text")));
    const controls = el("div", { class: "block-controls" });
    if (block.latex !== undefined && block.kind === "math") {
      controls.append(toggle("LaTeX", rawShown.has(key), key + ":raw", () => (rawShown.has(key) ? rawShown.delete(key) : rawShown.add(key))));
    }
    if (block.kind !== "figure") {
      controls.append(toggle("In my hand", inHandNow(key), key + ":hand", () => {
        askHand();
        if (allInHand) {
          // Turning one block off while the whole page is in hand leaves the others on.
          allInHand = false;
          for (const r of records) blocksOf(r).forEach((x, i) => x.kind !== "figure" && handShown.add(r.id + ":" + i));
        }
        if (handShown.has(key)) handShown.delete(key);
        else handShown.add(key);
      }));
    }
    const article = el("article", { class: "block", attrs: { tabindex: "-1", "data-focus": key, "aria-label": KIND_NAMES[block.kind] + " block" } }, [head, body, controls]);
    if (block.kind !== "figure" && inHandNow(key)) article.append(handPicture(block, key));
    return article;
  }

  function correctBar(record: ReadingRecord): HTMLElement | null {
    const blocks = edits.get(record.id);
    if (!blocks) return null;
    if (localOnly.has(record.id)) return el("p", { class: "note", text: "This server does not keep corrections yet; the change shows on this page only." });
    const send = async (reason: CorrectReason): Promise<void> => {
      const answer = await postJson(correctPath(record.id), correctBody(blocks, reason));
      if (ok(answer)) {
        records = records.map((r) => (r.id === record.id ? { ...r, corrected: { blocks } } : r));
        edits.delete(record.id);
        render(record.id + ":0");
        announce(reason === "misread" ? "Saved. The reader will learn from this." : "Saved as a change to your work.");
      } else if (answer.status === 404 && !isMissingReading(answer.body)) {
        localOnly.add(record.id);
        render(record.id + ":0");
        announce("This server does not keep corrections yet. The change shows on this page only.");
      } else {
        announce(isMissingReading(answer.body) ? "The server no longer has this reading; the change shows on this page only." : "The correction was not saved. Try again.");
      }
    };
    const wrong = el("button", { text: "The reader got it wrong", attrs: { type: "button", "data-focus": record.id + ":misread" } });
    const mine = el("button", { text: "I changed my work", attrs: { type: "button", "data-focus": record.id + ":mine" } });
    wrong.addEventListener("click", () => void send("misread"));
    mine.addEventListener("click", () => void send("my-change"));
    return el("div", { class: "correct-bar", attrs: { role: "group", "aria-label": "What changed" } }, [el("span", { text: "Which was it?" }), wrong, mine]);
  }

  // ---- the panel ----

  function render(focusKey?: string): void {
    const want = focusKey ?? (document.activeElement as HTMLElement | null)?.dataset?.focus;
    const views: HTMLElement[] = [];
    for (const record of records) {
      const blocks = blocksOf(record);
      const group = el("div", { class: "reading-group", attrs: { "data-reading": record.id } });
      const lines = mathLines(blocks);
      const check = lines ? steps.result(record.id, lines) : undefined;
      let line = 0;
      blocks.forEach((block, b) => {
        const mark = check && block.kind !== "crossed-out" ? check.marks[line++] : undefined;
        group.append(blockView(record, blocks, b, mark ? { mark, line } : undefined));
      });
      if (lines) group.append(steps.bar(record.id, lines));
      const bar = correctBar(record);
      if (bar) group.append(bar);
      views.push(group);
    }
    holder.replaceChildren(...views);
    empty.hidden = records.length > 0;
    place();
    if (want) {
      const target = holder.querySelector<HTMLElement>('[data-focus="' + CSS.escape(want) + '"]') ??
        holder.querySelector<HTMLElement>('[data-focus="' + CSS.escape(want.split(":").slice(0, 2).join(":")) + '"]');
      target?.focus();
    }
  }

  function place(): void {
    const groups = [...holder.querySelectorAll<HTMLElement>(".reading-group")];
    if (!wide?.matches) {
      for (const g of groups) g.style.top = "";
      holder.style.minHeight = "";
      return;
    }
    // A group sits at the ink of its first block; the blocks inside follow one another.
    const tops = groups.map((g) => {
      const record = records.find((r) => r.id === g.dataset.reading);
      if (!record) return 0;
      const first = inkTops({ reading: record.id, readBox: record.box, blocks: blocksOf(record) })[0];
      return first?.inkTop ?? record.box.y;
    });
    const heights = groups.map((g) => g.offsetHeight);
    const at = stackTops({ tops, heights, gap: GAP });
    groups.forEach((g, i) => (g.style.top = at[i] + "px"));
    const bottom = Math.max(0, ...at.map((t, i) => t + (heights[i] ?? 0)));
    holder.style.minHeight = bottom + "px";
  }

  wide?.addEventListener("change", place);
  panel.addEventListener("focusout", () => {
    // A doubt list closes when the focus leaves the panel.
    requestAnimationFrame(() => {
      if (openDoubt !== null && !panel.contains(document.activeElement)) {
        openDoubt = null;
        typing = null;
        render();
      }
    });
  });

  return {
    async load() {
      const answer = await getJson(API_READINGS + "?page=" + encodeURIComponent(page));
      if (ok(answer)) {
        const got = parseReadings(answer.body).filter((r) => r.page === "" || r.page === page);
        const fresh = records.filter((r) => !got.some((g) => g.id === r.id));
        records = [...got, ...fresh];
        render();
      } else if (answer.status === 404) {
        empty.textContent = "This server does not keep readings yet; what you read now shows until the page closes.";
      }
    },
    add(record) {
      records = [...records.filter((r) => r.id !== record.id), record];
      render();
    },
    records: () => records,
    place,
    wholePageInHand(on) {
      allInHand = on;
      if (!on) handShown.clear();
      if (on) askHand();
      render();
    },
  };
}
