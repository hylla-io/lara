import { canonicalIds, type Concept, type Graph } from "karta";
import { LEARNER_TRACKS, type TrackSpec } from "./curriculum.ts";

/**
 * A deterministic shortlist of concepts for a problem, by word overlap alone: no model, no
 * vectors, no network. The problem-set tagger sends only a batch's shortlist, so each call stays
 * a few thousand tokens however large the library grows.
 *
 * A word counts by how rare it is twice over: among the problems of its own set (a word in every
 * olympiad problem says little) and among the concepts of the graph (a word in hundreds of concept
 * titles, "set" or "operator", says little). So a grown library changes most shortlists a little:
 * the tagger keys each call by its own message, and asks again only the calls whose list changed.
 */

/** Words that say nothing about which concept a problem needs. Task words of problem papers among them. */
const STOP = new Set((
  "about above after again against also among and another any are around back because been before being below between both but can cannot could did does doing done down during each either else even ever every few for from further had has have having her here him his how however into its itself just least less let lets like made make makes many may might more most much must near need neither next nor not now off once only onto other others our out over own per prove proves proved proving put rather said same see shall she should show shows shown since some such suppose take than that the their them then there therefore these they this those though three through thus too two under until upon very was way were what whatever when where whether which while who whose why will with within without would yet you your "
  + "find determine compute calculate evaluate given give gives assume assuming hold holds exist exists existence consider denote denoted defined define satisfy satisfies satisfying following follows answer explain possible always true false case cases also form part "
  + "all one four five six seven eight nine ten first last second third example examples call called used use using get got went came come thing things"
).split(" "));

/** A word folded for matching: compatibility form, accents removed, lower case. */
function fold(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
}

/** Endings taken off a word, longest first, when four letters or more are left. */
const SUFFIXES = ["ibility", "ability", "ization", "izable", "ations", "ically", "ation", "ition", "ities", "ical", "ness", "ment", "able", "ible", "ings", "ing", "ion", "ive", "ity", "ed", "ly"];

/**
 * The stem of a word, a light English stemmer: a plural made singular, then one ending off, then
 * a final e ("divisibility" and "divisible" are "divis", "induction" and "inductive" are "induct",
 * "primes" and "prime" are "prim"; "diagonalizable" stays apart from "diagonal"). Crude, but the
 * same for a problem and a concept, which is all the overlap needs.
 */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/u.test(w)) w = w.slice(0, -1);
  const end = SUFFIXES.find((s) => w.endsWith(s) && w.length - s.length >= 4);
  if (end !== undefined) w = w.slice(0, -end.length);
  if (w.length >= 5 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** The terms of a text: words of three letters or more, stop words left out, each stemmed; numbers and symbols are dropped. */
export function terms(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const w = fold(m[0]);
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(stem(w));
  }
  return out;
}

/** How much a word says inside one problem set: BM25's idf over the set's problems, so a word in every problem ("integer" in an olympiad) weighs little. */
export function setWeights(problems: readonly string[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const p of problems) for (const t of terms(p)) df.set(t, (df.get(t) ?? 0) + 1);
  const n = problems.length;
  const out = new Map<string, number>();
  for (const [t, k] of df) out.set(t, Math.log(1 + (n - k + 0.5) / (k + 0.5)));
  return out;
}

/** A word of a concept's title or aliases counts this many times a word of its one line. */
export const TITLE_WEIGHT = 3;
/** Terms of a concept of typical length; a longer one counts a little less a word (BM25's length rule, against a fixed length). */
const TYPICAL_TERMS = 10;
/** Below this a concept does not count as found for a problem: one common word of a one-line gist is not enough. */
export const MIN_SCORE = 4;

/** Broad tools of problem solving, given to every batch when the graph has them: the best (shortest) title that matches each. */
export const BROAD_CONCEPTS: readonly { name: string; title: RegExp }[] = [
  { name: "induction", title: /\binduction\b/iu },
  { name: "pigeonhole", title: /pigeon-?hole/iu },
  { name: "direct proof", title: /^direct proofs?$/iu },
  { name: "contradiction", title: /contradiction/iu },
  { name: "inequalities", title: /inequalit|am-gm|arithmetic mean.geometric mean/iu },
  { name: "modular arithmetic", title: /modular arithmetic|congruen|\bmodulo\b/iu },
  { name: "counting", title: /combinatori|counting principle|multiplication principle|^counting$|permutations? and combinations?/iu },
  { name: "divisibility", title: /divisib|^divides$|^divisors?$/iu },
  { name: "primes", title: /^prime(?: numbers?)?s?$/iu },
  { name: "parity", title: /\bparity\b|^even and odd/iu },
  { name: "triangles", title: /^triangles?$|pythagorean theorem|similar triangles/iu },
];

/** Concepts of a teaching track count this much more (or less) for a set of this kind. One look at the tracks' contents, not a measurement. */
export const KIND_TRACK_WEIGHT: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  olympiad: { "proof-writing": 1.25, "abstract-algebra": 1.1, "real-analysis": 1.1, "linear-algebra": 1.1, "calculus-1": 1.05, "calculus-2": 1.05, "differential-equations": 0.8, "applied-mathematics": 0.8 },
  puzzle: { "proof-writing": 1.25, precalculus: 1.1, "calculus-1": 0.85, "calculus-2": 0.85, "calculus-3": 0.8, "differential-equations": 0.8, "real-analysis": 0.85 },
};

/** A concept kind's weight in the score. */
export const KIND_WEIGHT: Readonly<Record<string, number>> = { example: 0.5, notation: 0.7 };

interface Entry {
  id: string;
  /** The weight of its kind: an example or a notation is a weaker tag than a definition, theorem or technique. */
  kindWeight: number;
  title: Set<string>;
  /** Terms of the title alone, for the bonus when a problem holds every one. */
  bare: Set<string>;
  line: Set<string>;
  norm: number;
  track: string | null;
}

/** The concepts of a graph ready to score: terms by field, an inverted index, the broad concepts. */
export interface ConceptIndex {
  entries: Map<string, Entry>;
  byTerm: Map<string, string[]>;
  /** BM25's idf of each term over the concepts. */
  rarity: Map<string, number>;
  broad: string[];
}

/**
 * The index of a graph's live concepts (a concept folded into another by a join is left out).
 * Each concept's track is that of the book of its first span: the one course.json names, else
 * the first teaching track whose book words match the book's title, as stage D routes books.
 */
export function conceptIndex(graph: Graph, o: { bookTracks?: ReadonlyMap<string, string>; tracks?: readonly TrackSpec[] } = {}): ConceptIndex {
  const folded = canonicalIds(graph);
  const teaching = (o.tracks ?? LEARNER_TRACKS).filter((t) => t.sets === undefined);
  const trackOf = new Map<string, string | null>();
  for (const s of graph.sources) {
    const named = o.bookTracks?.get(s.id);
    trackOf.set(s.id, named ?? teaching.find((t) => t.books !== undefined && new RegExp(t.books, "iu").test(s.title))?.id ?? null);
  }
  const entries = new Map<string, Entry>();
  const byTerm = new Map<string, string[]>();
  for (const c of graph.concepts) {
    if (folded.has(c.id)) continue;
    const bare = terms(c.title);
    const title = new Set([...bare, ...(c.aliases ?? []).flatMap((a) => [...terms(a)])]);
    const line = terms(c.one_line);
    const all = new Set([...title, ...line]);
    const source = c.spans[0]?.source;
    entries.set(c.id, { id: c.id, kindWeight: KIND_WEIGHT[c.kind] ?? 1, title, bare, line, norm: 0.6 + 0.4 * Math.max(1, all.size) / TYPICAL_TERMS, track: source !== undefined ? (trackOf.get(source) ?? null) : null });
    for (const t of all) {
      const list = byTerm.get(t);
      if (list === undefined) byTerm.set(t, [c.id]);
      else list.push(c.id);
    }
  }
  const rarity = new Map<string, number>();
  for (const [t, ids] of byTerm) rarity.set(t, Math.log(1 + (entries.size - ids.length + 0.5) / (ids.length + 0.5)));
  const broad: string[] = [];
  for (const b of BROAD_CONCEPTS) {
    const best = graph.concepts.filter((c) => !folded.has(c.id) && b.title.test(c.title)).sort((x, y) => x.title.length - y.title.length || cmp(x.id, y.id))[0];
    if (best !== undefined && !broad.includes(best.id)) broad.push(best.id);
  }
  return { entries, byTerm, rarity, broad };
}

export interface Scored {
  id: string;
  score: number;
}

/**
 * The concepts that score for one problem, best first, ties by id, at most limit. Each problem
 * term a concept holds adds its weight (its rarity in the set times its rarity among concepts),
 * TITLE_WEIGHT times for a title or alias word; the title's words count once more when the
 * problem holds them all; the sum is over the concept's length, times its kind's and its track's
 * weight for the set's kind. Under MIN_SCORE it is not found.
 */
export function scoreProblem(index: ConceptIndex, problem: string, weights: ReadonlyMap<string, number>, kind: string, limit: number): Scored[] {
  const words = terms(problem);
  const raw = new Map<string, number>();
  const weight = (t: string): number => (weights.get(t) ?? 1) * (index.rarity.get(t) ?? 0);
  for (const t of words) {
    const w = weight(t);
    for (const id of index.byTerm.get(t) ?? []) {
      const e = index.entries.get(id)!;
      raw.set(id, (raw.get(id) ?? 0) + w * (e.title.has(t) ? TITLE_WEIGHT : 1));
    }
  }
  const trackWeight = KIND_TRACK_WEIGHT[kind] ?? {};
  const out: Scored[] = [];
  for (const [id, sum] of raw) {
    const e = index.entries.get(id)!;
    let s = sum;
    if (e.bare.size > 0 && [...e.bare].every((t) => words.has(t))) for (const t of e.bare) s += weight(t);
    s = (s / e.norm) * e.kindWeight * (e.track !== null ? (trackWeight[e.track] ?? 1) : 1);
    if (s >= MIN_SCORE) out.push({ id, score: s });
  }
  return out.sort((a, b) => b.score - a.score || cmp(a.id, b.id)).slice(0, limit);
}

/** Concepts kept per problem before the batch's lists are joined. */
export const PER_PROBLEM = 10;
/** The most found concepts a batch sends, besides the broad ones. */
export const BATCH_FOUND = 56;

/**
 * The shortlist of a batch: each problem's best PER_PROBLEM concepts joined, ranked by their best
 * score, at most BATCH_FOUND, then the broad concepts not already in it.
 */
export function batchShortlist(index: ConceptIndex, found: readonly (readonly Scored[])[]): string[] {
  const best = new Map<string, number>();
  for (const list of found) for (const s of list) best.set(s.id, Math.max(best.get(s.id) ?? 0, s.score));
  const ranked = [...best].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, BATCH_FOUND).map(([id]) => id);
  return [...ranked, ...index.broad.filter((id) => !ranked.includes(id))];
}

/**
 * Families of concepts an olympiad problem or a puzzle names by its topic words, not by a concept's
 * own words: "divides", "remainder", "f(x)", "how many ways". words is matched against the
 * problem's text, title against the graph's concept titles. One look at the sets, not a
 * measurement. Used to find candidates for problems the word-overlap shortlist gave none that
 * fit (familyCandidates); the tagging run itself does not use them, so its logged calls hold.
 */
export const TOPIC_FAMILIES: readonly { name: string; words: RegExp; title: RegExp }[] = [
  { name: "divisibility", words: /\bdivis|\bdivides?\b|\bmultiples? of\b|\bfactors?\b/iu, title: /divisib|^divides$|division algorithm|greatest common divisor|least common multiple/iu },
  { name: "primes", words: /\bprimes?\b/iu, title: /^primes?(?: numbers?)?$|^prime factori[sz]ation|fundamental theorem of arithmetic/iu },
  { name: "congruences", words: /\bmod(?:ulo)?\b|congruen|\bremainders?\b/iu, title: /congruen|modular arithmetic|^integers modulo/iu },
  { name: "inequalities", words: /inequalit|≥|≤|\\geq?\b|\\leq?\b|\bmaximum\b|\bminimum\b/iu, title: /^inequalit|am-gm|cauchy.schwarz|^triangle inequality|arithmetic mean/iu },
  { name: "polynomials", words: /polynomial|\broots?\b|coefficients?/iu, title: /^polynomials?$|factor theorem|remainder theorem|(?:roots?|zeros?) of (?:a )?polynomial/iu },
  { name: "functional equations", words: /functional equation|\bf\s*\(\s*[xyn]\s*\)|\bfunctions? f\b/iu, title: /functional equation|^functions?$|composition of functions|injective|surjective|one-to-one/iu },
  { name: "sequences", words: /\bsequences?\b|recurren|\ba_\{?n|\bterms?\b/iu, title: /^sequences?$|recurrence|arithmetic sequence|geometric sequence/iu },
  { name: "counting", words: /how many|number of (?:ways|subsets|arrangements)|\barrangements?\b|permutations?|combinations?/iu, title: /combinatori|counting principle|multiplication principle|^permutations?|^combinations?|binomial coefficient/iu },
  { name: "pigeonhole", words: /pigeon|\bat least two\b|\bamong any\b|\bmust (?:contain|have)\b/iu, title: /pigeon-?hole/iu },
  { name: "induction", words: /\bfor (?:all|every|each) (?:positive )?integers?\b|\bfor every n\b|\bn\s*(?:≥|\\geq?)\s*\d/iu, title: /\binduction\b/iu },
  { name: "graphs", words: /\bvertices\b|\bedges?\b|\btournament\b|\bfriends?\b|\bacquainted\b|\bconnected\b/iu, title: /^graphs?$|graph theory|^vertex|^trees?$|^paths?$/iu },
  { name: "triangles", words: /\btriangles?\b/iu, title: /^triangles?$|pythagorean|law of (?:sines|cosines)|similar triangles|right triangle/iu },
  { name: "circles", words: /\bcircles?\b|circum|\bradius\b|\btangent\b/iu, title: /^circles?$|equation of a circle|unit circle|inscribed angle|^tangent lines?$/iu },
  { name: "angles", words: /\bangles?\b|∠|\bdegrees?\b/iu, title: /^angles?$|radian|degree measure|angle measure/iu },
  { name: "probability", words: /probabilit|\brandom(?:ly)?\b|\bchance\b|\bexpected\b|\bdice\b|\bcoins?\b/iu, title: /probabilit|expected value|random variable/iu },
  { name: "parity", words: /\beven\b|\bodd\b|\bparity\b/iu, title: /\bparity\b|^even and odd|even function|odd function/iu },
  { name: "linear equations", words: /how much|how many|\bshare\b|\bcost\b|\bprice\b|\byears? old\b|\bolder\b|\byounger\b|\bshillings?\b|\bpence\b|\bdollars?\b/iu, title: /systems? of (?:linear )?equations|^linear equations?|solving (?:linear )?equations/iu },
  { name: "ratio and percent", words: /\bper cent|percent|%|\bratio\b|\bproportion|times as (?:many|much)/iu, title: /^percent|^ratios?$|proportion/iu },
  { name: "logic", words: /\bsyllogism|\bpremiss|\bpremise|\bconclusion\b|\bno \w+ (?:are|is)\b|\ball \w+ are\b/iu, title: /syllogism|^logic$|propositional|implication|quantifier|conditional statement|logical equivalence/iu },
];

/** Concepts a family offers at most: the shortest titles that match, the most general. */
export const PER_FAMILY = 2;

/** Each family's concepts in a graph: the PER_FAMILY live concepts with the shortest matching titles. */
export function familyIndex(graph: Graph): Map<string, string[]> {
  const folded = canonicalIds(graph);
  const out = new Map<string, string[]>();
  for (const f of TOPIC_FAMILIES) {
    // Distinct titles: two books' "Function" is one candidate, not two.
    const seen = new Set<string>();
    const ids = graph.concepts.filter((c) => !folded.has(c.id) && f.title.test(c.title)).sort((x, y) => x.title.length - y.title.length || cmp(x.id, y.id))
      .filter((c) => !seen.has(c.title.toLowerCase()) && (seen.add(c.title.toLowerCase()), true)).slice(0, PER_FAMILY).map((c) => c.id);
    if (ids.length > 0) out.set(f.name, ids);
  }
  return out;
}

/** The concepts of every family a problem's text names, in family order, each once. */
export function familyCandidates(families: ReadonlyMap<string, readonly string[]>, problem: string): string[] {
  const out: string[] = [];
  for (const f of TOPIC_FAMILIES) if (f.words.test(problem)) for (const id of families.get(f.name) ?? []) if (!out.includes(id)) out.push(id);
  return out;
}

/** The longest line one concept takes in a tagging message. */
export const MAX_CANDIDATE_CHARS = 160;

/** One numbered line of a shortlist: "12. Pigeonhole principle (also: box principle): one line". */
export function candidateLine(n: number, c: Concept): string {
  const also = (c.aliases ?? []).slice(0, 2);
  const line = n + ". " + c.title + (also.length > 0 ? " (also: " + also.join(", ") + ")" : "") + ": " + c.one_line.replace(/\s+/gu, " ").trim();
  return line.length <= MAX_CANDIDATE_CHARS ? line : line.slice(0, MAX_CANDIDATE_CHARS - 1).trimEnd() + "…";
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
