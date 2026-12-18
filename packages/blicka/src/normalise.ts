/**
 * Normal forms for comparing readings: two strings that differ only in how they are typed,
 * not in what they say, normalise to the same string.
 *
 * LaTeX: Unicode NFC; all whitespace removed (a space is kept only where a command name meets a
 * letter); spacing commands dropped (\, \; \: \! "\ " ~ \quad \qquad \enspace
 * \thinspace \medspace \thickspace \negthinspace \negmedspace \negthickspace
 * \hspace{..} \hspace*{..}); \left and \right dropped, keeping their delimiter (\left. and
 * \right. vanish); \displaystyle and \textstyle dropped; \dfrac and \tfrac become \frac;
 * redundant braces removed: one token after ^ or _ (x^{2} is x^2), and a group that is no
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

/** Splits LaTeX into control words, control symbols and single characters, dropping whitespace. */
export function tokenizeLatex(latex: string): string[] {
  const out: string[] = [];
  const s = latex.normalize("NFC");
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === "\\") {
      const word = /^\\[a-zA-Z]+\*?/.exec(s.slice(i, i + 64));
      if (word) {
        out.push(word[0]);
        i += word[0].length;
      } else {
        out.push(s.slice(i, i + 2));
        i += 2;
      }
    } else if (/\s/.test(ch)) {
      i++;
    } else {
      const cp = s.codePointAt(i)!;
      const glyph = String.fromCodePoint(cp);
      out.push(glyph);
      i += glyph.length;
    }
  }
  return out;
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

function join(tokens: readonly string[]): string {
  let out = "";
  tokens.forEach((t, i) => {
    if (i > 0 && isWord(tokens[i - 1]) && /^[a-zA-Z]/.test(t)) out += " ";
    out += t;
  });
  return out;
}

export function normaliseLatex(latex: string): string {
  return join(dropBraces(dropSpacing(tokenizeLatex(latex))));
}

export function normaliseText(text: string): string {
  return text
    .normalize("NFC")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}
