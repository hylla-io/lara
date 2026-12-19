import { normaliseTitle } from "karta";

/**
 * Does a title or an exercise number appear in the reader's notes? The notes are Savant's
 * prose: they write mathematics in LaTeX, list worked examples by number in a table headed
 * "Example", and give exercises as ranges ("#12–#20"). Sonnet writes the same things as
 * Unicode, as "Example 4.1.1" and as one number. Each test here is plain text work, no call.
 */

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "θ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};

/** Font and name commands whose argument is the text itself: \mathbb Q and \mathbb{Q} are the Q of ℚ, \operatorname{lcm} is lcm. */
const KEEP = new Set(["mathbb", "mathcal", "mathrm", "mathbf", "mathit", "mathsf", "mathfrak", "mathscr", "operatorname", "text", "textrm", "textit", "textbf", "boldsymbol"]);
const KEEP_ARG = new RegExp("\\\\(?:" + [...KEEP].join("|") + ")\\s*(?:\\{([^{}]*)\\}|([A-Za-z0-9]))", "gu");
/** Commands that read as a word: \pmod{481} is "mod 481", \sin x is "sin x". */
const WORDS = new Set(["mod", "pmod", "bmod", "gcd", "lcm", "sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "exp", "det", "dim", "ker", "max", "min", "lim", "sup", "inf", "deg", "arg"]);

/**
 * A title or a text with its mathematics read the same way whether written in LaTeX or in
 * Unicode, then as normaliseTitle reads it: "\(x^2\) is odd" and "x² is odd" give the same key,
 * as do "\(\mathbb Q\) is dense" and "ℚ is dense". Greek commands become their letter, word
 * commands their word, font commands their argument; other commands and the root sign part
 * words; superscript and subscript marks and braces go.
 */
export function mathKey(s: string): string {
  const t = s
    .replace(/\\([A-Za-z]+)/gu, (m, w: string) => (KEEP.has(w) ? m : GREEK[w] ?? (WORDS.has(w) ? " " + w.replace(/^[pb]mod$/u, "mod") + " " : " ")))
    .replace(KEEP_ARG, (_m, a: string | undefined, b: string | undefined) => " " + (a ?? b ?? "") + " ")
    .replace(/\\[^A-Za-z]/gu, " ")
    .replace(/[$√]/gu, " ")
    .replace(/[\^_{}]/gu, "");
  return normaliseTitle(t);
}

const BLACKBOARD: Record<string, string> = { N: "ℕ", Z: "ℤ", Q: "ℚ", R: "ℝ", C: "ℂ" };

/**
 * A title written in LaTeX, in Unicode when that is plain: "\(\mathbb Q\) is dense in \(\mathbb R\)"
 * is "ℚ is dense in ℝ". A title with any other command is left as it is.
 */
export function plainTitle(title: string): string {
  if (!title.includes("\\") && !title.includes("$")) return title;
  const t = title
    .replace(/\\mathbb\s*(?:\{([NZQRC])\}|([NZQRC]))/gu, (_m, a: string | undefined, b: string | undefined) => BLACKBOARD[a ?? b ?? ""] ?? "")
    .replace(/\\([A-Za-z]+)/gu, (m, w: string) => GREEK[w] ?? m)
    .replace(/\\[()]|\$/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return t.includes("\\") || t === "" ? title : t;
}

let lastNotes: { text: string; plain: string; math: string } | undefined;
function keys(notes: string): { plain: string; math: string } {
  if (lastNotes?.text !== notes) lastNotes = { text: notes, plain: "-" + normaliseTitle(notes) + "-", math: "-" + mathKey(notes) + "-" };
  return lastNotes;
}

/**
 * How a piece is looked for in the notes. "words": word for word, case, accents and punctuation
 * aside; the first check of every reply. "any-form": also with the mathematics spelled either
 * way, a numbered title by its row in a table, an exercise inside a range; used only on the
 * pieces the repairs leave, so a replayed run gives the same graph up to them.
 */
export type NotesMatch = "words" | "any-form";

/** Is the title found in the notes, as the match reads them? */
export function inNotes(title: string, notes: string, how: NotesMatch = "words"): boolean {
  const k = keys(notes);
  if (k.plain.includes("-" + normaliseTitle(title) + "-")) return true;
  return how === "any-form" && (k.math.includes("-" + mathKey(title) + "-") || labelledInNotes(title, notes));
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** The words a numbered title may start with: "Example 4.1.1", "Theorem 9.2.5". */
const LABEL = /^\s*(example|exercise|problem|theorem|lemma|corollary|proposition|definition|fact|remark)\s+(?:no\.?\s*)?#?(\d+(?:\.\d+)*[a-z]?)\s*$/iu;

/**
 * Is a numbered title such as "Example 8.1" listed in the notes, though not in those words?
 * True when a row of a table whose first header names the label ("| Example | In one line |")
 * starts with the number ("| 8.1 |"), or a list item under a heading that names the label
 * ("### Worked examples", "- **8.2.1** ...") starts with it.
 */
export function labelledInNotes(title: string, notes: string): boolean {
  const m = LABEL.exec(title);
  if (m === null) return false;
  const label = m[1]!.toLowerCase();
  const starts = new RegExp("^(?:" + label + "s?\\s+)?#?" + esc(m[2]!) + "(?![\\w]|\\.\\d)", "iu");
  let heading = "";
  let header: string | undefined;
  for (const raw of notes.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("|")) {
      const cells = line.split("|").slice(1, -1).map((c) => c.replace(/\*/gu, "").trim());
      if (cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/u.test(c))) continue;
      if (header === undefined) {
        header = (cells[0] ?? "").toLowerCase();
        continue;
      }
      if (header.includes(label) && starts.test(cells[0] ?? "")) return true;
      continue;
    }
    header = undefined;
    if (/^#{1,6}\s/u.test(line)) {
      heading = line.toLowerCase();
      continue;
    }
    const item = /^(?:[-*+]|\d+\.)\s+(.*)$/u.exec(line);
    if (item !== null && heading.includes(label) && starts.test(item[1]!.replace(/\*/gu, "").trim())) return true;
  }
  return false;
}

/**
 * Is the exercise number printed in the notes as a number of its own, or ("any-form") inside a
 * range of exercises the notes give, as "#12–#20" or "Try It #12–#14"? A range must start with "#", so a
 * range of pages ("pp. 555–558") is not read as one of exercises.
 */
export function numberInNotes(number: string, notes: string, how: NotesMatch = "words"): boolean {
  const n = number.trim();
  if (n === "") return false;
  if (new RegExp("(^|[^\\w.])" + esc(n) + "(?![\\w]|\\.\\d)", "u").test(notes)) return true;
  if (how === "words") return false;
  const m = /^(.*?)#?(\d+)$/u.exec(n);
  if (m === null) return false;
  const prefix = m[1]!.trim();
  const k = Number(m[2]);
  const range = new RegExp((prefix !== "" ? esc(prefix) + "\\s*" : "") + "#(\\d+)\\s*[–—-]\\s*#?(\\d+)", "gu");
  for (const r of notes.matchAll(range)) {
    const a = Number(r[1]);
    const b = Number(r[2]);
    if (a <= k && k <= b && b - a <= 200) return true;
  }
  return false;
}
