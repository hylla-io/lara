import { DEFAULT_LIMITS, type Graph, normaliseTitle } from "karta";

/**
 * Concept names and gists made fit to show, by rule and with no call, over what the run already
 * holds (the merged graph and Savant's notes in the call logs). Run after the join, before stage
 * D, every time: the same input gives the same output, and a graph it has already tidied comes
 * back unchanged, so a stopped run that starts again does the same work.
 *
 * - A concept titled only by its book's label ("Theorem 6.4", "Example 3.2.1") is not a good
 *   node name. When the notes name the result ("Mean value theorem (Thm. 6.4)", "Theorem 6.4
 *   (Rolle)", "**Domain, codomain, range** — Definition 12.2"), it takes that name and keeps the
 *   label as an alias and as label. Otherwise it keeps its title and is marked numbered, so a page
 *   can leave it out of Surprise and rank it below named concepts in search.
 * - Mathematics in a title, gist or summary is LaTeX between $…$, always: \(…\) and \[…\] become
 *   $…$, and bare markup ("x_tr=x_c that dies out when c>0") is put between $ signs
 *   ("$x_{tr}=x_c$ that dies out when $c>0$"). Unicode mathematics (∅, ℝ, x²) is left as it is.
 */

/** The label words a numbered title starts with, each with the short forms notes use. */
const LABELS: Readonly<Record<string, readonly string[]>> = {
  theorem: ["theorem", "thm"],
  proposition: ["proposition", "prop"],
  lemma: ["lemma", "lem"],
  corollary: ["corollary", "cor"],
  definition: ["definition", "defn", "def"],
  example: ["example", "ex"],
  exercise: ["exercise"],
  problem: ["problem"],
  fact: ["fact"],
  remark: ["remark", "rem"],
  claim: ["claim"],
  axiom: ["axiom"],
  algorithm: ["algorithm"],
  conjecture: ["conjecture"],
};
const LABEL_OF = new Map(Object.entries(LABELS).flatMap(([label, forms]) => forms.map((f) => [f, label] as const)));
const FORMS = [...LABEL_OF.keys()].sort((a, b) => b.length - a.length).join("|");
const NUMBER = "(\\d+(?:\\.\\d+)*[a-z]?)";

/** A title that is only a label and a number: "Theorem 6.4", "Example 3.2.1", "Fact 1.1". */
const BARE = new RegExp("^\\s*(" + Object.keys(LABELS).join("|") + ")\\s+(?:no\\.?\\s*)?#?" + NUMBER + "\\s*$", "iu");

/** The label and number of a title that is only that, or null. */
export function numberedLabel(title: string): { label: string; number: string } | null {
  const m = BARE.exec(title);
  return m === null ? null : { label: m[1]!.toLowerCase(), number: m[2]! };
}

const key = (label: string, number: string): string => label + " " + number;

/** Words a name never starts with: a name cut out of the middle of a sentence ("is a UFD", "as a vector space"). */
const NOT_FIRST = new Set(["is", "are", "as", "of", "in", "on", "at", "to", "for", "with", "under", "by", "and", "or", "if", "then", "when", "where", "which", "that", "this", "these", "so", "a", "an", "it", "its", "see", "needs", "uses", "from", "page", "section", "chapter", "note"]);

/** A name a person would give a node: at most karta's title words, letters only, no page, quote, number, symbol or other label. */
function cleanName(raw: string): string | null {
  const name = raw.replace(/\*\*/gu, "").replace(/^[\s|*•-]+|[\s|*:.,;—–-]+$/gu, "").replace(/\s+/gu, " ").trim();
  if (name.length < 3 || name.length > 60) return null;
  const words = name.split(" ");
  if (words.length > DEFAULT_LIMITS.titleWords) return null;
  if (NOT_FIRST.has(words[0]!.toLowerCase())) return null;
  // Letters, digits, apostrophes, hyphens, commas and spaces only: mathematics is no node name.
  if (!/^[\p{L}\p{N}'’ ,\-–]+$/u.test(name)) return null;
  if (/[§“”"|;\\$=<>{}\[\]]|\bpp?\.\s*\d|^\d|^(?:see|needs?|uses?|in|on|by|from|and|or|with|for|page|section|chapter|note)\b/iu.test(name)) return null;
  if (new RegExp("\\b(?:" + FORMS + ")\\.?\\s+\\d", "iu").test(name)) return null;
  if (!/[A-Za-z]{3}/u.test(name)) return null;
  return name;
}

/**
 * The names the notes give numbered results, by label and number ("theorem 6.4" to "Mean value
 * theorem"). Read from three forms: "Name (Thm. 6.4)", "Theorem 6.4 (Name)" and "Name — Theorem
 * 6.4". A number named two ways keeps the name given most often (ties: the first).
 */
export function notesNames(notes: string): Map<string, string> {
  const seen = new Map<string, Map<string, number>>();
  const add = (form: string, number: string, raw: string): void => {
    const label = LABEL_OF.get(form.toLowerCase());
    const name = cleanName(raw);
    if (label === undefined || name === null) return;
    const k = key(label, number);
    const names = seen.get(k) ?? new Map<string, number>();
    names.set(name, (names.get(name) ?? 0) + 1);
    seen.set(k, names);
  };
  // A name starts where a cell, an item or a clause starts, never in the middle of a sentence.
  const before = new RegExp("(?:^|[|*•(:;]\\s*|\\s[-—–]\\s+|^\\s*[-+]\\s+)(\\p{L}[^()|\\n;:.]{1,60}?)\\s*\\((" + FORMS + ")\\.?\\s+" + NUMBER + "\\)", "giu");
  const after = new RegExp("\\b(" + FORMS + ")\\.?\\s+" + NUMBER + "\\**\\s*\\(([^()\\n]{3,60})\\)", "giu");
  const dash = new RegExp("(?:^|[|•*]\\s*|-\\s+)\\**([A-Za-z][^|—–:()\\n]{1,60}?)\\**\\s*[—–]\\s*(" + FORMS + ")\\.?\\s+" + NUMBER + "\\b", "gimu");
  for (const line of notes.split("\n")) {
    if (!/\d/u.test(line)) continue;
    for (const m of line.matchAll(before)) add(m[2]!, m[3]!, m[1]!);
    for (const m of line.matchAll(after)) add(m[1]!, m[2]!, m[3]!);
    for (const m of line.matchAll(dash)) add(m[2]!, m[3]!, m[1]!);
  }
  const out = new Map<string, string>();
  for (const [k, names] of seen) out.set(k, [...names].reduce((a, b) => (b[1] > a[1] ? b : a))[0]);
  return out;
}

/** The text of every answer in a call log (JSON lines); the notes of a book are its Savant answers. */
export function answersOfCallLog(text: string | null): string {
  if (text === null) return "";
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v = JSON.parse(line) as { text?: unknown };
      if (typeof v.text === "string" && v.text !== "") out.push(v.text);
    } catch {
      // A torn last line of a stopped run: the lines before it still count.
    }
  }
  return out.join("\n");
}

const MATH_TOKEN = /\\[A-Za-z]+|[A-Za-z0-9)\]}][_^]|[_^][{A-Za-z0-9]|[A-Za-z0-9)][=<>≤≥][A-Za-z0-9(-]/u;
const OPERATOR = /^[=<>≤≥+\-−·×*/]$/u;

/** One run of markup as LaTeX: a subscript or superscript of more than one character is braced. */
function asLatex(run: string): string {
  return run.replace(/([_^])([A-Za-z0-9]{2,})/gu, "$1{$2}");
}

const OPENS = "([{";
const CLOSES = ")]}";
/** Brackets a piece of text leaves open, and closes it has no opener for. */
export function bracketBalance(s: string): { open: number; close: number } {
  const stack: string[] = [];
  let close = 0;
  for (const ch of s) {
    if (OPENS.includes(ch)) stack.push(ch);
    else if (CLOSES.includes(ch)) {
      if (stack.length > 0 && stack.at(-1) === OPENS[CLOSES.indexOf(ch)]) stack.pop();
      else close++;
    }
  }
  return { open: stack.length, close };
}
/** A run's sentence punctuation at its end, and a closing bracket there that closes nothing in it: "x_1=2.)" ends ".)". */
function splitTail(run: string): { body: string; tail: string } {
  let body = run;
  while (body.length > 0) {
    const last = body.at(-1)!;
    if (!".,;:!?".includes(last) && !(CLOSES.includes(last) && bracketBalance(body).close > 0)) break;
    body = body.slice(0, -1);
  }
  return { body, tail: run.slice(body.length) };
}
/** How many words a run may take on either side to close its brackets: "C(n, k)=n!/(k!(n−k)!)" reaches back one. */
const MAX_REACH = 6;

/**
 * Bare markup in plain words put between $ signs; words and Unicode mathematics stay as they are. A run never cuts a
 * bracket pair: one that closes a bracket opened in the words before it ("C(n, k)=…") or opens one closed after it
 * ("e^(ln x)") takes those words in, up to MAX_REACH words a side; when that does not balance it, the run is as found.
 */
function wrapBare(text: string): string {
  const t = text.split(/(\s+)/u);
  const space = (s: string | undefined): boolean => s !== undefined && /^\s+$/u.test(s);
  const runs: [number, number][] = [];
  for (let i = 0; i < t.length; i++) {
    const tok = t[i]!;
    if (tok === "" || space(tok) || !MATH_TOKEN.test(tok)) continue;
    // A run: math tokens, and operators between them, joined by their spaces.
    let j = i;
    while (space(t[j + 1]) && t[j + 2] !== undefined && (MATH_TOKEN.test(t[j + 2]!) || (OPERATOR.test(t[j + 2]!) && t[j + 4] !== undefined && MATH_TOKEN.test(t[j + 4]!)))) j += 2;
    let [a, z] = [i, j];
    const body = (x: number, y: number): string => splitTail(t.slice(x, y + 1).join("")).body;
    for (let k = 0; k < MAX_REACH && bracketBalance(body(a, z)).close > 0 && a - 2 >= (runs.at(-1)?.[1] ?? -1) + 1 && a - 2 >= 0; k++) a -= 2;
    for (let k = 0; k < MAX_REACH && bracketBalance(body(a, z)).open > 0 && z + 2 < t.length; k++) z += 2;
    const b = bracketBalance(body(a, z));
    if (b.open > 0 || b.close > 0) [a, z] = [i, j];
    runs.push([a, z]);
    i = z;
  }
  const out: string[] = [];
  let at = 0;
  for (const [a, z] of runs) {
    out.push(t.slice(at, a).join(""));
    const { body, tail } = splitTail(t.slice(a, z + 1).join(""));
    out.push("$" + asLatex(body) + "$" + tail);
    at = z + 1;
  }
  out.push(t.slice(at).join(""));
  return out.join("");
}

/**
 * A title, gist or summary with its mathematics as LaTeX between $…$: \(…\) and \[…\] become
 * $…$; outside $…$, bare markup is wrapped. Text with no markup comes back as it is.
 */
export function mathText(text: string): string {
  const fenced = text.replace(/\\\(([\s\S]+?)\\\)/gu, (_m, x: string) => "$" + x.trim() + "$").replace(/\\\[([\s\S]+?)\\\]/gu, (_m, x: string) => "$" + x.trim() + "$");
  return fenced.split(/(\$[^$]*\$)/u).map((piece) => (piece.startsWith("$") && piece.endsWith("$") && piece.length > 1 ? piece : wrapBare(piece))).join("");
}

export interface TitleChange {
  id: string;
  from: string;
  /** The new title; the old one when only marked. */
  to: string;
  how: "named" | "numbered" | "numbered-name-taken";
}

export interface Tidied {
  graph: Graph;
  titles: TitleChange[];
  /** Concepts whose title, gist or summary had its mathematics put between $ signs. */
  math: string[];
}

/**
 * The tidy pass over a graph (see the file's comment). notes gives each book's notes by source id.
 * A name is taken only when no other concept of the same book already has it (else that name is
 * an alias and the concept is marked numbered).
 */
export function tidyConcepts(graph: Graph, notes: ReadonlyMap<string, string>): Tidied {
  const names = new Map<string, Map<string, string>>();
  const namesOf = (book: string): Map<string, string> => {
    let n = names.get(book);
    if (n === undefined) names.set(book, (n = notesNames(notes.get(book) ?? "")));
    return n;
  };
  const taken = new Map<string, Set<string>>();
  for (const c of graph.concepts) {
    const book = c.spans[0]?.source ?? "";
    const set = taken.get(book) ?? new Set<string>();
    set.add(normaliseTitle(c.title));
    taken.set(book, set);
  }
  const titles: TitleChange[] = [];
  const math: string[] = [];
  const concepts = graph.concepts.map((c) => {
    let next = c;
    const found = c.label === undefined ? numberedLabel(c.title) : null;
    if (found !== null) {
      const book = c.spans[0]?.source ?? "";
      const name = namesOf(book).get(key(found.label, found.number));
      const free = name !== undefined && !taken.get(book)!.has(normaliseTitle(name));
      if (name !== undefined && free) {
        taken.get(book)!.add(normaliseTitle(name));
        next = { ...c, title: name, label: c.title, aliases: [...new Set([...(c.aliases ?? []), c.title])] };
        titles.push({ id: c.id, from: c.title, to: name, how: "named" });
      } else {
        next = { ...c, label: c.title, numbered: true, ...(name !== undefined ? { aliases: [...new Set([...(c.aliases ?? []), name])] } : {}) };
        titles.push({ id: c.id, from: c.title, to: c.title, how: name !== undefined ? "numbered-name-taken" : "numbered" });
      }
    }
    // A field whose wrapped form would pass karta's limits keeps its words as they were.
    const words = (s: string): number => s.trim().split(/\s+/u).length;
    const within = (old: string, wrapped: string, ok: (s: string) => boolean): string => (ok(wrapped) ? wrapped : old);
    const title = within(next.title, mathText(next.title), (s) => words(s) <= DEFAULT_LIMITS.titleWords);
    const one = within(next.one_line, mathText(next.one_line), (s) => s.length <= DEFAULT_LIMITS.oneLineChars);
    const short = within(next.short, mathText(next.short), (s) => words(s) <= DEFAULT_LIMITS.shortWords);
    if (title !== next.title || one !== next.one_line || short !== next.short) {
      math.push(c.id);
      next = { ...next, title, one_line: one, short };
    }
    return next;
  });
  return { graph: { ...graph, concepts }, titles, math };
}
