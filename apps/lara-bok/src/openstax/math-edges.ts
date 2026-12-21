/**
 * Formulas the book's source cuts in the wrong place, mended where the cut is plain: a bracket the
 * formula closes (or opens) at its edge with its partner in the words beside it ("at ($t=-2)$")
 * goes out to those words ("at ($t=-2$)"), and a bracket set bold or as text ("\mathbf{(}",
 * "\text{ln(}") is a plain bracket. Used by the converter (cnxml.ts) on every formula, and by the
 * problem pass (book-problems.ts) on text converted before. What still does not read is counted
 * by mathFaults with kvot, the parser every page draws with.
 */
import { parseTolerant, splitInlineMath } from "kvot";

const OPENS = "([";
const CLOSES = ")]";
/** Function names a "\text{ln(}" may hold; they become the operator. */
const FUNCTIONS = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "ln", "log", "exp", "lim", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh"]);

/**
 * Text inside a \\text{} with its brackets that pair nowhere in it set as plain brackets between
 * text pieces ("\\text{(after}" is "(\\text{after}"), so they pair with the formula's own; a
 * function's name before its bracket made the operator ("\\text{ln(}" is "\\ln(").
 */
function textBrackets(content: string): string {
  const { opens, closes } = unpaired(content);
  const cuts = [...opens, ...closes].sort((a, b) => a - b);
  if (cuts.length === 0) return "\\text{" + content + "}";
  let out = "";
  let at = 0;
  const piece = (s: string, beforeBracket: boolean): string => {
    if (s.trim() === "") return s === "" ? "" : "\\ ";
    if (beforeBracket && FUNCTIONS.has(s.trim())) return (/^\s/u.test(s) ? "\\ " : "") + "\\" + s.trim();
    return "\\text{" + s + "}";
  };
  for (const c of cuts) {
    out += piece(content.slice(at, c), OPENS.includes(content[c]!)) + content[c];
    at = c + 1;
  }
  return out + piece(content.slice(at), false);
}

/**
 * A bracket set bold or as text made a plain bracket; a function's name with its bracket in text
 * made the operator; a lone backslash before \\end (a control space cut in half) dropped; quotation
 * marks set as LaTeX's backticks made text.
 */
export function tidyLatex(latex: string): string {
  return latex
    .replace(/\\math(?:bf|rm|it)\{\s*([()[\]])\s*\}/gu, "$1")
    .replace(/\\text\{([^{}]*)\}/gu, (_m, content: string) => textBrackets(content))
    .replace(/(?<!\\)\\\\(?=(?:end|begin)\{)/gu, "\\")
    .replace(/``/gu, "\\text{\u201c}")
    .replace(/`/gu, "\\text{\u2018}");
}

/** Where a formula's brackets do not pair: the openers left open and the closers with no opener, by position. */
function unpaired(latex: string): { opens: number[]; closes: number[] } {
  const stack: { ch: string; at: number }[] = [];
  const closes: number[] = [];
  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i]!;
    if (ch === "\\") {
      // An escaped character is the formula's own (\\{, \\|); a command's name is letters, skipped with it.
      i++;
      continue;
    }
    // Any opener pairs with any closer: an interval is written [0,1) as often as (0,1).
    if (OPENS.includes(ch)) stack.push({ ch, at: i });
    else if (CLOSES.includes(ch)) {
      if (stack.length > 0) stack.pop();
      else closes.push(i);
    }
  }
  return { opens: stack.map((s) => s.at), closes };
}

/** A formula with the unpaired brackets at its edges taken out: those before it, the formula, those after it. */
export function edgeBrackets(latex: string): { before: string; latex: string; after: string } {
  const { opens, closes } = unpaired(latex);
  const lone = new Set([...opens, ...closes]);
  let start = 0;
  while (start < latex.length && (lone.has(start) || (start > 0 && /\s/u.test(latex[start]!) && lone.has(start - 1)))) start++;
  // From the end: brackets with no partner, and the punctuation after them, go out together.
  let cut = latex.length;
  for (let i = latex.length - 1; i >= start; i--) {
    if (lone.has(i)) {
      cut = i;
      continue;
    }
    if (/[.,;:\s]/u.test(latex[i]!) && latex[i - 1] !== "\\") continue;
    break;
  }
  const inner = latex.slice(start, cut).trim();
  if (inner === "" || (start === 0 && cut === latex.length)) return { before: "", latex, after: "" };
  return { before: latex.slice(0, start).trim(), latex: inner, after: latex.slice(cut) };
}

/**
 * Each inline formula ($…$) of a text tidied, and its brackets with no partner mended: a partner
 * right beside it in the words ("($t=-2)$", "$[0,2\\pi$)") comes into the formula; one further off
 * stays in the words and the formula's lone bracket goes out to them. A display formula ($$…$$) is
 * tidied only. Mending a mended text changes nothing.
 */
export function mendMathEdges(text: string): string {
  const re = /\$\$([^$]+)\$\$|(?<!\\)\$((?:\\.|[^$\\])+)\$/gu;
  let out = "";
  let at = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    out += text.slice(at, m.index);
    at = m.index + m[0].length;
    if (m[1] !== undefined) {
      out += "$$" + tidyLatex(m[1]) + "$$";
      continue;
    }
    let latex = tidyLatex(m[2]!);
    const { opens, closes } = unpaired(latex);
    // Closers with no opener: the openers that end the words before, taken in.
    if (closes.length > 0 && opens.length === 0) {
      const lead = new RegExp("[" + OPENS.replace(/[[\]]/gu, "\\$&") + "]{" + closes.length + "}$", "u").exec(out);
      if (lead !== null) {
        out = out.slice(0, lead.index);
        latex = lead[0] + latex;
      }
    }
    // Openers with no closer: the closers that start the words after, taken in.
    const now = unpaired(latex);
    if (now.opens.length > 0 && now.closes.length === 0) {
      const tail = new RegExp("^[" + CLOSES.replace(/[[\]]/gu, "\\$&") + "]{" + now.opens.length + "}", "u").exec(text.slice(at));
      if (tail !== null) {
        latex += tail[0];
        at += tail[0].length;
        re.lastIndex = at;
      }
    }
    const e = edgeBrackets(latex);
    out += e.before + "$" + e.latex + "$" + e.after;
  }
  return out + text.slice(at);
}

/** The formulas of a text that kvot cannot read, each with its first fault. */
export function mathFaults(text: string): { latex: string; fault: string }[] {
  const out: { latex: string; fault: string }[] = [];
  for (const p of splitInlineMath(text)) {
    if (!p.math) continue;
    const errors = parseTolerant(p.text).errors;
    if (errors.length > 0) out.push({ latex: p.text, fault: String((errors[0] as { message?: unknown }).message ?? "does not read") });
  }
  return out;
}
