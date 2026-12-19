import { canonicalIds, type Concept, type Edge, type Graph, type Source } from "karta";

/**
 * The topics of olympiad problems and puzzles: ideas the books of a course often lack (the
 * pigeonhole principle, invariants, AM-GM, functional equations, magic squares) as real concept
 * nodes, so a problem set's problem can be tied to the idea it needs and that idea is one node
 * of the graph, joined to the books' concepts it builds on.
 *
 * A fixed list written for this code, not read from a book: its source is "lara-topics", under
 * this repository's own licence, and may be shared. Where a book of the course already holds
 * the idea (Book of Proof's "Pigeonhole Principle"), the book's concept is used and no node is
 * made: same matches the book concept's title. needs names the books' concepts a topic builds
 * on, by title, or another topic by its slug; each becomes a prerequisite link. No model call.
 */

export const TOPICS_SOURCE: Source = { id: "lara-topics", title: "Olympiad and puzzle topics", authors: ["Lära"], licence: "apache-2.0", redistributable: true };

/** Where the topic nodes sit: one place in their own source. */
export const TOPICS_CHAPTER = "Topics";

export interface TopicSpec {
  slug: string;
  /** At most six words. */
  title: string;
  kind: Concept["kind"];
  aliases?: string[];
  /** One sentence, at most 90 characters: the concept's one_line. */
  gist: string;
  /** At most 45 words: the concept's short. */
  short: string;
  /** A book concept that already is this idea: its title, and when a title alone could mislead, words its one line must hold. */
  same?: { title: RegExp; gist?: RegExp };
  /** What the topic builds on: a book concept's title, or "topic:<slug>". */
  needs?: (RegExp | `topic:${string}`)[];
}

const t = (s: TopicSpec): TopicSpec => s;

/** The topics, grouped as a person would look for them: number theory, algebra, combinatorics, geometry, puzzles. */
export const TOPICS: readonly TopicSpec[] = [
  // Number theory
  t({ slug: "divisibility", title: "Divisibility", kind: "definition", aliases: ["divides", "multiples and divisors"],
    gist: "a divides b when b = ka for some integer k; then b is a multiple of a.",
    short: "The base of number theory: divisors, multiples, and rules such as a | b and a | c giving a | (b + c).",
    same: { title: /^(?:divisibility|divides|divides, divisor, multiple)$/iu } }),
  t({ slug: "modular-arithmetic", title: "Modular arithmetic", kind: "technique", aliases: ["congruences", "arithmetic mod n"],
    gist: "Arithmetic with remainders: a ≡ b (mod n) when n divides a − b.",
    short: "Congruent numbers can replace each other in sums and products, so large powers and remainders become small computations, as in 2^10 ≡ 1 (mod 11).",
    same: { title: /^(?:modular arithmetic|congruence modulo n)$/iu }, needs: ["topic:divisibility"] }),
  t({ slug: "fermats-little-theorem", title: "Fermat's little theorem", kind: "theorem",
    gist: "For a prime p not dividing a, a^(p−1) ≡ 1 (mod p).",
    short: "It makes powers modulo a prime periodic: to find 3^100 mod 7, reduce the exponent mod 6.",
    same: { title: /^fermat['’]s little theorem$/iu }, needs: ["topic:modular-arithmetic"] }),
  t({ slug: "eulers-theorem", title: "Euler's theorem", kind: "theorem", aliases: ["Euler–Fermat theorem"],
    gist: "If gcd(a, n) = 1, then a^φ(n) ≡ 1 (mod n), where φ is Euler's totient.",
    short: "Fermat's little theorem for any modulus: φ(n) counts the numbers from 1 to n that share no factor above 1 with n.",
    same: { title: /^euler['’]s theorem$/iu, gist: /mod|φ|phi|totient/iu }, needs: ["topic:fermats-little-theorem", /^euler phi function$/iu] }),
  t({ slug: "chinese-remainder-theorem", title: "Chinese remainder theorem", kind: "theorem",
    gist: "Congruences to pairwise coprime moduli have one common solution modulo their product.",
    short: "x ≡ 2 (mod 3) and x ≡ 3 (mod 5) together say exactly x ≡ 8 (mod 15).",
    same: { title: /^chinese remainder theorem$/iu }, needs: ["topic:modular-arithmetic"] }),
  t({ slug: "prime-factorization", title: "Unique prime factorization", kind: "theorem", aliases: ["fundamental theorem of arithmetic"],
    gist: "Every whole number above 1 is a product of primes in exactly one way, up to order.",
    short: "Questions about divisors, squares and gcds become questions about the exponents of primes.",
    same: { title: /^fundamental theorem of arithmetic$/iu }, needs: [/^prime(?: number)?$/iu] }),
  t({ slug: "greatest-common-divisor", title: "Greatest common divisor", kind: "definition", aliases: ["gcd", "highest common factor"],
    gist: "The largest whole number that divides each of two given numbers.",
    short: "Found by the Euclidean algorithm; two numbers are coprime when their gcd is 1.",
    same: { title: /^greatest common divisor$/iu }, needs: ["topic:divisibility"] }),
  t({ slug: "diophantine-equation", title: "Diophantine equation", kind: "definition", aliases: ["integer equation"],
    gist: "An equation whose solutions must be whole numbers, such as x² − 2y² = 1.",
    short: "Solved by divisibility, congruences, factoring and bounds; a congruence often shows there is no solution at all.",
    needs: ["topic:greatest-common-divisor", "topic:modular-arithmetic"] }),
  t({ slug: "digits-and-bases", title: "Digits and number bases", kind: "definition", aliases: ["place value", "base ten", "digit sum"],
    gist: "In base b a number is a sum of its digits times powers of b; base ten is the usual one.",
    short: "So 472 = 4·100 + 7·10 + 2. Digit sums, last digits and divisibility tests such as those for 3, 9 and 11 follow from this." }),
  t({ slug: "unit-fractions", title: "Unit fractions", kind: "definition", aliases: ["Egyptian fractions"],
    gist: "Fractions with numerator 1; Egyptian fractions write a number as a sum of distinct ones.",
    short: "For example 3/4 = 1/2 + 1/4. Puzzles ask for such sums with given conditions on the denominators." }),
  t({ slug: "parity-argument", title: "Parity argument", kind: "technique", aliases: ["odd and even argument"],
    gist: "Settle a question by whether a quantity is odd or even, often a parity no move changes.",
    short: "1 + 2 + … + 10 = 55 is odd, so no choice of signs in ±1 ± 2 ± … ± 10 makes 0: changing a sign changes the sum by an even number.",
    needs: [/^parity$/iu, /^even integer$/iu, /^odd integer$/iu] }),
  t({ slug: "infinite-descent", title: "Infinite descent", kind: "technique",
    gist: "From any solution build a smaller one; whole numbers cannot shrink forever, so none exist.",
    short: "Fermat's method; it is the well-ordering principle used against a supposed smallest solution.",
    needs: [/^(?:well-ordering principle|principle of well-ordering)$/iu, /^proof by contradiction$/iu] }),

  // Algebra and inequalities
  t({ slug: "am-gm-inequality", title: "AM-GM inequality", kind: "theorem", aliases: ["arithmetic mean–geometric mean inequality"],
    gist: "For non-negative numbers the arithmetic mean is at least the geometric mean.",
    short: "(a + b)/2 ≥ √(ab), with equality only when a = b; the same holds for n numbers. It bounds sums from below by products." }),
  t({ slug: "cauchy-schwarz-inequality", title: "Cauchy–Schwarz inequality", kind: "theorem",
    gist: "(Σ aᵢbᵢ)² ≤ (Σ aᵢ²)(Σ bᵢ²), with equality when the two lists are proportional.",
    short: "A sum of products is bounded by the sums of squares; with inner products it reads |⟨u, v⟩| ≤ ‖u‖ ‖v‖.",
    same: { title: /^cauchy[–-]schwarz inequality$/iu } }),
  t({ slug: "triangle-inequality", title: "Triangle inequality", kind: "theorem",
    gist: "Each side of a triangle is shorter than the other two together; |x + y| ≤ |x| + |y|.",
    short: "The same fact for lengths, absolute values, vectors and distances.",
    same: { title: /^triangle inequality$/iu } }),
  t({ slug: "functional-equation", title: "Functional equation", kind: "definition",
    gist: "An equation whose unknown is a function, like f(x + y) = f(x) + f(y) for all x and y.",
    short: "Solved by putting in special values (0, 1, x = y), finding f on whole numbers first, and checking every answer found.",
    needs: [/^function$/iu] }),
  t({ slug: "vietas-formulas", title: "Vieta's formulas", kind: "theorem",
    gist: "A polynomial's roots give its coefficients: x² + bx + c has root sum −b and product c.",
    short: "For a monic polynomial of degree n, the coefficients are the elementary symmetric sums of the roots, up to sign.",
    needs: [/^factor theorem$/iu, /^polynomial function$/iu] }),
  t({ slug: "recurrence-relation", title: "Recurrence relation", kind: "definition",
    gist: "A rule that gives each term of a sequence from the terms before it.",
    short: "The Fibonacci numbers obey Fₙ = Fₙ₋₁ + Fₙ₋₂. Many counting problems are solved by finding a recurrence.",
    same: { title: /^recurrence relation$/iu }, needs: [/^sequence$/iu] }),
  t({ slug: "generating-function", title: "Generating function", kind: "definition",
    gist: "A power series whose coefficients are the terms of a sequence; it helps count things.",
    short: "The number of ways to make n from parts is the coefficient of xⁿ in a product of simple series.",
    needs: ["topic:recurrence-relation", /^power series$/iu] }),
  t({ slug: "telescoping-sum", title: "Telescoping sum", kind: "technique", aliases: ["telescoping series"],
    gist: "A sum in which each term cancels part of the next, leaving only the first and last parts.",
    short: "1/(1·2) + 1/(2·3) + … + 1/(n(n+1)) = 1 − 1/(n+1), since each term is 1/k − 1/(k+1).",
    same: { title: /^telescoping (?:series|sums?)$/iu } }),

  // Combinatorics
  t({ slug: "pigeonhole-principle", title: "Pigeonhole principle", kind: "theorem", aliases: ["box principle", "Dirichlet principle"],
    gist: "Put more than n objects into n boxes and some box holds at least two.",
    short: "Among any 13 people two share a birth month. The general form: kn + 1 objects put k + 1 into some box.",
    same: { title: /^pigeonhole principle$/iu } }),
  t({ slug: "multiplication-principle", title: "Multiplication principle", kind: "theorem", aliases: ["rule of product", "counting principle"],
    gist: "If one choice can be made m ways and then another n ways, both can be made m·n ways.",
    short: "The base of counting arrangements, lists and passwords.",
    same: { title: /^(?:multiplication principle|fundamental counting principle)$/iu } }),
  t({ slug: "double-counting", title: "Double counting", kind: "technique", aliases: ["counting in two ways", "combinatorial proof"],
    gist: "Count one set in two different ways; the two counts must be equal.",
    short: "Counting handshakes by people and by pairs shows the sum of all degrees in a graph is twice the number of edges.",
    same: { title: /^(?:double counting|combinatorial proof)$/iu } }),
  t({ slug: "bijection-principle", title: "Bijection principle", kind: "technique", aliases: ["counting by bijection"],
    gist: "Two finite sets have the same size when a one-to-one correspondence pairs them.",
    short: "Count a hard set by matching it with an easy one, such as paths on a grid with words of letters.",
    needs: [/^bijective$/iu, /^bijection$/iu] }),
  t({ slug: "inclusion-exclusion", title: "Inclusion–exclusion principle", kind: "theorem",
    gist: "|A ∪ B| = |A| + |B| − |A ∩ B|, and the like for more sets with alternating signs.",
    short: "Counts what has at least one of several properties by adding and taking away overlaps.",
    same: { title: /^inclusion[–-]exclusion(?: formula| principle)?$/iu } }),
  t({ slug: "invariant", title: "Invariant", kind: "technique", aliases: ["invariance principle", "monovariant"],
    gist: "A quantity no allowed move changes; if start and end differ in it, the end is unreachable.",
    short: "A monovariant only ever goes one way, which shows a process must stop." }),
  t({ slug: "extremal-principle", title: "Extremal principle", kind: "technique",
    gist: "Look at the largest or smallest object; its extreme place often forces the result.",
    short: "Take the closest pair, the longest path or the least counterexample; a finite set always has one.",
    needs: [/^(?:well-ordering principle|principle of well-ordering)$/iu] }),
  t({ slug: "graph", title: "Graph (vertices and edges)", kind: "definition", aliases: ["network"],
    gist: "Points called vertices with lines called edges joining some pairs of them.",
    short: "People and friendships, towns and roads: many problems become questions about a graph.",
    same: { title: /^graph$/iu, gist: /vert|edge/iu } }),
  t({ slug: "graph-colouring", title: "Graph colouring", kind: "definition", aliases: ["graph coloring", "vertex colouring"],
    gist: "Colour the vertices so that no edge joins two vertices of the same colour.",
    short: "The fewest colours needed is the chromatic number; colouring edges instead gives Ramsey-type problems.",
    needs: ["topic:graph"] }),
  t({ slug: "casework", title: "Casework", kind: "technique", aliases: ["proof by cases", "case analysis"],
    gist: "Split a problem into cases that cover every possibility and settle each one.",
    short: "The cases must leave nothing out; a good split makes each case easy.",
    same: { title: /^proof by cases$/iu } }),
  t({ slug: "mathematical-induction", title: "Mathematical induction", kind: "technique",
    gist: "Prove a statement for a first case, then that each case gives the next.",
    short: "Strong induction may use every earlier case at once.",
    same: { title: /^(?:proof by induction|mathematical induction)$/iu } }),
  t({ slug: "proof-by-contradiction", title: "Proof by contradiction", kind: "technique",
    gist: "Assume the statement is false and reason to something impossible.",
    short: "So the statement must be true.",
    same: { title: /^proof by contradiction$/iu } }),
  t({ slug: "symmetry-argument", title: "Symmetry argument", kind: "technique",
    gist: "Use a symmetry of the problem to cut the work or to pair cases that match.",
    short: "If swapping x and y changes nothing, one may assume x ≤ y; a strategy can copy the opponent's moves by symmetry." }),
  t({ slug: "probability", title: "Probability", kind: "definition",
    gist: "A number from 0 to 1 that measures how likely an event is.",
    short: "With equally likely outcomes it is the favourable outcomes over all outcomes.",
    same: { title: /^probability$/iu } }),
  t({ slug: "expected-value", title: "Expected value", kind: "definition", aliases: ["expectation", "mean of a random variable"],
    gist: "The average of a random quantity's values, each weighted by its probability.",
    short: "The expected value of a die roll is 3.5. Expectation adds over sums, even of dependent quantities.",
    needs: ["topic:probability"] }),
  t({ slug: "winning-positions", title: "Winning and losing positions", kind: "technique", aliases: ["game strategy", "combinatorial game"],
    gist: "A position is winning if some move leads to a losing one, and losing if no move does.",
    short: "Work back from the end positions; in Nim a position is losing when each binary digit column of the heap sizes has an even sum." }),

  // Geometry
  t({ slug: "pythagorean-theorem", title: "Pythagorean theorem", kind: "theorem",
    gist: "In a right triangle the square on the hypotenuse is the sum of the squares on the legs.",
    short: "a² + b² = c². Whole-number solutions such as 3, 4, 5 are Pythagorean triples." }),
  t({ slug: "similar-triangles", title: "Similar triangles", kind: "definition",
    gist: "Triangles with the same angles; their matching sides are in one ratio.",
    short: "Two equal angles are enough. Similarity turns angle facts into length ratios.",
    needs: ["topic:ratio-and-proportion"] }),
  t({ slug: "angle-chasing", title: "Angle chasing", kind: "technique",
    gist: "Find unknown angles step by step from angle sums, parallel lines and circles.",
    short: "The angles of a triangle add to 180°; with inscribed angles this settles many geometry problems." }),
  t({ slug: "inscribed-angle-theorem", title: "Inscribed angle theorem", kind: "theorem",
    gist: "An angle inscribed in a circle is half the central angle on the same arc.",
    short: "So all inscribed angles on one arc are equal, and an angle in a semicircle is a right angle.",
    needs: [/^central angle$/iu] }),
  t({ slug: "cyclic-quadrilateral", title: "Cyclic quadrilateral", kind: "definition",
    gist: "A quadrilateral whose four corners lie on one circle; its opposite angles add to 180°.",
    short: "The converse holds too, so equal or supplementary angles show four points lie on a circle.",
    needs: ["topic:inscribed-angle-theorem"] }),
  t({ slug: "power-of-a-point", title: "Power of a point", kind: "theorem",
    gist: "For each line through P meeting a circle at A and B, the product PA·PB is the same.",
    short: "It covers intersecting chords, secants and tangents: PT² = PA·PB for a tangent PT.",
    needs: ["topic:similar-triangles"] }),
  t({ slug: "triangle-centres", title: "Triangle centres", kind: "definition", aliases: ["centroid", "incentre", "circumcentre", "orthocentre"],
    gist: "Special points of a triangle: centroid, incentre, circumcentre and orthocentre.",
    short: "Where the medians, the angle bisectors, the perpendicular bisectors and the altitudes meet." }),
  t({ slug: "area-and-perimeter", title: "Area and perimeter", kind: "definition",
    gist: "Area measures the surface a figure covers; perimeter is the length of its boundary.",
    short: "Shapes of equal perimeter can have very different areas; of all of them the circle holds the most." }),
  t({ slug: "dissection", title: "Dissection", kind: "technique", aliases: ["cutting puzzle", "tiling"],
    gist: "Cut a figure into pieces that fit together into another figure of the same area.",
    short: "Dudeney cut an equilateral triangle into four pieces that make a square; a tiling covers a region with pieces, leaving no gaps.",
    needs: ["topic:area-and-perimeter"] }),

  // Puzzles and problems in words
  t({ slug: "chessboard-colouring", title: "Chessboard colouring", kind: "technique", aliases: ["checkerboard colouring"],
    gist: "Colour a board in a pattern; counting colours shows a tiling or a tour cannot exist.",
    short: "Every domino covers one black and one white square, so the colours must balance.",
    needs: ["topic:parity-argument"] }),
  t({ slug: "knights-tour", title: "Knight's tour", kind: "definition",
    gist: "A knight's path on a chessboard that visits every square exactly once.",
    short: "A path through every vertex of the graph of knight moves; colouring shows when one cannot exist.",
    needs: ["topic:graph"] }),
  t({ slug: "magic-square", title: "Magic square", kind: "definition",
    gist: "A square of numbers whose rows, columns and diagonals all have the same sum.",
    short: "With 1 to n² the common sum is n(n² + 1)/2, which is 15 for the 3 by 3 square." }),
  t({ slug: "cryptarithm", title: "Cryptarithm", kind: "definition", aliases: ["alphametic", "letter arithmetic"],
    gist: "A sum with its digits replaced by letters, each letter standing for one digit.",
    short: "SEND + MORE = MONEY is solved by carries, parity and casework on the leading digits.",
    needs: ["topic:digits-and-bases"] }),
  t({ slug: "river-crossing", title: "River-crossing puzzle", kind: "definition", aliases: ["ferrying puzzle"],
    gist: "Ferry everyone across a river, given limits on the boat and on who may be left together.",
    short: "Solved by searching the states of who is on which bank, as in the wolf, goat and cabbage puzzle." }),
  t({ slug: "weighing-puzzle", title: "Weighing puzzle", kind: "definition", aliases: ["balance puzzle", "counterfeit coin"],
    gist: "Find an odd object or a weight with a balance in few weighings, each with three outcomes.",
    short: "With three outcomes a weighing, k weighings tell apart at most 3^k cases." }),
  t({ slug: "measuring-jugs", title: "Water-pouring puzzle", kind: "definition", aliases: ["measuring jugs"],
    gist: "Measure an amount with jugs of fixed sizes by filling, emptying and pouring between them.",
    short: "Jugs of a and b litres measure exactly the multiples of gcd(a, b) up to the larger jug.",
    needs: ["topic:greatest-common-divisor"] }),
  t({ slug: "working-backwards", title: "Working backwards", kind: "technique",
    gist: "Start from the end and undo each step to find how things began.",
    short: "If after giving away half and one more there are 5 left, there were 12 at the start." }),
  t({ slug: "syllogism", title: "Syllogism", kind: "definition",
    gist: "A conclusion from two premises sharing a term: all A are B, all B are C, so all A are C.",
    short: "Carroll's logic puzzles chain many such premises; a Venn diagram tests each conclusion.",
    needs: [/^logical inference$/iu] }),
  t({ slug: "word-equations", title: "Equations from word problems", kind: "technique", aliases: ["age problems", "word problems"],
    gist: "Name the unknown amounts, turn each sentence into an equation, then solve the equations.",
    short: "\"In 7 years our ages will add to 63\" becomes (x + 7) + (y + 7) = 63.",
    needs: [/^system of linear equations$/iu] }),
  t({ slug: "rates-and-work", title: "Rates and work", kind: "technique", aliases: ["work problems", "distance, rate and time"],
    gist: "Amount equals rate times time; the rates of people working together add.",
    short: "If A paints a fence in 3 hours and B in 6, together they paint 1/3 + 1/6 = 1/2 a fence an hour.",
    needs: ["topic:ratio-and-proportion"] }),
  t({ slug: "ratio-and-proportion", title: "Ratio and proportion", kind: "definition",
    gist: "A ratio compares two amounts by division; a proportion says two ratios are equal.",
    short: "From a : b = c : d follows ad = bc; shares split in a ratio are found by adding its parts." }),
  t({ slug: "percentages", title: "Percentages", kind: "definition", aliases: ["percent", "profit and loss", "discount"],
    gist: "A percent is a part per hundred: p% of x is px/100.",
    short: "A rise of 25% then a fall of 20% gives back the start, since 1.25 × 0.8 = 1.",
    needs: ["topic:ratio-and-proportion"] }),
  t({ slug: "simple-interest", title: "Simple and compound interest", kind: "definition", aliases: ["interest", "present worth", "discount"],
    gist: "Simple interest is principal × rate × time; compound interest is paid on interest too.",
    short: "At 5% a year, 100 grows to 110 in two years at simple interest and to 110.25 compounded yearly.",
    needs: ["topic:percentages"] }),
  t({ slug: "mixtures", title: "Mixture problems", kind: "technique", aliases: ["alligation"],
    gist: "Mix amounts of different prices or strengths; the totals of amount and of value balance.",
    short: "Tea at 2s. and at 3s. a pound mixed to sell at 2s. 6d. must be mixed half and half.",
    needs: ["topic:ratio-and-proportion"] }),
  t({ slug: "clocks-and-calendars", title: "Clocks and calendars", kind: "technique",
    gist: "Times and days repeat in cycles, so clock and calendar sums are done mod 12, 60 or 7.",
    short: "365 = 52·7 + 1, so a date moves one weekday later each common year.",
    needs: ["topic:modular-arithmetic"] }),
  t({ slug: "units-of-measure", title: "Units of measure", kind: "technique", aliases: ["unit conversion"],
    gist: "Change units by multiplying by ratios equal to one, such as 12 inches per foot.",
    short: "Old puzzles use pounds, shillings and pence, acres and rods; the arithmetic is the same.",
    needs: ["topic:ratio-and-proportion"] }),
];

/** The id of a topic's own node. */
export function topicId(slug: string): string {
  return TOPICS_SOURCE.id + "/" + slug;
}

/** True when a concept is a topic node of TOPICS_SOURCE. */
export function isTopicNode(c: Pick<Concept, "spans">): boolean {
  return c.spans.length > 0 && c.spans.every((s) => s.source === TOPICS_SOURCE.id);
}

/** A title folded for matching: curly quotes and dashes made plain. */
const fold = (s: string): string => s.normalize("NFKC").replace(/[’‘]/gu, "'").replace(/[–—]/gu, "-").trim();

export interface TopicLayout {
  /** Each topic's concept, by slug: the book's concept when one already is the idea, else its own node. */
  resolved: Map<string, string>;
  /** The topics a book concept already is: slug to the book concept's id and title. */
  mapped: { slug: string; title: string; concept: string; conceptTitle: string }[];
  /** The nodes the graph gains: topics no book concept already is. */
  nodes: Concept[];
  /** Prerequisite links into the new nodes, from the books' concepts and from other topics. */
  edges: Edge[];
  /** needs no concept of the graph matched, for a person: slug and the title looked for. */
  unmatched: { slug: string; needs: string }[];
}

/**
 * The topics against a graph, by rule and with no call. A live concept (not folded into another
 * by a join) whose title matches a topic's same is that topic; of several, the shortest title,
 * then the first in the graph. Each other topic becomes a node of TOPICS_SOURCE with a
 * prerequisite link from each concept its needs match (the same choice) and from each topic it
 * names. A link into a topic a book concept already is, is not made: that concept is the book's.
 */
export function topicLayout(graph: Graph, topics: readonly TopicSpec[] = TOPICS): TopicLayout {
  const folded = canonicalIds(graph);
  const live = graph.concepts.filter((c) => !folded.has(c.id) && !isTopicNode(c));
  const find = (title: RegExp, gist?: RegExp): Concept | undefined =>
    live.filter((c) => title.test(fold(c.title)) && (gist === undefined || gist.test(c.one_line))).sort((a, b) => fold(a.title).length - fold(b.title).length)[0];
  const resolved = new Map<string, string>();
  const mapped: TopicLayout["mapped"] = [];
  for (const s of topics) {
    const book = s.same !== undefined ? find(s.same.title, s.same.gist) : undefined;
    if (book !== undefined) {
      resolved.set(s.slug, book.id);
      mapped.push({ slug: s.slug, title: s.title, concept: book.id, conceptTitle: book.title });
    } else resolved.set(s.slug, topicId(s.slug));
  }
  const nodes: Concept[] = [];
  const edges: Edge[] = [];
  const unmatched: TopicLayout["unmatched"] = [];
  for (const s of topics) {
    const id = resolved.get(s.slug)!;
    if (id !== topicId(s.slug)) continue;
    nodes.push({
      id, title: s.title, ...(s.aliases !== undefined ? { aliases: [...s.aliases] } : {}), kind: s.kind, one_line: s.gist, short: s.short, deep: [],
      spans: [{ source: TOPICS_SOURCE.id, chapter: TOPICS_CHAPTER, section: s.title }], evidence: "inferred", redistributable: true,
    });
    const from = new Set<string>();
    for (const n of s.needs ?? []) {
      const at = typeof n === "string" ? resolved.get(n.slice("topic:".length)) : find(n)?.id;
      if (at === undefined) unmatched.push({ slug: s.slug, needs: String(n) });
      else if (at !== id) from.add(at);
    }
    for (const f of from) edges.push({ from: f, to: id, kind: "prereq", assertedBy: [{ by: "source", id: TOPICS_SOURCE.id }] });
  }
  return { resolved, mapped, nodes, edges, unmatched };
}

/** The graph with the topic nodes, their source and their links; a graph that holds them already is given back as it is. */
export function withTopics(graph: Graph, layout: TopicLayout): Graph {
  if (graph.sources.some((s) => s.id === TOPICS_SOURCE.id)) return graph;
  return { ...graph, sources: [...graph.sources, TOPICS_SOURCE], concepts: [...graph.concepts, ...layout.nodes], edges: [...graph.edges, ...layout.edges] };
}
