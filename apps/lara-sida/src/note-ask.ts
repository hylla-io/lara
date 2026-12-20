/**
 * The notebook's agent, as plain data: what of a page or a section the tutor is sent (its converted text only, never
 * a picture of the ink), the place's words ("This page", "This section"), the one line that says what is sent and to
 * whom, the addresses and bodies of GET /api/tutor?note= and POST /api/tutor/ask, and the explainers made from a note
 * (the "explains" edges of GET /api/explainers/graph that end at it).
 */
import { humanWho } from "lara-delat";
import type { Region, RegionResult } from "./canvas-api.ts";
import { type NotePlace, NOTE_TEXT_MAX } from "./explainer-data.ts";
import { API_TUTOR, QUESTION_MAX } from "./tutor-data.ts";

export const NOTE_UNCONVERTED_SECTION = "Convert this section first, so the tutor can read it.";
export const NOTE_UNCONVERTED_PAGE = "Convert a section of this page first, so the tutor can read it.";
export const NOTE_PICTURE = "This section is kept as a picture. The tutor reads text only, so it cannot see it.";

/** A converted result as text: its words, its LaTeX, its Lean statement, its graph's labels; "" for a picture or nothing. */
export function resultText(res: RegionResult | undefined): string {
  if (res === undefined) return "";
  switch (res.kind) {
    case "text":
      return (res.text ?? "").trim();
    case "latex":
      return (res.latex ?? "").trim();
    case "lean":
      return (res.lean?.statement ?? res.latex ?? "").trim();
    case "graph": {
      const g = res.graph;
      if (!g) return "";
      const label = new Map(g.nodes.map((n) => [n.id, n.label] as const));
      const edges = g.edges.map((e) => (label.get(e.from) ?? e.from) + " -> " + (label.get(e.to) ?? e.to) + (e.label ? " (" + e.label + ")" : ""));
      return ["Graph: " + g.nodes.map((n) => n.label).join(", "), ...edges].join("\n");
    }
    default:
      return "";
  }
}

/** What can be sent of a place: its text, or why there is none. */
export type NoteRead = { readonly kind: "text"; readonly text: string } | { readonly kind: "unconverted" } | { readonly kind: "picture" };

type Part = Pick<Region, "state" | "result" | "rect">;

/** One section: its converted text, or that it is not converted yet, or that it is a picture. */
export function sectionNote(r: Pick<Region, "state" | "result">): NoteRead {
  if (r.state !== "converted" || r.result === undefined) return { kind: "unconverted" };
  if (r.result.kind === "image") return { kind: "picture" };
  const text = resultText(r.result);
  return text === "" ? { kind: "unconverted" } : { kind: "text", text: text.slice(0, NOTE_TEXT_MAX) };
}

/** A whole page: its converted sections' text, top to bottom then left to right, cut at the limit between sections; none converted, none sent. */
export function pageNote(regions: readonly Part[]): NoteRead {
  const texts = [...regions]
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)
    .flatMap((r) => {
      const n = sectionNote(r);
      return n.kind === "text" ? [n.text] : [];
    });
  if (texts.length === 0) return { kind: "unconverted" };
  let out = "";
  for (const t of texts) {
    const next = out === "" ? t : out + "\n\n" + t;
    if (next.length > NOTE_TEXT_MAX) return { kind: "text", text: out === "" ? t.slice(0, NOTE_TEXT_MAX) : out };
    out = next;
  }
  return { kind: "text", text: out };
}

/** Why a place has nothing to send, in one calm line. */
export const noteWhyNot = (read: NoteRead, section: boolean): string | null =>
  read.kind === "text" ? null : read.kind === "picture" ? NOTE_PICTURE : section ? NOTE_UNCONVERTED_SECTION : NOTE_UNCONVERTED_PAGE;

/** The place chip. */
export const placeWords = (section: boolean): string => (section ? "This section" : "This page");

/** The one line under the box: what is sent, and to whom. */
export const sendsLine = (section: boolean, who: string | null): string =>
  "Sends the text of this " + (section ? "section" : "page") + " to " + (who !== null && who.trim() !== "" ? humanWho(who) : "the tutor's model") + ".";

/** The tutor's model in words, from GET /api/tutor; null when the server does not say. */
export function readWho(body: unknown): string | null {
  const who = typeof body === "object" && body !== null ? (body as { who?: unknown }).who : undefined;
  return typeof who === "string" && who.trim() !== "" ? who.trim().slice(0, 200) : null;
}

/** GET /api/tutor for a note: the page and the section name it; its text is sent only with a question. */
export const noteStatePath = (page: string, section?: string): string =>
  API_TUTOR + "?note=" + encodeURIComponent(page) + (section !== undefined ? "&section=" + encodeURIComponent(section) : "");

/** POST /api/tutor/ask's body for a question at a note, or why it cannot be sent. */
export function noteAskBody(question: string, note: NotePlace): { body: string } | { problem: string } {
  const q = question.trim();
  if (q === "") return { problem: "Write a question first." };
  if (q.length > QUESTION_MAX) return { problem: "A question is at most " + QUESTION_MAX + " characters." };
  return { body: JSON.stringify({ question: q, note: { page: note.page, ...(note.section !== undefined ? { section: note.section } : {}), text: note.text.slice(0, NOTE_TEXT_MAX) } }) };
}

/** The key the server gives a note place, the end of an explainer's "explains" edge. */
export const noteKey = (page: string, section?: string): string => "note:" + page + (section !== undefined ? "/" + section : "");

/** The explainers made from one note (page or section), from GET /api/explainers/graph: id and title, as listed. */
export function noteExplainers(graph: unknown, page: string, section?: string): { readonly id: string; readonly title: string }[] {
  if (typeof graph !== "object" || graph === null) return [];
  const g = graph as { nodes?: unknown; edges?: unknown };
  if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) return [];
  const titles = new Map<string, string>();
  for (const n of g.nodes) if (typeof n === "object" && n !== null && typeof n.id === "string" && typeof n.title === "string") titles.set(n.id, n.title);
  const key = noteKey(page, section);
  const out: { id: string; title: string }[] = [];
  for (const e of g.edges) {
    if (typeof e !== "object" || e === null || e.to !== key || e.kind !== "explains" || typeof e.from !== "string" || !e.from.startsWith("explainer:")) continue;
    const id = e.from.slice("explainer:".length);
    if (out.some((x) => x.id === id)) continue;
    out.push({ id, title: titles.get(e.from) ?? "An explainer" });
  }
  return out;
}
