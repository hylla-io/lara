/**
 * The written lines of a piece of LaTeX, in one place for the page's renderer, "check my steps" on
 * the page and the server's checker, so that what is drawn as a line is what is checked as one.
 *
 * A reader gives several written lines in either of two forms: LaTeX line breaks (\\\\ or
 * \\newline), or plain newlines between the lines. Both are read as line breaks, at the top level
 * and inside an aligned, align, gather or similar environment, which is opened. A matrix, cases or
 * array environment, and anything in braces, is one piece of its line: its own rows are never split.
 * A newline that only continues a line (after an operator, or before a brace or a script) joins the
 * two parts. Pure.
 */

/** Environments whose rows are written lines: opened, and their rows split. */
export const ROW_ENVIRONMENTS: ReadonlySet<string> = new Set([
  "aligned", "align", "align*", "gather", "gather*", "gathered", "split", "eqnarray", "eqnarray*",
  "multline", "multline*", "flalign", "flalign*", "alignat", "alignat*", "alignedat", "equation", "equation*",
]);
const WITH_ARGUMENT: ReadonlySet<string> = new Set(["alignat", "alignat*", "alignedat"]);

/** Relation commands: a line is aligned at its first relation sign, and a line that starts with one is a step of the line above. */
const RELATION_COMMANDS = new Set([
  "le", "leq", "ge", "geq", "lt", "gt", "ne", "neq", "approx", "equiv", "sim", "simeq", "cong", "iff", "implies",
  "Rightarrow", "Leftrightarrow", "to", "leqslant", "geqslant", "propto",
]);

/** A line break's optional space after \\\\, as in \\\\[4pt]. */
const BREAK_SPACE = /^\s*\[\s*-?[\d.]+\s*(?:pt|em|ex|mm|cm|in|bp|mu)\s*\]/;
const ENV = /^\\(begin|end)\s*\{([A-Za-z*]+)\}/;
const COMMAND = /^\\(?:[A-Za-z]+|[^A-Za-z])/;
/** A newline after one of these, or before a brace, a script or a closing bracket, continues the line. */
const ENDS_OPEN = /(?:[+\-*/([{,^_=<>&]|\\(?:cdot|times|div|pm|mp|left\S?|frac|sqrt|le|leq|ge|geq|ne|neq|in|to))$/;
const STARTS_CLOSED = /^(?:[{}^_)\]]|\\right\b)/;

interface Piece {
  text: string;
  /** Ended by a plain newline, which a continuing line may join; else by a LaTeX break or the end. */
  soft: boolean;
}

function scan(latex: string, newlines: boolean): string[] {
  const s = latex.replace(/\r\n?/g, "\n");
  const pieces: Piece[] = [];
  let cur = "";
  let depth = 0;
  const kept: string[] = [];
  const end = (soft: boolean): void => {
    pieces.push({ text: cur, soft });
    cur = "";
  };
  const top = (): boolean => depth === 0 && kept.length === 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    const rest = s.slice(i);
    if (c === "%") {
      const nl = s.indexOf("\n", i);
      i = nl < 0 ? s.length : nl;
      continue;
    }
    if (c === "\\") {
      if (s[i + 1] === "\\") {
        if (top()) {
          i += 2;
          const space = BREAK_SPACE.exec(s.slice(i));
          if (space) i += space[0].length;
          end(false);
        } else {
          cur += "\\\\";
          i += 2;
        }
        continue;
      }
      const env = ENV.exec(rest);
      if (env) {
        const [whole, how, name] = env as unknown as [string, string, string];
        i += whole.length;
        if (top() && ROW_ENVIRONMENTS.has(name)) {
          // Opened: only its rows stay. alignat's count of column pairs goes with it.
          if (how === "begin" && WITH_ARGUMENT.has(name)) {
            const arg = /^\s*\{[^{}]*\}/.exec(s.slice(i));
            if (arg) i += arg[0].length;
          }
          cur += " ";
          continue;
        }
        if (how === "begin") kept.push(name);
        else if (kept.at(-1) === name) kept.pop();
        cur += whole;
        continue;
      }
      if (/^\\newline(?![A-Za-z])/.test(rest) && top()) {
        i += "\\newline".length;
        end(false);
        continue;
      }
      const cmd = COMMAND.exec(rest);
      const word = cmd ? cmd[0] : c;
      cur += word;
      i += word.length;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    if (c === "\n") {
      if (newlines && top()) end(true);
      else cur += " ";
      i++;
      continue;
    }
    cur += c;
    i++;
  }
  end(false);
  const out: Piece[] = [];
  for (const p of pieces) {
    const text = p.text.replace(/\s+/g, " ").trim();
    if (text === "") continue;
    const last = out.at(-1);
    if (last && last.soft && (ENDS_OPEN.test(last.text) || STARTS_CLOSED.test(text))) {
      last.text += " " + text;
      last.soft = p.soft;
    } else out.push({ text, soft: p.soft });
  }
  return out.map((p) => p.text);
}

/** The written lines of the LaTeX, each with spaces made single and its & marks kept. */
export function latexRows(latex: string): string[] {
  return scan(latex, true);
}

/**
 * Where a line's first relation sign starts (=, <, >, \\le, \\to and the like), outside braces,
 * \\left…\\right and environments; -1 when it has none.
 */
export function firstRelation(row: string): number {
  let depth = 0;
  let i = 0;
  while (i < row.length) {
    const c = row[i]!;
    const rest = row.slice(i);
    if (c === "\\") {
      const env = ENV.exec(rest);
      if (env) {
        depth += env[1] === "begin" ? 1 : -1;
        i += env[0].length;
        continue;
      }
      const cmd = COMMAND.exec(rest);
      const word = cmd ? cmd[0] : c;
      const name = word.slice(1);
      if (name === "left") depth++;
      else if (name === "right") depth--;
      else if (depth === 0 && RELATION_COMMANDS.has(name)) return i;
      i += word.length;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (depth === 0 && (c === "=" || c === "<" || c === ">")) return i;
    i++;
  }
  return -1;
}

const AMPERSAND = /(^|[^\\])&/;

/** The whole LaTeX is one aligned (or similar) environment that already sets each of its lines. */
function setByItself(latex: string, rows: number): boolean {
  const m = /^\\begin\s*\{([A-Za-z*]+)\}[\s\S]*\\end\s*\{([A-Za-z*]+)\}$/.exec(latex.trim());
  if (!m || m[1] !== m[2] || !ROW_ENVIRONMENTS.has(m[1]!)) return false;
  return scan(latex, false).length === rows;
}

/**
 * The LaTeX as the renderer should draw it: one line as it is; several lines stacked in an aligned
 * block, lined up at the first relation sign when every line has one (or its own & mark), else each
 * line set from the left. An environment that already sets its own lines is left as it is.
 */
export function displayLatex(latex: string): string {
  const rows = latexRows(latex);
  if (rows.length < 2 || setByItself(latex, rows.length)) return latex;
  const at = rows.map((r) => (AMPERSAND.test(r) ? -2 : firstRelation(r)));
  const aligned = at.every((n) => n !== -1);
  const set = rows.map((r, k) => {
    const n = at[k]!;
    if (n === -2) return r;
    if (!aligned || n < 0) return "&" + r;
    return r.slice(0, n) + "&" + r.slice(n);
  });
  return "\\begin{aligned}" + set.join(" \\\\ ") + "\\end{aligned}";
}
