/**
 * Normal forms for comparing readings: two strings that differ only in how they are typed,
 * not in what they say, normalise to the same string.
 *
 * LaTeX: Unicode NFC; all whitespace removed (a space is kept only where a command name meets a
 * letter); spacing commands dropped (\, \; \: \! "\ " ~ \quad \qquad \enspace
 * \thinspace \medspace \thickspace \negthinspace \negmedspace \negthickspace
 * \hspace{..} \hspace*{..}); \left and \right dropped, keeping their delimiter (\left. and
 * \right. vanish); \displaystyle and \textstyle dropped; \dfrac and \tfrac become \frac;
 * a bare one-token argument of \frac, \binom, \sqrt and the accent and font commands
 * gets its braces (\frac12 is \frac{1}{2}); redundant braces removed: one token after ^ or _ (x^{2} is x^2), and a group that is no
 * command's argument when it holds one token or is not followed by ^, _ or '. Line breaks (\\)
 * and alignment (&) are kept: they are the person's structure.
 *
 * Text: Unicode NFC, runs of spaces and tabs become one space, each line trimmed, blank lines
 * dropped.
 */

const SPACING_WORDS = new Set([
  "quad", "qquad", "enspace", "thinspace", "medspace", "thickspace",
  "negthinspace", "negmedspace", "negthickspace", "displaystyle", "textstyle",
]);
const SPACING_SYMBOLS = new Set([",", ";", ":", "!", " "]);

/** A LaTeX token and where it sits in the source, end exclusive. */
export interface TokenSpan {
  readonly token: string;
  readonly start: number;
  readonly end: number;
}

/** Splits LaTeX into control words, control symbols and single characters, dropping whitespace, with offsets. */
export function latexTokenSpans(latex: string): TokenSpan[] {
  const out: TokenSpan[] = [];
  const s = latex;
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    let len: number;
    if (ch === "\\") {
      const word = /^\\[a-zA-Z]+\*?/.exec(s.slice(i, i + 64));
      len = word ? word[0].length : Math.min(2, s.length - i);
    } else if (/\s/.test(ch)) {
      i++;
      continue;
    } else {
      len = String.fromCodePoint(s.codePointAt(i)!).length;
    }
    out.push({ token: s.slice(i, i + len), start: i, end: i + len });
    i += len;
  }
  return out;
}

/** Splits LaTeX into control words, control symbols and single characters, dropping whitespace. */
export function tokenizeLatex(latex: string): string[] {
  return latexTokenSpans(latex.normalize("NFC")).map((t) => t.token);
}

const isWord = (t: string | undefined): boolean => t !== undefined && /^\\[a-zA-Z]+\*?$/.test(t);

function dropSpacing(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t === "~") continue;
    if (t.length === 2 && t[0] === "\\" && SPACING_SYMBOLS.has(t[1]!)) continue;
    if (isWord(t) && SPACING_WORDS.has(t.slice(1))) continue;
    if (t === "\\hspace" || t === "\\hspace*") {
      i = skipGroup(tokens, i + 1);
      continue;
    }
    if (t === "\\left" || t === "\\right") {
      if (tokens[i + 1] === ".") i++;
      continue;
    }
    out.push(t === "\\dfrac" || t === "\\tfrac" ? "\\frac" : t);
  }
  return out;
}

/** The index of the last token of the brace group starting at `at`, or at - 1 when none starts there. */
function skipGroup(tokens: readonly string[], at: number): number {
  if (tokens[at] !== "{") return at - 1;
  const end = matchBrace(tokens, at);
  return end < 0 ? tokens.length - 1 : end;
}

function matchBrace(tokens: readonly string[], open: number): number {
  let depth = 0;
  for (let j = open; j < tokens.length; j++) {
    if (tokens[j] === "{") depth++;
    else if (tokens[j] === "}" && --depth === 0) return j;
  }
  return -1;
}

function dropBraces(tokens: string[]): string[] {
  let changed = true;
  let ts = tokens;
  while (changed) {
    changed = false;
    for (let i = 0; i < ts.length; i++) {
      if (ts[i] !== "{") continue;
      const end = matchBrace(ts, i);
      if (end < 0) break;
      const inner = ts.slice(i + 1, end);
      const before = ts[i - 1];
      const after = ts[end + 1];
      const script = before === "^" || before === "_";
      const argument = isWord(before) || before === "}" || before === "]";
      const single = inner.length === 1 && inner[0] !== "{" && inner[0] !== "}";
      const binds = after === "^" || after === "_" || after === "'";
      const redundant = script ? single : !argument && (single || (!binds && inner.length > 0) || inner.length === 0);
      if (redundant) {
        ts = [...ts.slice(0, i), ...inner, ...ts.slice(end + 1)];
        changed = true;
        break;
      }
    }
  }
  return ts;
}

/** Commands whose arguments may be written bare, and how many they take. */
const ARGUMENTS = new Map<string, number>([
  ["\\frac", 2], ["\\binom", 2], ["\\sqrt", 1],
  ["\\hat", 1], ["\\bar", 1], ["\\vec", 1], ["\\tilde", 1], ["\\dot", 1], ["\\ddot", 1],
  ["\\overline", 1], ["\\underline", 1], ["\\widehat", 1], ["\\widetilde", 1],
  ["\\mathbf", 1], ["\\mathrm", 1], ["\\mathit", 1], ["\\mathbb", 1], ["\\mathcal", 1],
]);

/** Gives every bare one-token argument its braces, so \frac12 and \frac{1}{2} read the same. */
function braceArguments(tokens: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  const copyGroup = (open: string, close: string) => {
    let depth = 0;
    while (i < tokens.length) {
      const t = tokens[i++]!;
      out.push(t);
      if (t === open) depth++;
      else if (t === close && --depth === 0) return;
    }
  };
  while (i < tokens.length) {
    const t = tokens[i++]!;
    out.push(t);
    const n = ARGUMENTS.get(t);
    if (n === undefined) continue;
    if (t === "\\sqrt" && tokens[i] === "[") copyGroup("[", "]");
    for (let k = 0; k < n && i < tokens.length; k++) {
      const next = tokens[i]!;
      if (next === "{") copyGroup("{", "}");
      else if (next === "}" || next === "&" || next === "\\\\") break;
      else out.push("{", tokens[i++]!, "}");
    }
  }
  return out;
}

function join(tokens: readonly string[]): string {
  let out = "";
  tokens.forEach((t, i) => {
    if (i > 0 && isWord(tokens[i - 1]) && /^[a-zA-Z]/.test(t)) out += " ";
    out += t;
  });
  return out;
}

export function normaliseLatex(latex: string): string {
  return join(dropBraces(braceArguments(dropSpacing(tokenizeLatex(latex)))));
}

export function normaliseText(text: string): string {
  return text
    .normalize("NFC")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}
