import {
  type Concept, type Graph, joinSameAs, type ProposeOptions, proposeSameAs, type SameAsCandidate, type SameAsPair, union,
} from "karta";
import { checkJson, type JsonSchema, type Model } from "uttag";
import { jsonOf } from "./answer.ts";
import { EXTRACTOR } from "./assemble.ts";

export const VERDICTS = ["yes", "no", "related-but-different"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["verdict"],
  properties: { verdict: { type: "string", enum: [...VERDICTS] } },
};

export interface Decision {
  a: string;
  b: string;
  score: number;
  /** null when the model's answer did not fit the schema; nothing is done then. */
  verdict: Verdict | null;
  /** joined: a same-as join; contrasts: a contrasts link; apart: nothing; refused: karta refused the join. */
  outcome: "joined" | "contrasts" | "apart" | "refused";
  faults?: string[];
}

export interface JoinBooksOptions {
  /** The graph of each book, two or more. */
  books: readonly Graph[];
  model: Model;
  propose?: ProposeOptions;
}

/**
 * Puts the books into one graph, proposes same-as pairs with karta, and asks the model about
 * each with both definitions side by side. "yes" joins the pair through karta, "related but
 * different" adds a contrasts link, "no" leaves them apart. A join karta refuses (for example
 * one that would make a prereq cycle) is left out and recorded.
 */
export async function joinBooks(o: JoinBooksOptions): Promise<{ graph: Graph; decisions: Decision[] }> {
  if (o.books.length < 2) throw new Error("joinBooks: give two or more books");
  let graph = o.books[0]!;
  for (const next of o.books.slice(1)) {
    const u = union(graph, next);
    if (!u.ok) throw new Error(`joinBooks: the books do not fit together: ${u.faults.map((f) => f.message).join("; ")}`);
    graph = u.value;
  }
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const decisions: Decision[] = [];
  for (const cand of proposeSameAs(graph, o.propose)) {
    const verdict = await confirm(o.model, graph, byId.get(cand.a)!, byId.get(cand.b)!);
    decisions.push(decide(cand, verdict));
  }

  for (const d of decisions.filter((x) => x.outcome === "contrasts")) {
    graph = { ...graph, edges: [...graph.edges, { from: d.a, to: d.b, kind: "contrasts", assertedBy: [{ ...EXTRACTOR }] }] };
  }
  const pairs = (ds: readonly Decision[]): SameAsPair[] => ds.map((d) => ({ a: d.a, b: d.b, assertedBy: { ...EXTRACTOR } }));
  const yes = decisions.filter((d) => d.outcome === "joined");
  const all = joinSameAs(graph, pairs(yes));
  if (all.ok) return { graph: all.value, decisions };
  // Some join is refused: join one pair at a time, keeping each that karta takes.
  let kept: Decision[] = [];
  for (const d of yes) {
    const tried = joinSameAs(graph, pairs([...kept, d]));
    if (tried.ok) kept = [...kept, d];
    else {
      d.outcome = "refused";
      d.faults = tried.faults.map((f) => f.message);
    }
  }
  const final = joinSameAs(graph, pairs(kept));
  if (!final.ok) throw new Error("joinBooks: karta refused joins it took one by one");
  return { graph: final.value, decisions };
}

function decide(c: SameAsCandidate, verdict: Verdict | null): Decision {
  const outcome = verdict === "yes" ? "joined" : verdict === "related-but-different" ? "contrasts" : "apart";
  return { a: c.a, b: c.b, score: c.score, verdict, outcome };
}

async function confirm(model: Model, graph: Graph, a: Concept, b: Concept): Promise<Verdict | null> {
  const response = await model.complete({
    system: [
      "You compare two concepts from two books, each given by its own definition.",
      "Answer yes when they are the same concept, no when they are not, and related-but-different when they are close but not the same.",
      "Judge only from the two definitions given.",
    ].join("\n"),
    messages: [{ role: "user", parts: [{ type: "text", text: `${describe(graph, a, "A")}\n\n${describe(graph, b, "B")}` }] }],
    json: { schema: VERDICT_SCHEMA, name: "same_as_verdict" },
    temperature: 0,
    tag: "lara-bok:same-as",
  });
  const json = jsonOf(response);
  if (checkJson(VERDICT_SCHEMA, json).length > 0) return null;
  return (json as { verdict: Verdict }).verdict;
}

function describe(graph: Graph, c: Concept, label: string): string {
  const books = [...new Set(c.spans.map((s) => graph.sources.find((x) => x.id === s.source)?.title ?? s.source))];
  return [`Concept ${label}: ${c.title} (${c.kind}), from ${books.join(", ")}`, `One line: ${c.one_line}`, `Short: ${c.short}`].join("\n");
}
