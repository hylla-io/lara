/**
 * The notebook's agent: the tutor in a side sheet beside the page (the right third on an iPad, so the canvas stays
 * usable; a bottom sheet on a phone), opened on request from the ≡ menu ("Ask about this page") or a section's card
 * ("Ask about this"). It carries the place as a chip ("This page", "This section"), sends only the converted text of
 * that place (note-ask.ts), says in one line what is sent and to whom, and keeps one conversation per page or section
 * (the server keys it by the note). Ink not converted yet sends nothing: one calm line says so, and there is no box.
 * Nothing of it is on the canvas at rest.
 */
import type { TutorBlockView } from "lara-delat";
import { canvasIcon } from "./canvas-icons.ts";
import { announce, el, getJson, postJson } from "./dom.ts";
import { fitDisplayMath, inlineMathNodes } from "./math-inline.ts";
import { type NoteRead, noteAskBody, noteStatePath, noteWhyNot, placeWords, readWho, sendsLine } from "./note-ask.ts";
import { routeLine } from "./route-view.ts";
import { needsMacWords } from "./transport.ts";
import { mountSpeechButton } from "./speech-button.ts";
import { pieceNode, type ReplyNames } from "./tutor-blocks.ts";
import { creditBox } from "./credit-view.ts";
import { notYetCredited } from "./credit-data.ts";
import { humanWho } from "lara-delat";
import { distinctTurns, API_TUTOR_ASK, askFailure, asTutorReply, asTutorState, followUps, tutorPieces, type Turn, tutorWho } from "./tutor-data.ts";

/** Where the sheet asks: a page, or one of its sections, with what can be sent of it. */
export interface NoteAt {
  readonly page: string;
  readonly section?: string;
  readonly read: NoteRead;
  /** For a section not converted yet: opens its convert sheet, the sheet's one primary action. */
  readonly convert?: () => void;
}

/** The Explain side of the Agent sheet speaks as the Agent, the name over the sheet. */
const WHO = "Agent";

export interface NoteTutor {
  /** Opens the sheet at a place (a new place reads that place's kept turns); the focus goes into it. */
  open(at: NoteAt, opener: HTMLElement | null): void;
  close(): void;
  readonly isOpen: boolean;
  readonly element: HTMLElement;
}

const NO_NAMES: ReplyNames = { concept: () => undefined, book: () => undefined };
const sameAt = (a: NoteAt | null, b: NoteAt): boolean => a !== null && a.page === b.page && a.section === b.section;

export function createNoteTutor(root: HTMLElement): NoteTutor {
  const chip = el("span", { class: "chip nt-place" });
  const close = el("button", { class: "btn icon quiet", attrs: { type: "button", "aria-label": "Close the agent", "data-act": "close-tutor" } }, [canvasIcon("close", true)]);
  const head = el("div", { class: "nt-head" }, [el("h2", { text: "Agent", attrs: { id: "note-tutor-h" } }), chip, close]);
  const lede = el("p", { class: "nt-lede", attrs: { role: "status" } });
  const thread = el("ol", { class: "thread nt-thread", attrs: { "aria-label": "Conversation" } });
  const box = el("textarea", { attrs: { id: "note-q", rows: "2", maxlength: "2000", autocomplete: "off", enterkeyhint: "send" } });
  const ask = el("button", { class: "btn primary", text: "Ask", attrs: { type: "submit", id: "note-ask" } });
  const goes = el("p", { class: "small muted goes", attrs: { id: "note-goes" } });
  // A section not converted yet: the calm line, and Convert as the one thing to do.
  const convert = el("button", { class: "btn primary", text: "Convert this section", attrs: { type: "button", "data-act": "convert-section" } });
  const convertRow = el("div", { class: "btns nt-convert" }, [convert]);
  const form = el("form", { class: "field nt-form", attrs: { id: "note-form", "aria-describedby": "note-goes" } }, [box, ask]);
  // Where the text goes: the model in the line, OpenRouter and the companies behind a closed "Where it goes".
  const goesRoute = routeLine(goes);
  const sheet = el("aside", { class: "note-tutor p-tutor", attrs: { id: "note-tutor", "aria-labelledby": "note-tutor-h" } }, [head, lede, convertRow, thread, form, goes, goesRoute.details]);
  sheet.hidden = true;
  root.append(sheet);

  let at: NoteAt | null = null;
  // Talk to the tutor: the words land in the box; the place's converted text helps spell its names.
  mountSpeechButton(box, { before: ask, after: form, context: () => (at !== null && at.read.kind === "text" ? at.read.text : "") });
  let opener: HTMLElement | null = null;
  let turns: Turn[] = [];
  let on = false;
  let who: string | null = null;
  let busy = false;
  let reads = 0;

  const turnNode = (t: Turn, last: boolean, credited: Set<string>): HTMLLIElement => {
    if (t.who === "you") return el("li", { class: "msg you" }, [el("div", { class: "who", text: "You" }), el("div", { class: "body" }, inlineMathNodes(t.text))]);
    const hints = t.blocks.filter((b) => b.kind === "hint").length;
    const pieces = tutorPieces(t.blocks, NO_NAMES);
    const body = el("div", { class: "body" }, pieces.map((p) => pieceNode(p, hints, NO_NAMES)));
    // The books it points at or quotes, each credited once in the sheet.
    const credit = creditBox(notYetCredited(t.credits ?? [], credited), "pointer");
    if (credit !== null) body.append(credit);
    // A note that holds a problem is hinted like a course problem: the next asks are offered the same way.
    if (last && on && at !== null && at.read.kind === "text") {
      const asks = followUps(t, { note: at.page + (at.section !== undefined ? "/" + at.section : "") }).map((f) => {
        const b = el("button", { class: "btn", text: f.label, attrs: { type: "button" } });
        b.addEventListener("click", () => void send(f.question));
        return b;
      });
      if (asks.length > 0) body.append(el("div", { class: "btns", attrs: { role: "group", "aria-label": "Ask on" } }, asks));
    }
    return el("li", { class: "msg tutor" }, [el("div", { class: "who", text: tutorWho(t.blocks, WHO) }), body]);
  };

  const draw = (why: string | null): void => {
    if (at === null) return;
    const section = at.section !== undefined;
    chip.textContent = placeWords(section);
    box.setAttribute("aria-label", "Your question about this " + (section ? "section" : "page"));
    // A question asked again with the same answer shows once.
    const shownTurns = distinctTurns(turns);
    const credited = new Set<string>();
    thread.replaceChildren(...shownTurns.map((t, i) => turnNode(t, i === shownTurns.length - 1, credited)));
    thread.hidden = shownTurns.length === 0;
    requestAnimationFrame(() => fitDisplayMath(thread));
    const cannot = noteWhyNot(at.read, section);
    const shown = why ?? cannot;
    lede.textContent = shown ?? "";
    lede.hidden = shown === null;
    convertRow.hidden = !(at.read.kind === "unconverted" && section && at.convert !== undefined && why === null);
    form.hidden = !on || cannot !== null;
    goes.hidden = form.hidden;
    goesRoute.set(sendsLine(section, who));
  };

  const load = async (): Promise<void> => {
    if (at === null) return;
    const mine = ++reads;
    const res = await getJson(noteStatePath(at.page, at.section));
    if (mine !== reads || at === null) return;
    const s = res.status === 200 ? asTutorState(res.body) : null;
    on = s?.on === true;
    turns = s?.turns ?? [];
    // The model by its name, never its id.
    const named = readWho(res.body);
    who = named === null ? null : humanWho(named);
    draw(s === null ? needsMacWords("The tutor cannot be reached just now. Try again in a moment.") : on ? null : (s.reason ?? "The tutor is not switched on yet."));
    thread.lastElementChild?.scrollIntoView({ block: "nearest" });
  };

  const send = async (asked0?: string): Promise<void> => {
    if (busy || at === null || at.read.kind !== "text") return;
    const asked = at;
    const note = { page: asked.page, ...(asked.section !== undefined ? { section: asked.section } : {}), text: at.read.text };
    if (asked0 !== undefined) box.value = asked0;
    const made = noteAskBody(box.value, note);
    if ("problem" in made) {
      draw(made.problem);
      box.focus();
      return;
    }
    const question = box.value.trim();
    busy = true;
    ask.setAttribute("aria-disabled", "true");
    // A read of the talk still out is from before this question: it no longer counts.
    reads++;
    const mineTurn: Turn = { who: "you", text: question };
    turns.push(mineTurn);
    draw(null);
    const waiting = el("li", { class: "msg tutor" }, [el("div", { class: "who", text: WHO }), el("div", { class: "body thinking" }, [el("span", { class: "spin", attrs: { "aria-hidden": "true" } }), "Thinking…"])]);
    thread.append(waiting);
    waiting.scrollIntoView({ block: "nearest" });
    const res = await postJson(API_TUTOR_ASK, made.body);
    busy = false;
    ask.setAttribute("aria-disabled", "false");
    waiting.remove();
    // The person moved to another place meanwhile: that place's turns are shown, this answer is kept by the server.
    if (!sameAt(at, asked)) return;
    const reply = res.status === 200 ? asTutorReply(res.body) : null;
    if (reply === null || !reply.on) {
      turns = turns.filter((t) => t !== mineTurn);
      draw(reply && !reply.on ? reply.reason : res.status === null ? needsMacWords(askFailure(res.status, res.body)) : askFailure(res.status, res.body));
      return;
    }
    box.value = "";
    // The sheet was closed and opened here again meanwhile, and the talk read since may hold this answer already or not: it is read again.
    if (!turns.includes(mineTurn)) return load();
    turns.push({ who: "tutor", blocks: reply.blocks as TutorBlockView[], hintLevel: reply.hintLevel, gaveAnswer: reply.gaveAnswer, ...(reply.credits !== undefined ? { credits: reply.credits } : {}) });
    draw(null);
    thread.lastElementChild?.scrollIntoView({ block: "nearest" });
    announce(tutorWho(reply.blocks, WHO) + ": " + (thread.lastElementChild?.querySelector(".body")?.textContent ?? ""));
  };

  const shut = (): void => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    root.classList.remove("tutor-open");
    reads++;
    const back = opener;
    opener = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void send();
  });
  box.addEventListener("keydown", (e) => {
    // Enter asks; Shift-Enter starts a new line.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  });
  close.addEventListener("click", shut);
  convert.addEventListener("click", () => {
    const go = at?.convert;
    // The convert sheet takes over: this sheet closes without sending the focus back to its opener.
    opener = null;
    shut();
    go?.();
  });
  sheet.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      shut();
    }
  });

  return {
    open(next, from) {
      const moved = !sameAt(at, next);
      at = next;
      opener = from;
      if (moved) {
        turns = [];
        on = false;
        box.value = "";
      }
      sheet.hidden = false;
      root.classList.add("tutor-open");
      draw(null);
      // Until the server answers, no box: nothing can be asked that cannot be answered.
      if (moved) form.hidden = goes.hidden = true;
      close.focus({ preventScroll: true });
      // Once the box shows, the focus moves into it, unless the person has gone on elsewhere.
      void load().then(() => {
        if (!form.hidden && document.activeElement === close) box.focus({ preventScroll: true });
      });
    },
    close: shut,
    get isOpen() {
      return !sheet.hidden;
    },
    element: sheet,
  };
}
