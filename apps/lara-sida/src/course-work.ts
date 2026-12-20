/**
 * The course's two working screens, drawn from their one answer each: a problem (its statement,
 * one way to answer, hints one at a time) and a game. Answers go to POST /api/course/answer and
 * hints to POST /api/course/hint; the server never sends an answer value, so none is shown before
 * it is earned. Course text goes in as text, never as HTML.
 */
import type { AnswerReply, CourseBlock, GameBody, ProblemBody, SetSource } from "lara-delat";
import { blocksView } from "./content-views.ts";
import { API_COURSE_ANSWER, API_COURSE_HINT, answerInput, asAnswer, asHint, bookPlace, GAME_WORDS, hintsLeft, nextRoute, routeHash, sendFailure, tutorHref, verdictWords } from "./course-data.ts";
import { el, postJson } from "./dom.ts";
import { API_COURSE_LEAN, CHECK_WITH_LEAN, CLAIM_HINT, CLAIM_LABEL, claimLine, leanBody } from "./proof-lean.ts";
import { inApplet, macReachable, NEEDS_MAC, onMacChange } from "./transport.ts";

export interface WorkContext {
  readonly say: (text: string) => void;
  readonly changed: () => void;
  /** Whether the tutor can be asked; when not, nothing offers to. */
  readonly tutorOn: boolean;
}

let ids = 0;
const uid = (p: string): string => p + "-" + ++ids;

const failed = sendFailure;

/** The verdict line, and the way on after a right answer. */
function verdictBox(): { box: HTMLElement; show(reply: AnswerReply | null, status: number | null): void } {
  const line = el("p", { class: "verdict", attrs: { role: "status" } });
  const next = el("div", { class: "btns" });
  const box = el("div", { class: "sect verdict-box" }, [line, next]);
  return {
    box,
    show(reply, status) {
      next.replaceChildren();
      if (reply === null) {
        line.className = "verdict bad";
        line.textContent = failed(status);
        return;
      }
      line.className = "verdict " + (reply.verdict === "right" ? "ok" : reply.verdict === "wrong" ? "bad" : "");
      line.textContent = verdictWords(reply);
      if (reply.verdict === "right" && reply.next) next.append(el("a", { class: "btn", text: "Next: " + reply.next.title, attrs: { href: routeHash(nextRoute(reply.next)) } }));
    },
  };
}

/** A hint button that asks for the next stored hint, and the hints so far. */
function hintsBox(body: (n: number) => Record<string, unknown>, count: number, ctx: WorkContext): HTMLElement | null {
  if (count <= 0) return null;
  let shown = 0;
  const list = el("div", { class: "hints" });
  const left = el("span", { class: "small muted", text: hintsLeft(count, 0) });
  const button = el("button", { class: "btn", attrs: { type: "button" } }, ["A hint ", left]);
  const status = el("p", { class: "small muted", attrs: { role: "status" } });
  button.addEventListener("click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    const answer = await postJson(API_COURSE_HINT, JSON.stringify(body(shown)));
    button.setAttribute("aria-disabled", "false");
    const hint = answer.status === 200 ? asHint(answer.body) : null;
    if (!hint) {
      status.textContent = failed(answer.status);
      return;
    }
    status.textContent = "";
    shown = hint.n + 1;
    ctx.changed();
    list.append(el("div", { class: "card sunk hint" }, [el("p", { class: "small muted", text: "Hint " + shown + " of " + hint.hintCount }), ...blocksView(hint.hint)]));
    ctx.say("Hint " + shown + " of " + hint.hintCount + ".");
    if (shown >= hint.hintCount) button.remove();
    else left.textContent = hintsLeft(hint.hintCount, shown);
  });
  return el("div", { class: "sect" }, [list, el("div", { class: "btns" }, [button]), status]);
}

// ---- a problem set's text --------------------------------------------------------------------------

/** The quiet line under a statement his copy likely damaged: its words, then "See the original." as the link to the source. */
export const DAMAGED_WORDS = "This copy may have lost exponents or fractions.";
export const DAMAGED_SEE = "See the original.";

/** A link's host for its words: "imo-official.org"; the address itself when it does not read. */
function hostOf(link: string): string {
  try {
    return new URL(link).host.replace(/^www\./u, "");
  } catch {
    return link;
  }
}

/**
 * The statement of a problem set's problem, as the server read it: from his own copy, from the
 * course when the source may be shared, or, when the file is not on the Mac, its name and where
 * the text is. Then one quiet line: where it comes from, and where it is published.
 */
export function setStatement(statement: readonly CourseBlock[], from: SetSource, name: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (statement.length > 0) {
    out.push(...blocksView(statement));
    // His copy may have lost exponents or fractions: one quiet line, and the way to the original.
    if (from.damaged === true) {
      const warn = el("p", { class: "small muted set-damaged", text: DAMAGED_WORDS });
      if (from.link !== null) warn.append(" ", el("a", { text: DAMAGED_SEE, attrs: { href: from.link, target: "_blank", rel: "noopener noreferrer" } }));
      out.push(warn);
    }
  } else {
    out.push(el("p", { text: name }));
    out.push(el("p", { class: "muted", text: from.copy === "changed" ? "Your copy, " + from.file + ", no longer holds this problem." : "The text is in " + from.file + ", which is not on this Mac." }));
  }
  const line = el("p", { class: "small muted set-from", text: (from.copy === "own" ? "From your own copy of " : "From ") + from.title });
  if (from.link !== null) line.append(" · ", el("a", { text: hostOf(from.link), attrs: { href: from.link, target: "_blank", rel: "noopener noreferrer" } }));
  out.push(line);
  return out;
}

// ---- a problem -----------------------------------------------------------------------------------

/** The last step of a set problem's trail: its title without the unit's ("IMO 1990 · Problem 6" in "IMO 1990" is "Problem 6"). */
export function problemTail(title: string, unitTitle: string): string {
  return title.startsWith(unitTitle + " · ") ? title.slice(unitTitle.length + 3) : title;
}

export function drawProblem(p: ProblemBody, ctx: WorkContext): Node[] {
  const titleId = uid("p");
  // A set's problem is named by its place ("IMO 1976 · Problem 2"), said once: the place is the tab, with no "Problem" before it.
  const tabs = el("div", { class: "tabs", attrs: { "aria-hidden": "true" } }, [el("span", { class: "on", text: (p.from ? p.title : "Problem") + (p.done ? " · done" : "") })]);
  // A set problem's source is said once, under the statement; a book's problem names its book here.
  if (!p.from && p.book) tabs.append(el("span", { text: p.book.section ? p.book.title + " · " + bookPlace(p.book.section.split(" / ").pop() ?? null) : p.book.title }));
  const card = el("section", { class: "index problem-card", attrs: { "aria-labelledby": titleId } }, [
    tabs,
    el("h1", { class: "sr", text: p.from ? p.title : "Problem: " + p.title, attrs: { id: titleId, tabindex: "-1" } }),
    el("div", { class: "q" }, p.from ? setStatement(p.statement, p.from, p.title) : blocksView(p.statement)),
  ]);
  const out: Node[] = [card];
  const verdict = verdictBox();
  const kind = answerInput(p);
  const send = async (answer: unknown): Promise<void> => {
    const res = await postJson(API_COURSE_ANSWER, JSON.stringify({ problem: p.id, answer }));
    const reply = res.status === 200 ? asAnswer(res.body) : null;
    if (reply) ctx.changed();
    verdict.show(reply, res.status);
    ctx.say(verdict.box.textContent ?? "");
  };
  if (kind === "none" && p.answer.kind === "proof") {
    out.push(proofForm(p, ctx));
  } else if (kind === "none") {
    out.push(el("p", { class: "muted sect work-note", text: "Work this one on paper or in your notebook. An answer like this is not checked here." }));
  } else {
    const check = el("button", { class: "btn primary lg", text: "Check", attrs: { type: "submit" } });
    const form = el("form", { class: "sect answer" });
    if (kind === "choice") {
      const name = uid("choice");
      const legend = el("legend", { class: "sect-h", text: "Your answer" });
      const opts = (p.answer.options ?? []).map((o, i) => {
        const id = name + "-" + i;
        return el("li", {}, [el("input", { attrs: { type: "radio", name, id, value: o.id } }), el("label", { attrs: { for: id } }, blocksView(o.blocks))]);
      });
      form.append(el("fieldset", { class: "choices" }, [legend, el("ul", { class: "options" }, opts)]), el("div", { class: "btns" }, [check]));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const picked = form.querySelector<HTMLInputElement>("input:checked");
        if (!picked) {
          verdict.show({ verdict: "cannot-check", why: "Pick one first.", mastery: {}, next: null }, 200);
          return;
        }
        void send([picked.value]);
      });
    } else {
      const input = el("input", { attrs: { type: "text", name: "answer", "aria-label": "Your answer", autocomplete: "off", inputmode: kind === "number" ? "decimal" : "text", placeholder: kind === "number" ? "A number" : "An expression" } });
      form.append(el("div", { class: "field" }, [input, check]));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (v === "") {
          verdict.show({ verdict: "cannot-check", why: "Write an answer first.", mastery: {}, next: null }, 200);
          return;
        }
        if (kind === "number") {
          const n = Number(v.replace(",", "."));
          if (!Number.isFinite(n)) {
            verdict.show({ verdict: "cannot-check", why: "That is not a number.", mastery: {}, next: null }, 200);
            return;
          }
          void send(n);
        } else void send(v);
      });
    }
    out.push(form, verdict.box);
  }
  const hints = hintsBox((n) => ({ problem: p.id, n }), p.hintCount, ctx);
  if (hints) out.push(hints);
  if (ctx.tutorOn) out.push(el("div", { class: "btns sect" }, [el("a", { class: "btn", text: "Ask the tutor about it", attrs: { href: tutorHref({ problem: p.id }) } })]));
  return out;
}

/**
 * A problem whose answer is a proof: the learner's own words in a box, and beside it "Check with Lean", which turns a
 * claim from them into a Lean statement and says what Lean found, in the four sentences a Lean section says. Lean runs
 * on the Mac: inside Zephium with the Mac away, the button says so and sends nothing.
 */
function proofForm(p: ProblemBody, ctx: WorkContext): HTMLElement {
  const boxId = uid("claim");
  const hintId = uid("claim-hint");
  const box = el("textarea", { attrs: { id: boxId, name: "claim", rows: "3", autocomplete: "off", spellcheck: "false", maxlength: "2000", "aria-describedby": hintId } });
  const check = el("button", { class: "btn primary", text: CHECK_WITH_LEAN, attrs: { type: "submit", "data-act": "check-lean" } });
  const hint = el("p", { class: "small muted", text: CLAIM_HINT, attrs: { id: hintId } });
  const line = el("p", { class: "verdict", attrs: { role: "status" } });
  const away = (): boolean => inApplet() && macReachable() === false;
  const mark = (): void => {
    check.setAttribute("aria-disabled", String(away()));
    hint.textContent = away() ? NEEDS_MAC : CLAIM_HINT;
  };
  mark();
  onMacChange(mark);
  const form = el("form", { class: "sect answer proof-answer" }, [el("label", { class: "sect-h", text: CLAIM_LABEL, attrs: { for: boxId } }), el("div", { class: "claim-row" }, [box, check]), hint, line]);
  let busy = false;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    if (away()) {
      line.textContent = NEEDS_MAC;
      ctx.say(NEEDS_MAC);
      return;
    }
    const text = box.value.trim();
    if (text === "") {
      line.textContent = "Write a claim first.";
      return;
    }
    busy = true;
    check.setAttribute("aria-disabled", "true");
    check.textContent = "Checking…";
    const res = await postJson(API_COURSE_LEAN, leanBody(p.id, text));
    busy = false;
    check.textContent = CHECK_WITH_LEAN;
    mark();
    line.textContent = claimLine(res.status, res.body, NEEDS_MAC, away());
    ctx.say(line.textContent);
  });
  return form;
}

// ---- a game --------------------------------------------------------------------------------------

/** A game; another is the next game of its kind, offered once this one is answered. */
export function drawGame(g: GameBody, ctx: WorkContext, another: string | null = null): Node[] {
  const out: Node[] = [el("div", { class: "head" }, [el("p", { class: "eyebrow" }, [el("span", { class: "dot" }), "Game"]), el("h1", { text: GAME_WORDS[g.form], attrs: { tabindex: "-1" } })])];
  const verdict = verdictBox();
  const send = async (answer: unknown): Promise<void> => {
    const res = await postJson(API_COURSE_ANSWER, JSON.stringify({ game: g.id, answer }));
    const reply = res.status === 200 ? asAnswer(res.body) : null;
    verdict.show(reply, res.status);
    if (reply && reply.verdict !== "cannot-check" && another !== null) {
      verdict.box.querySelector(".btns")!.append(el("a", { class: "btn", text: "Another one", attrs: { href: routeHash({ kind: "game", id: another }) } }));
    }
    if (reply?.checked === "model") verdict.box.append(el("p", { class: "small muted", text: "The wrong step was named by the model, not proven." }));
    ctx.say(verdict.box.textContent ?? "");
  };
  const checkButton = (onCheck: () => void): HTMLElement => {
    const b = el("button", { class: "btn primary lg", text: "Check", attrs: { type: "button" } });
    b.addEventListener("click", onCheck);
    return el("div", { class: "btns sect" }, [b]);
  };
  const ask = (why: string): void => verdict.show({ verdict: "cannot-check", why, mastery: {}, next: null }, 200);

  switch (g.form) {
    case "what-does-this-need": {
      out.push(el("p", { class: "lede sect", text: "Which of these must you know before " + g.concept.title + "? Pick all that apply." }));
      const buttons = g.options.map((o) => {
        const b = el("button", { class: "btn opt", text: o.title, attrs: { type: "button", "aria-pressed": "false", "data-id": o.id } });
        b.addEventListener("click", () => b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")));
        return b;
      });
      out.push(el("div", { class: "opts", attrs: { role: "group", "aria-label": "What it needs" } }, buttons));
      out.push(checkButton(() => void send(buttons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.id))), verdict.box);
      break;
    }
    case "match-statement-to-name": {
      const selects = g.statements.map((s, i) => {
        const id = uid("match");
        const select = el("select", { attrs: { id } }, [el("option", { text: "Choose a name", attrs: { value: "" } }), ...g.names.map((n, j) => el("option", { text: n, attrs: { value: String(j) } }))]);
        return { row: el("li", { class: "match" }, [el("label", { text: s, attrs: { for: id } }), select]), select, i };
      });
      out.push(el("ol", { class: "matches sect" }, selects.map((x) => x.row)));
      out.push(checkButton(() => {
        const pairs = selects.filter((x) => x.select.value !== "").map((x) => [x.i, Number(x.select.value)]);
        if (pairs.length < selects.length) return ask("Give every statement a name first.");
        void send(pairs);
      }), verdict.box);
      break;
    }
    case "spot-the-wrong-step": {
      out.push(el("p", { class: "lede sect", text: g.claim }));
      const name = uid("step");
      const items = g.steps.map((s, i) => el("li", {}, [el("input", { attrs: { type: "radio", name, id: name + "-" + i, value: String(i) } }), el("label", { text: s, attrs: { for: name + "-" + i } })]));
      out.push(el("fieldset", { class: "choices sect" }, [el("legend", { class: "sect-h", text: "Which step is wrong?" }), el("ol", { class: "options" }, items)]));
      out.push(checkButton(() => {
        const picked = document.querySelector<HTMLInputElement>('input[name="' + name + '"]:checked');
        if (!picked) return ask("Pick a step first.");
        void send(Number(picked.value));
      }), verdict.box);
      break;
    }
    case "daily-puzzle":
    case "olympiad-of-the-week": {
      // The problem's real statement, read as the problem page reads it; its name alone when the server sent none.
      if (g.statement !== undefined && g.from !== undefined) {
        out.push(el("p", { class: "small muted sect", text: g.problem.title }), el("div", { class: "card q game-q" }, setStatement(g.statement, g.from, g.problem.title)));
      } else out.push(el("p", { class: "lede sect", text: g.problem.title }));
      out.push(el("div", { class: "btns sect" }, [el("a", { class: "btn primary lg", text: g.problem.done ? "Open it again" : "Open the problem", attrs: { href: routeHash({ kind: "problem", id: g.problem.id }) } })]));
      if (g.form === "olympiad-of-the-week") {
        const hints = hintsBox((n) => ({ game: g.id, n }), g.hintCount, ctx);
        if (hints) out.push(hints);
      }
      break;
    }
  }
  return out;
}
