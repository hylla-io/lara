/**
 * A tolerant JSON extractor for model replies. Open models of about 30 billion parameters often
 * wrap their JSON in prose or a code fence, leave a trailing comma, use single quotes, or get the
 * backslashes of LaTeX wrong inside JSON strings. Each fault here is repaired only by a rule
 * that has one reading; anything else is reported as a fault, never guessed at.
 */
import { LATEX_COMMANDS, letterRun } from "./latex-commands.ts";

export type Extraction =
  | { readonly ok: true; readonly value: unknown; readonly fixes: readonly string[] }
  | { readonly ok: false; readonly fault: string };

/**
 * How a string field is treated: "latex" is LaTeX throughout, "mixed" holds LaTeX only between
 * $ signs, "loose" may be LaTeX without $ (a doubt's reading), "plain" is anything else.
 */
export type FieldMode = "latex" | "mixed" | "loose" | "plain";

const MODES: Readonly<Record<string, FieldMode>> = { latex: "latex", text: "mixed", label: "mixed", read: "loose", alternatives: "loose" };
const modeOf = (key: string | undefined): FieldMode => (key !== undefined ? MODES[key] : undefined) ?? "plain";

/** How many "{" starts are tried before the first fault is reported. */
const MAX_STARTS = 8;

const CONTROL_LETTER: Readonly<Record<string, string>> = { "\b": "b", "\f": "f", "\r": "r", "\t": "t", "\n": "n" };

/** True when a "\n" before a command name may be a lost LaTeX backslash in this place. */
function newlineMayBeLatex(mode: FieldMode, inDollar: boolean): boolean {
  return mode === "latex" || inDollar;
}

interface StringScan {
  readonly json: string;
  readonly content: string;
  readonly end: number;
}

/** Reads one quoted string from s at i (quote " or '), giving it back as valid JSON text. */
function scanString(s: string, i: number, mode: FieldMode, fixes: Set<string>): StringScan | undefined {
  const quote = s[i]!;
  if (quote === "'") fixes.add("single quotes changed to double quotes");
  let out = '"';
  let content = "";
  let inDollar = false;
  let j = i + 1;
  while (j < s.length) {
    const ch = s[j]!;
    if (ch === quote) return { json: out + '"', content, end: j + 1 };
    if (ch === "\\") {
      const nx = s[j + 1];
      if (nx === undefined) return undefined;
      if (nx === "'") {
        if (quote === '"') fixes.add("an escaped single quote (\\') written plainly");
        out += "'";
        content += "'";
        j += 2;
        continue;
      }
      if (nx === "\\" || nx === '"' || nx === "/") {
        out += "\\" + nx;
        content += nx;
        j += 2;
        continue;
      }
      if ("bfnrt".includes(nx)) {
        const word = nx + letterRun(s, j + 2);
        const latex = word.length >= 2 && LATEX_COMMANDS.has(word) && (nx !== "n" || newlineMayBeLatex(mode, inDollar));
        if (latex) {
          fixes.add("a LaTeX backslash written once in JSON (as in \\" + word + ") doubled");
          out += "\\\\";
          content += "\\";
          j += 1;
        } else {
          out += "\\" + nx;
          content += "\\" + nx;
          j += 2;
        }
        continue;
      }
      if (nx === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(j + 2, j + 6))) {
        out += s.slice(j, j + 6);
        content += String.fromCharCode(parseInt(s.slice(j + 2, j + 6), 16));
        j += 6;
        continue;
      }
      // Any other character after a backslash is not a JSON escape: the only reading is a LaTeX backslash.
      fixes.add("a backslash that is not a JSON escape (as in \\" + (letterRun(s, j + 1) || nx) + ") doubled");
      out += "\\\\";
      content += "\\";
      j += 1;
      continue;
    }
    if (ch === "$") inDollar = !inDollar;
    if (ch === '"') out += '\\"';
    else if (ch === "\n") {
      fixes.add("a raw line break inside a string escaped");
      out += "\\n";
    } else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch < " ") out += "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
    else out += ch;
    content += ch;
    j += 1;
  }
  return undefined;
}

/** Rewrites JSON-like text into JSON: quotes, escapes, trailing commas and Python literals. */
function repairText(s: string, fixes: Set<string>): string | { fault: string } {
  let out = "";
  let key: string | undefined;
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '"' || ch === "'") {
      const scan = scanString(s, i, modeOf(key), fixes);
      if (!scan) return { fault: "a string never closes" };
      out += scan.json;
      i = scan.end;
      let k = i;
      while (k < s.length && /\s/.test(s[k]!)) k++;
      if (s[k] === ":") key = scan.content;
      continue;
    }
    if (ch === ",") {
      let k = i + 1;
      while (k < s.length && /\s/.test(s[k]!)) k++;
      if (s[k] === "}" || s[k] === "]") {
        fixes.add("a trailing comma removed");
        i += 1;
        continue;
      }
    }
    if (/[A-Za-z]/.test(ch)) {
      const word = letterRun(s, i);
      const swap: Record<string, string> = { None: "null", True: "true", False: "false" };
      const to = swap[word];
      if (to !== undefined) fixes.add("Python's " + word + " written as " + to);
      out += to ?? word;
      i += word.length;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** The index of the "}" that closes the "{" at start, or -1 when it never closes. */
function closingBrace(s: string, start: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = start; i < s.length; i++) {
    const ch = s[i]!;
    if (quote !== undefined) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return ch === "}" ? i : -1;
    }
  }
  return -1;
}

/** The part of the reply that holds the JSON: the first code fence with a "{", else the whole reply. */
function pickBody(reply: string, fixes: Set<string>): string {
  const fence = /\x60{3}[ \t]*[A-Za-z0-9_-]*[ \t]*\r?\n?([\s\S]*?)(\x60{3}|$)/g;
  for (const m of reply.matchAll(fence)) {
    const inner = m[1] ?? "";
    if (!inner.includes("{")) continue;
    fixes.add(m[2] === "" ? "an unclosed code fence removed" : "a code fence removed");
    const outside = (reply.slice(0, m.index) + reply.slice(m.index + m[0].length)).trim();
    if (outside.length > 0) fixes.add("prose outside the code fence removed");
    return inner;
  }
  return reply;
}

/**
 * The first JSON object in a model's reply, repaired where a rule has one reading: prose and
 * code fences around it, trailing commas, single quotes, Python literals, raw line breaks in
 * strings, and LaTeX backslashes written once (or twice too often) inside strings. Pure.
 */
export function extractJson(reply: string): Extraction {
  const fixes = new Set<string>();
  const body = pickBody(reply, fixes);
  let firstFault: string | undefined;
  let tried = 0;
  for (let start = body.indexOf("{"); start >= 0 && tried < MAX_STARTS; start = body.indexOf("{", start + 1), tried++) {
    const local = new Set(fixes);
    const end = closingBrace(body, start);
    if (end < 0) {
      firstFault ??= "the JSON object never closes: the reply may be cut off";
      continue;
    }
    if (body.slice(0, start).trim().length > 0) local.add("prose before the JSON removed");
    if (body.slice(end + 1).trim().length > 0) local.add("prose after the JSON removed");
    const text = repairText(body.slice(start, end + 1), local);
    if (typeof text !== "string") {
      firstFault ??= text.fault;
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      firstFault ??= "the reply is not valid JSON: " + (e instanceof Error ? e.message : String(e));
      continue;
    }
    const post = repairValue(value);
    return { ok: true, value: post.value, fixes: [...local, ...post.fixes] };
  }
  return { ok: false, fault: firstFault ?? 'the reply holds no JSON object: no "{" was found' };
}

/** Splits s at $ signs not escaped by a backslash; odd parts are inside $...$. */
function dollarParts(s: string): string[] {
  return s.split(/(?<!\\)\$/);
}

function halveRuns(s: string): string {
  return s.replace(/\\+/g, (run) => "\\".repeat(Math.ceil(run.length / 2)));
}

/** Repairs over-escaped backslashes in LaTeX: all doubled, or a doubled one before a command name. */
function fixDoubled(s: string, fixes: Set<string>): string {
  const runs = [...s.matchAll(/\\+/g)];
  if (runs.length === 0) return s;
  const allEven = runs.every((r) => r[0].length % 2 === 0);
  const twoBeforeLetter = runs.some((r) => r[0].length === 2 && /[A-Za-z]/.test(s[r.index + 2] ?? ""));
  if (allEven && twoBeforeLetter) {
    fixes.add("every LaTeX backslash was doubled; halved");
    return halveRuns(s);
  }
  return s.replace(/(?<!\\)\\\\(?=([A-Za-z]+))/g, (whole, _w: string, at: number) => {
    const word = letterRun(s, at + 2);
    if (!LATEX_COMMANDS.has(word)) return whole;
    fixes.add("a doubled backslash before \\" + word + " made single");
    return "\\";
  });
}

/** Turns control characters that stand for a lost LaTeX backslash (form feed + "rac") back into one. */
function fixControls(s: string, mode: FieldMode, fixes: Set<string>): string {
  let out = "";
  let inDollar = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "$" && s[i - 1] !== "\\") inDollar = !inDollar;
    const letter = CONTROL_LETTER[ch];
    if (letter !== undefined) {
      const word = letter + letterRun(s, i + 1);
      if (word.length >= 2 && LATEX_COMMANDS.has(word) && (letter !== "n" || newlineMayBeLatex(mode, inDollar))) {
        fixes.add("a control character standing for \\" + word + " made a LaTeX backslash again");
        out += "\\" + letter;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/** One string field repaired by the rules of its mode. Pure. */
export function repairLatexString(s: string, mode: FieldMode, fixes: Set<string> = new Set()): string {
  const fixed = fixControls(s, mode, fixes);
  if (mode === "plain") return fixed;
  if (mode === "latex" || mode === "loose") return fixDoubled(fixed, fixes);
  return dollarParts(fixed)
    .map((part, i) => (i % 2 === 1 ? fixDoubled(part, fixes) : part))
    .join("$");
}

/**
 * A parsed reply with the LaTeX in its strings repaired by rule. Used on the extractor's result
 * and on a reply the endpoint already parsed (native structured output). Pure.
 */
export function repairValue(value: unknown): { value: unknown; fixes: string[] } {
  const fixes = new Set<string>();
  const walk = (v: unknown, key: string | undefined): unknown => {
    if (typeof v === "string") return repairLatexString(v, modeOf(key), fixes);
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (typeof v === "object" && v !== null) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    return v;
  };
  const out = walk(value, undefined);
  return { value: out, fixes: [...fixes] };
}
