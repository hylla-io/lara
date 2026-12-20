/**
 * The page's words worth hinting to a listener or a fixer: names, mathematical terms, identifiers and
 * rare words, ranked and cut to a budget of characters. A transcription prompt is read only up to
 * about 224 tokens (Whisper), so the budget is in characters, with room to spare.
 */

export type TermKind = "name" | "maths" | "identifier" | "rare";

export interface Term {
  readonly text: string;
  readonly kind: TermKind;
  readonly score: number;
  readonly count: number;
}

export interface TermOptions {
  /** The most characters of the prompt's term list. Default 480. */
  readonly budgetChars?: number;
  /** The most key terms. Default 50. */
  readonly maxTerms?: number;
  /** Key terms longer than this are left out. Default 50. */
  readonly maxTermChars?: number;
}

export interface PageTerms {
  /** Ranked, best first; only those inside the budget. */
  readonly terms: readonly Term[];
  /** The terms as a transcription prompt, or "" when there are none. */
  readonly prompt: string;
  /** The terms for a keyterms[] or keywords[] field. */
  readonly keyterms: readonly string[];
}

const words = (s: string): Set<string> => new Set(s.split(/\s+/u).filter((w) => w !== ""));

/** Common English and Swedish words: never hinted. */
export const COMMON: ReadonlySet<string> = words(
  "a about above after again against all almost also although always am among an and another any anything are around as at away back be became because become been before being below between both but by can cannot could did do does doing done down during each either else enough even ever every example first for from further get gets given gives go going good great had has have having he her here hers him his how however i if in into is it its itself just know last later least less let like likely made make makes making many may me might more most much must my need never new next no nor not now number of off often on once one only or other others our out over own part people place point put rather really right same say says see seem shall she should show shows since so some something sometimes still such take than that the their them then there therefore these they thing things think this those though through thus time to too two under until up upon us use used uses using very want was way we well were what when where whether which while who whole why will with within without would yes yet you your " +
    "able across actually already answer area ask asked based begin call called case cases change check clear close come comes common consider course different easy end equal especially fact far few find finds follow following form found full general give help high hold important instead keep kind large left line long look low main mean means mind move near note open order page possible problem problems question read real result results second set short simple small start state step study sure tell term terms test text three true turn understand value values view work works write written wrong year years " +
    "och att det som en på är av för med till den har de inte om ett han men var jag sig från vi så kan man när år säger hon under också efter eller nu sin där vid mot ska skulle kommer ut får finns vara hade alla andra mycket än här då sedan över bara in blir upp även vad få två vill ha många hur mer går sitt både nya fram dag ingen inga inget mellan någon något några dessa denna detta deras dess hans hennes vår våra vårt min mitt mina din ditt dina dig mig oss er hos utan sådan sådana sätt samma varje vilken vilket vilka eftersom därför alltså redan aldrig alltid kanske ofta igen nog själv hela helt ganska lite stor stora liten små ny nytt först sist första sista göra gör gjorde gjort se ser såg sett ta tar tog tagit ge ger gav givit komma kom kommit bli blev blivit fråga svar exempel sida sidan text uppgift uppgifter lösning lösa visa visar betyder enligt",
);

/** Words of mathematics worth hinting (spelling matters to a listener). Inflected forms are matched by suffix. */
export const MATHS: ReadonlySet<string> = words("abelian adjoint affine algebra algebraic antiderivative asymptote asymptotic automorphism axiom basis bijection bijective binomial bounded calculus cardinality coefficient cofactor commutative compact complement conjugate continuity continuous converge convergence convergent corollary coset covariance cyclic decomposition derivative determinant diagonal diagonalizable differentiable differential dimension discriminant divergence divergent divisor domain eigenspace eigenvalue eigenvector ellipse epsilon equivalence euclidean exponent exponential factorial fibonacci functional gradient group hessian homeomorphism homomorphism hyperbola hyperbolic hypotenuse idempotent identity image injective infimum infinitesimal integrable integral integrand integration interval invariant inverse invertible isomorphic isomorphism jacobian kernel lagrangian laplacian lemma limit linear logarithm manifold matrix matrices maximum measurable metric minimum modulo monotone monotonic morphism multiplicity nilpotent norm normal nullspace orthogonal orthonormal parabola parametric partial permutation polynomial postulate prime probability projection proof quadratic quotient radian radius rank rational recursion reflexive residue scalar sequence series simplex singular skew span spectral spectrum subgroup subspace supremum surjective symmetric tangent tensor theorem topology trace transitive transpose trigonometric variance vector " + "derivata gränsvärde funktion matris egenvärde egenvektor vektor vektorrum delrum linjär avbildning injektiv surjektiv bijektiv kontinuerlig kontinuitet konvergent divergent serie följd talföljd polynom primtal sats lemma bevis olikhet ekvation derivera integrera primitiv kvadratrot logaritm sannolikhet väntevärde varians ortogonal ortonormal summa produkt");

/** LaTeX commands with a spoken name, and how much the name is worth as a hint. */
const SPOKEN: Readonly<Record<string, readonly [string, number]>> = (() => {
  const out: Record<string, readonly [string, number]> = {};
  const greek = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega";
  for (const g of greek.split(" ")) out[g] = [g, 2.5];
  for (const g of "Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega".split(" ")) out[g] = [g.toLowerCase(), 2.5];
  for (const [v, g] of [["varepsilon", "epsilon"], ["vartheta", "theta"], ["varphi", "phi"], ["varrho", "rho"], ["varsigma", "sigma"], ["varpi", "pi"]] as const) out[v] = [g, 2.5];
  const named: readonly (readonly [string, string])[] = [
    ["int", "integral"], ["iint", "double integral"], ["iiint", "triple integral"], ["oint", "contour integral"],
    ["sum", "sum"], ["prod", "product"], ["lim", "limit"], ["limsup", "limit superior"], ["liminf", "limit inferior"],
    ["sup", "supremum"], ["inf", "infimum"], ["partial", "partial"], ["nabla", "nabla"], ["infty", "infinity"],
    ["sqrt", "square root"], ["det", "determinant"], ["ker", "kernel"], ["dim", "dimension"], ["gcd", "greatest common divisor"],
    ["log", "logarithm"], ["ln", "natural logarithm"], ["exp", "exponential"], ["binom", "binomial"],
    ["otimes", "tensor product"], ["oplus", "direct sum"], ["cong", "congruent"], ["equiv", "equivalent"], ["propto", "proportional"],
    ["forall", "for all"], ["exists", "there exists"], ["emptyset", "empty set"], ["varnothing", "empty set"], ["perp", "perpendicular"],
    ["hbar", "h-bar"], ["ell", "ell"], ["arcsin", "arcsine"], ["arccos", "arccosine"], ["arctan", "arctangent"],
    ["sinh", "hyperbolic sine"], ["cosh", "hyperbolic cosine"], ["tanh", "hyperbolic tangent"], ["mapsto", "maps to"],
  ];
  for (const [c, name] of named) out[c] = [name, 1.5];
  return out;
})();

/** Commands whose braced argument is words: \text{...}, \operatorname{...}, \emph{...}. */
const WORD_ARG = /\\(?:text|textrm|textit|textbf|emph|operatorname|mathrm|mathit|mbox)\s*\{([^{}]*)\}/gu;
/** Math spans: $$…$$, $…$, \(…\), \[…\], and the usual display environments. */
const MATH_SPAN = /\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\\begin\{(equation|align|gather|multline|eqnarray)\*?\}[\s\S]*?\\end\{\1\*?\}/gu;
const COMMAND = /\\([A-Za-z]+)/gu;
const TOKEN = /[\p{L}\p{N}][\p{L}\p{M}\p{N}_'’\-–]*[\p{L}\p{M}\p{N}]|\p{L}/gu;

interface Found {
  text: string;
  kind: TermKind;
  base: number;
  count: number;
  /** Times seen not inside a longer name. */
  solo: number;
  first: number;
  forms: Map<string, number>;
}

const KIND_SCORE: Record<TermKind, number> = { name: 3, identifier: 3, maths: 2, rare: 1 };

function strip(token: string): string {
  return token.replace(/['’]s$/u, "").replace(/^[-–]+|[-–]+$/gu, "");
}

const isCapital = (s: string): boolean => /^\p{Lu}/u.test(s);
const isAllCaps = (s: string): boolean => /^[\p{Lu}\p{N}]{2,}$/u.test(s) && /\p{Lu}/u.test(s);
const isIdentifier = (s: string): boolean => /_/u.test(s) || /\p{Ll}\p{Lu}/u.test(s) || (/\p{L}/u.test(s) && /\p{N}/u.test(s)) || isAllCaps(s);

/** The base form of a maths word, matching inflected forms by their endings; null when it is not one. */
function mathsLemma(lower: string): string | null {
  if (MATHS.has(lower)) return lower;
  for (const end of ["erna", "arna", "es", "en", "er", "ar", "na", "s", "n"]) if (lower.endsWith(end) && MATHS.has(lower.slice(0, -end.length))) return lower.slice(0, -end.length);
  return null;
}

/** One word of prose, with whether it starts a sentence and whether it follows the previous word after one space. */
interface Word {
  readonly token: string;
  readonly sentenceStart: boolean;
  readonly joined: boolean;
}

/** A sentence starts after . ! ? : and a space, after a blank line, after a list or heading mark, and at the start. */
const SENTENCE_BREAK = /[.!?:]\s|\n\s*\n|\n\s*(?:[-*•#]+|\d+[.)])\s|^\s*#+\s/u;

function wordsOf(prose: string, inWordArg: boolean): Word[] {
  const out: Word[] = [];
  let lastEnd = 0;
  for (const m of prose.matchAll(TOKEN)) {
    const start = m.index ?? 0;
    const between = prose.slice(lastEnd, start);
    const sentenceStart = !inWordArg && (lastEnd === 0 || SENTENCE_BREAK.test(between));
    lastEnd = start + m[0].length;
    const token = strip(m[0]);
    if (token !== "") out.push({ token, sentenceStart, joined: between === " " });
  }
  return out;
}

interface Seen {
  /** Lower-case words seen with a capital inside a sentence. */
  readonly midCaps: Set<string>;
}

function classify(token: string, sentenceStart: boolean, seen: Seen): TermKind | null {
  const lower = token.toLowerCase();
  if (/^\p{N}+$/u.test(token)) return null;
  if (isIdentifier(token)) return "identifier";
  const parts = token.split(/[-–]/u);
  if (parts.length > 1 && parts.some((p) => isCapital(p) && !COMMON.has(p.toLowerCase()))) return "name";
  // A capital at a sentence's start says nothing, unless the word has a capital elsewhere too.
  if (isCapital(token) && token.length > 1 && (!sentenceStart || seen.midCaps.has(lower)) && mathsLemma(lower) === null) return "name";
  if (COMMON.has(lower)) return null;
  if (mathsLemma(lower) !== null) return "maths";
  if (token.length >= 9) return "rare";
  if (/[^\x00-\x7f]/u.test(token) && token.length >= 7) return "rare";
  return null;
}

/** The page's terms, ranked and budgeted. The page text may hold LaTeX. */
export function pageTerms(pageText: string, options: TermOptions = {}): PageTerms {
  const budget = options.budgetChars ?? 480;
  const maxTerms = options.maxTerms ?? 50;
  const maxTermChars = options.maxTermChars ?? 50;
  const text = pageText.normalize("NFC");
  const found = new Map<string, Found>();
  let order = 0;
  const add = (key: string, surface: string, kind: TermKind, base: number, inPhrase = false): void => {
    const f = found.get(key);
    order += 1;
    if (f === undefined) {
      found.set(key, { text: surface, kind, base, count: 1, solo: inPhrase ? 0 : 1, first: order, forms: new Map([[surface, 1]]) });
      return;
    }
    f.count += 1;
    if (!inPhrase) f.solo += 1;
    f.forms.set(surface, (f.forms.get(surface) ?? 0) + 1);
    if (KIND_SCORE[kind] * base > KIND_SCORE[f.kind] * f.base) {
      f.kind = kind;
      f.base = base;
    }
  };

  // Every command with a spoken name, in maths or prose.
  for (const m of text.matchAll(COMMAND)) {
    const spoken = SPOKEN[m[1] ?? ""];
    if (spoken !== undefined) add(mathsLemma(spoken[0]) ?? spoken[0], spoken[0], "maths", spoken[1] / KIND_SCORE.maths);
  }
  // Prose: maths spans removed, word commands reduced to their words, other commands dropped;
  // and the words inside \text{…} and friends, wherever they are.
  const prose = text
    .replace(MATH_SPAN, " ")
    .replace(/\\(?:emph|textbf|textit)\s*\{([^{}]*)\}/gu, "$1")
    .replace(WORD_ARG, " ")
    .replace(/\\(?:begin|end)\{[^}]*\}/gu, " ")
    .replace(/\\[A-Za-z]+\*?/gu, " ")
    .replace(/[{}]/gu, " ");
  const runs: Word[][] = [wordsOf(prose, false), ...[...text.matchAll(WORD_ARG)].filter((m) => !/^\\(?:emph|textbf|textit)/u.test(m[0])).map((m) => wordsOf(m[1] ?? "", true))];
  const seen: Seen = { midCaps: new Set() };
  for (const run of runs) for (const w of run) if (!w.sentenceStart && isCapital(w.token)) seen.midCaps.add(w.token.toLowerCase());

  for (const run of runs) {
    let pending: string[] = [];
    const flush = (): void => {
      if (pending.length > 1) {
        const phrase = pending.join(" ");
        add(phrase.toLowerCase(), phrase, "name", 1.2);
        // The words of a name were counted alone; take that back.
        for (const p of pending) {
          const f = found.get(p.toLowerCase());
          if (f !== undefined) f.solo -= 1;
        }
      }
      pending = [];
    };
    for (const w of run) {
      if (!w.joined) flush();
      const kind = classify(w.token, w.sentenceStart, seen);
      if (kind === "name") pending.push(w.token);
      else flush();
      if (kind === null) continue;
      const lower = w.token.toLowerCase();
      add(kind === "maths" ? (mathsLemma(lower) ?? lower) : lower, w.token, kind, 1);
    }
    flush();
  }

  const ranked = [...found.values()]
    .filter((f) => f.solo > 0 || f.kind !== "name" || f.text.includes(" "))
    .map((f) => {
      const capitalFirst = f.kind === "name" ? 1 : -1;
      const forms = [...f.forms.entries()].sort((a, b) => b[1] - a[1] || capitalFirst * ((isCapital(b[0]) ? 1 : 0) - (isCapital(a[0]) ? 1 : 0)));
      const surface = forms[0]?.[0] ?? f.text;
      return { text: surface, kind: f.kind, score: KIND_SCORE[f.kind] * f.base * (1 + Math.log2(f.count)), count: f.count, first: f.first };
    })
    .sort((a, b) => b.score - a.score || a.first - b.first);

  const terms: Term[] = [];
  let used = 0;
  for (const r of ranked) {
    if (terms.length >= maxTerms) break;
    if (r.text.length > maxTermChars) continue;
    const cost = (terms.length === 0 ? 0 : 2) + r.text.length;
    if (used + cost > budget) continue;
    used += cost;
    terms.push({ text: r.text, kind: r.kind, score: Math.round(r.score * 100) / 100, count: r.count });
  }
  return { terms, prompt: terms.length === 0 ? "" : terms.map((t) => t.text).join(", ") + ".", keyterms: terms.map((t) => t.text) };
}
