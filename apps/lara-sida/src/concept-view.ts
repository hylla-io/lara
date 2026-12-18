/**
 * One concept, from GET /api/concept/<id>: its three depths, what it needs and what it opens up as
 * links, its problems by difficulty with a way to work each on a new notebook page, its sources,
 * and the four self-grades that POST /api/mastery. Answers and solutions are never shown here.
 */
import { pageLabel, parsePageReply } from "./api.ts";
import { announce, el, getJson, must, ok, postJson } from "./dom.ts";
import { kartaBlocksView } from "./karta-blocks-view.ts";
import {
  API_MASTERY, API_PAGES_NEW, type ConceptPage, type ConceptProblem, conceptHref, conceptPath, difficultyLabel, GRADE_NAMES, GRADES,
  type Grade, mapFailure, masteryBody, masteryMessage, newPageBody, parseConcept, parseMastery, problemTitle, spanText,
} from "./map-data.ts";

const EVIDENCE_WORDS: Readonly<Record<string, string>> = {
  source: "read in a source",
  checked: "checked by a person",
  inferred: "proposed by an agent and not checked",
  "not-proven": "not proven",
};

let sectionCount = 0;
function section(title: string, children: readonly (Node | string)[]): HTMLElement {
  const id = "concept-part-" + ++sectionCount;
  return el("section", { attrs: { "aria-labelledby": id } }, [el("h2", { text: title, attrs: { id } }), ...children]);
}

/** The button names its problem through the statement shown above it, so each of many is told apart. */
function workButton(problem: ConceptProblem, statementId: string): HTMLElement {
  const title = problemTitle(problem);
  const button = el("button", { text: "Work this on a page", attrs: { type: "button", "aria-describedby": statementId } });
  const status = el("p", { class: "note", attrs: { role: "status" } });
  button.addEventListener("click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    const answer = await postJson(API_PAGES_NEW, newPageBody(title));
    const made = ok(answer) ? parsePageReply(answer.body) : undefined;
    button.setAttribute("aria-disabled", "false");
    if (made) {
      announce("Opening the page " + pageLabel(made) + ".");
      location.assign("/?page=" + encodeURIComponent(made.id));
      return;
    }
    status.textContent = answer.status === 404 ? "This server cannot make new pages yet." : answer.status === null ? "The server cannot be reached right now." : "The page was not made. Try again.";
  });
  return el("div", { class: "work" }, [button, status]);
}

function gradeGroup(concept: string): HTMLElement {
  const status = el("p", { class: "note", attrs: { role: "status" } });
  const buttons = GRADES.map((grade: Grade) => {
    const b = el("button", { text: GRADE_NAMES[grade], attrs: { type: "button" } });
    b.addEventListener("click", async () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      for (const x of buttons) x.setAttribute("aria-disabled", "true");
      status.textContent = "Saving…";
      const answer = await postJson(API_MASTERY, masteryBody(concept, grade));
      for (const x of buttons) x.setAttribute("aria-disabled", "false");
      const reply = ok(answer) ? parseMastery(answer.body) : undefined;
      status.textContent = reply ? masteryMessage({ concept, grade, reply, now: Date.now() }) : ok(answer) ? "Saved." : mapFailure(answer.status, "grade", answer.body);
    });
    return b;
  });
  return el("div", {}, [
    el("p", { text: "After you have worked with it: how well did you recall it?" }),
    el("div", { class: "grades", attrs: { role: "group", "aria-label": "Grade yourself" } }, buttons),
    status,
  ]);
}

function conceptView(c: ConceptPage): HTMLElement[] {
  const meta = [c.kind, EVIDENCE_WORDS[c.evidence]].filter((x): x is string => x !== undefined && x !== "").join(", ");
  const out: HTMLElement[] = [el("h1", { text: c.title, attrs: { id: "concept-title" } })];
  if (meta !== "") out.push(el("p", { class: "meta", text: meta[0]!.toUpperCase() + meta.slice(1) + "." }));
  if (c.aliases.length > 0) out.push(el("p", { class: "meta", text: "Also called " + c.aliases.join(", ") + "." }));

  out.push(section("In one line", [el("p", { class: "one-line", text: c.oneLine || "No line is written for this concept." })]));
  if (c.short !== "") out.push(section("In short", [el("p", { text: c.short })]));
  if (c.deep.length > 0) out.push(section("In depth", kartaBlocksView(c.deep)));

  const link = (r: { id: string; title: string; one_line: string }, tag: string): HTMLElement =>
    el("li", {}, [el("a", { text: r.title, attrs: { href: conceptHref(r.id) } }), r.one_line ? ": " + r.one_line : "", tag ? " " : "", tag ? el("strong", { text: tag }) : ""]);
  out.push(section("Needs first", [
    c.prerequisites.length === 0
      ? el("p", { text: "Nothing: this is a starting point." })
      : el("ul", { class: "links" }, c.prerequisites.map((p) => link(p, p.mastered ? "(mastered)" : ""))),
  ]));
  if (c.unlocks.length > 0) out.push(section("Opens up", [el("ul", { class: "links" }, c.unlocks.map((u) => link(u, u.readyAfter ? "(ready once this is mastered)" : "")))]));

  if (c.problems.length > 0) {
    out.push(section("Problems", c.problems.flatMap((g) => [
      el("h3", { text: difficultyLabel(g.difficulty) }),
      el("ul", { class: "problems" }, g.problems.map((p) => {
        const statementId = "problem-" + ++sectionCount;
        return el("li", {}, [el("div", { class: "statement", attrs: { id: statementId } }, kartaBlocksView(p.statement)), workButton(p, statementId)]);
      })),
    ])));
  }
  if (c.sources.length > 0) {
    out.push(section("Sources", [el("ul", {}, c.sources.map((s) => el("li", {}, [el("cite", { text: s.title }), s.spans.length > 0 ? ": " + s.spans.map(spanText).join("; ") : ""])))]));
  }
  out.push(section("How well do you know it?", [gradeGroup(c.id)]));
  return out;
}

export async function initConcept(id: string): Promise<void> {
  const article = must<HTMLElement>("#concept");
  const note = must<HTMLElement>("#map-note");
  article.hidden = false;
  const answer = await getJson(conceptPath(id));
  const concept = ok(answer) ? parseConcept(answer.body) : undefined;
  const back = el("p", {}, [el("a", { text: "Back to the map", attrs: { href: "/map.html" } })]);
  if (!concept) {
    note.textContent = ok(answer) ? "The server's answer about this concept could not be read." : mapFailure(answer.status, "concept", answer.body);
    article.replaceChildren(back);
    return;
  }
  document.title = "Lära: " + concept.title;
  article.replaceChildren(back, ...conceptView(concept));
  must<HTMLElement>("#concept-title").setAttribute("tabindex", "-1");
  must<HTMLElement>("#concept-title").focus();
}
