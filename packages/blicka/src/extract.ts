/**
 * A tolerant JSON extractor for model replies. Open models of about 30 billion parameters often
 * wrap their JSON in prose or a code fence, leave a trailing comma, use single quotes, or get the
 * backslashes of LaTeX wrong inside JSON strings. Each fault here is repaired only by a rule
 * that has one reading; anything else is reported as a fault, never guessed at.
 */
import { parse } from "kvot";
import { LATEX_COMMANDS, letterRun } from "./latex-commands.ts";

/**
 * A place where a repair could have changed what was read but the rule could not tell: the text is
 * kept as given and the other reading is offered as the alternative.
 */
export interface ExtractDoubt {
  readonly text: string;
  readonly alternatives: readonly string[];
}

export type Extraction =
  | { readonly ok: true; readonly value: unknown; readonly fixes: readonly string[]; readonly doubts: readonly ExtractDoubt[] }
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
const CONTROL_OF: Readonly<Record<string, string>> = { b: "\b", f: "\f", r: "\r", t: "\t", n: "\n" };
const NAME_OF: Readonly<Record<string, string>> = { "\b": "a backspace", "\f": "a form feed", "\r": "a carriage return", "\t": "a tab", "\n": "a line break" };

interface StringScan {
  readonly json: string;
  readonly content: string;
  readonly end: number;
  /** True when a lost LaTeX backslash was restored while reading the string. */
  readonly restored: boolean;
}

/** Reads one quoted string from s at i (quote " or '), giving it back as valid JSON text. */
function scanString(s: string, i: number, fixes: Set<string>): StringScan | undefined {
  const quote = s[i]!;
  if (quote === "'") fixes.add("single quotes changed to double quotes");
  let out = '"';
  let content = "";
  let restored = false;
  let j = i + 1;
  while (j < s.length) {
    const ch = s[j]!;
    if (ch === quote) return { json: out + '"', content, end: j + 1, restored };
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
        // A real JSON escape. Whether a control character before a command name was meant as a
        // LaTeX backslash is decided after parsing, by kvot, and only in LaTeX places.
        out += "\\" + nx;
        content += CONTROL_OF[nx]!;
        j += 2;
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
      restored = true;
      j += 1;
      continue;
    }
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
      const scan = scanString(s, i, fixes);
      if (!scan) return { fault: "a string never closes" };
      if (scan.restored) fixes.add(changeLine(key ?? "a string", s.slice(i, scan.end), scan.content));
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

/** The part of the reply that holds the JSON: the first code fence with a "{", else the whole reply; and the rest. */
function pickBody(reply: string, fixes: Set<string>): { body: string; outside: string } {
  const fence = /\x60{3}[ \t]*[A-Za-z0-9_-]*[ \t]*\r?\n?([\s\S]*?)(\x60{3}|$)/g;
  for (const m of reply.matchAll(fence)) {
    const inner = m[1] ?? "";
    if (!inner.includes("{")) continue;
    fixes.add(m[2] === "" ? "an unclosed code fence removed" : "a code fence removed");
    const outside = (reply.slice(0, m.index) + "\n" + reply.slice(m.index + m[0].length)).trim();
    if (outside.length > 0) fixes.add("prose outside the code fence removed");
    return { body: inner, outside: outside.replace(/\x60{3}[ \t]*[A-Za-z0-9_-]*/g, " ") };
  }
  return { body: reply, outside: "" };
}

type Found = { ok: true; value: unknown; start: number; end: number; fixes: Set<string> } | { ok: false; fault: string | undefined };

/** The first "{" start in body, among the first MAX_STARTS, that reads as a JSON object. */
function firstObject(body: string, base: ReadonlySet<string>): Found {
  let firstFault: string | undefined;
  let tried = 0;
  for (let start = body.indexOf("{"); start >= 0 && tried < MAX_STARTS; start = body.indexOf("{", start + 1), tried++) {
    const local = new Set(base);
    const end = closingBrace(body, start);
    if (end < 0) {
      firstFault ??= "the JSON object never closes: the reply may be cut off";
      continue;
    }
    const text = repairText(body.slice(start, end + 1), local);
    if (typeof text !== "string") {
      firstFault ??= text.fault;
      continue;
    }
    try {
      return { ok: true, value: JSON.parse(text), start, end, fixes: local };
    } catch (e) {
      firstFault ??= "the reply is not valid JSON: " + (e instanceof Error ? e.message : String(e));
    }
  }
  return { ok: false, fault: firstFault };
}

/**
 * The one JSON object in a model's reply, repaired where a rule has one reading: prose and code
 * fences around it, trailing commas, single quotes, Python literals, raw line breaks in strings,
 * and LaTeX backslashes JSON cannot hold. A second object anywhere in the reply (it may be the
 * model's own correction) is a fault, "two answers", never a silent choice. A control character
 * or a doubled backslash in LaTeX is changed only when kvot shows the text as given cannot be
 * read and the repaired text can; otherwise it is kept and a doubt names the place. Pure.
 */
export function extractJson(reply: string): Extraction {
  const fixes = new Set<string>();
  const { body, outside } = pickBody(reply, fixes);
  const found = firstObject(body, fixes);
  if (!found.ok) return { ok: false, fault: found.fault ?? 'the reply holds no JSON object: no "{" was found' };
  const second = [body.slice(found.end + 1), outside].some((rest) => firstObject(rest, new Set()).ok);
  if (second) return { ok: false, fault: "two answers: the reply holds more than one JSON object; give exactly one" };
  const local = found.fixes;
  if (body.slice(0, found.start).trim().length > 0) local.add("prose before the JSON removed");
  if (body.slice(found.end + 1).trim().length > 0) local.add("prose after the JSON removed");
  const post = repairValue(found.value);
  return { ok: true, value: post.value, fixes: [...local, ...post.fixes], doubts: post.doubts };
}

/** Splits s at $ signs not escaped by a backslash; odd parts are inside $...$. */
function dollarParts(s: string): string[] {
  return s.split(/(?<!\\)\$/);
}

const cutShow = (s: string) => JSON.stringify(s.length <= 300 ? s : s.slice(0, 299) + "…");

/** The fix line for a repair that changed a reading's text: the field, and the text before and after. */
function changeLine(place: string, before: string, after: string): string {
  return place + " changed by a repair: before " + cutShow(before) + ", after " + cutShow(after);
}

/** s with each control character that stands before a LaTeX command name made a backslash again. */
function controlsAsCommands(s: string): { text: string; what: string[] } {
  let text = "";
  const what: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    const letter = CONTROL_LETTER[ch];
    if (letter !== undefined) {
      const word = letter + letterRun(s, i + 1);
      if (word.length >= 2 && LATEX_COMMANDS.has(word)) {
        what.push(NAME_OF[ch] + " before " + JSON.stringify(word.slice(1)) + " (\\" + word + ")");
        text += "\\" + letter;
        continue;
      }
    }
    text += ch;
  }
  return { text, what };
}

/**
 * s with each doubled backslash before a known command name halved. A "\\" before anything else
 * (whitespace, "&", a digit, "[", the end, an unknown name) is a row break and never touched, and
 * a longer run of backslashes is left alone.
 */
function halvedBeforeCommands(s: string): { text: string; what: string[] } {
  const what: string[] = [];
  const text = s.replace(/(?<!\\)\\\\(?!\\)(?=[A-Za-z])/g, (whole, at: number) => {
    const word = letterRun(s, at + 2);
    if (!LATEX_COMMANDS.has(word)) return whole;
    what.push("a doubled backslash before \\" + word);
    return "\\";
  });
  return { text, what };
}

const parses = (latex: string): boolean => parse(latex).ok;

/**
 * One piece of LaTeX, repaired only when kvot proves it: the text as given must fail to parse and
 * exactly one repaired reading must parse. When the given text parses and a repaired one does too,
 * or none parses, the text is kept as given and a doubt names the place and the other reading.
 */
function repairLatexPiece(s: string, place: string, fixes: Set<string>, doubts: ExtractDoubt[]): string {
  const ctl = controlsAsCommands(s);
  const half = halvedBeforeCommands(s);
  const both = halvedBeforeCommands(ctl.text);
  const seen = new Set<string>([s]);
  const candidates: { text: string; what: string[] }[] = [];
  for (const c of [ctl, half, { text: both.text, what: [...ctl.what, ...both.what] }]) {
    if (seen.has(c.text)) continue;
    seen.add(c.text);
    candidates.push(c);
  }
  if (candidates.length === 0) return s;
  const given = parses(s);
  const good = candidates.filter((c) => parses(c.text));
  if (!given && good.length === 1) {
    const pick = good[0]!;
    for (const w of pick.what) fixes.add(w + " made a LaTeX backslash again: the text as given does not parse");
    return pick.text;
  }
  if (given && good.length === 0) return s;
  const alts = (good.length > 0 ? good : candidates).map((c) => c.text);
  const what = [...new Set(candidates.flatMap((c) => c.what))].join(", ");
  const why = given ? "both readings parse" : good.length === 0 ? "neither reading parses" : "more than one repaired reading parses";
  doubts.push({ text: place + ": " + what + " may be a lost LaTeX backslash; " + why + ", so the text is kept as given", alternatives: alts });
  return s;
}

/** One string field repaired by the rules of its mode; plain fields are never changed. Pure. */
export function repairLatexString(s: string, mode: FieldMode, fixes: Set<string> = new Set(), doubts: ExtractDoubt[] = [], place = "a " + mode + " field"): string {
  if (mode === "plain") return s;
  if (mode === "latex" || mode === "loose") return repairLatexPiece(s, place, fixes, doubts);
  return dollarParts(s)
    .map((part, i) => (i % 2 === 1 ? repairLatexPiece(part, place + ", math piece " + (i + 1) / 2, fixes, doubts) : part))
    .join("$");
}

/**
 * A parsed reply with the LaTeX in its strings repaired by rule. Used on the extractor's result
 * and on a reply the endpoint already parsed (native structured output). Every change to a
 * string is recorded in fixes with the field and the text before and after. Pure.
 */
export function repairValue(value: unknown): { value: unknown; fixes: string[]; doubts: ExtractDoubt[] } {
  const fixes = new Set<string>();
  const doubts: ExtractDoubt[] = [];
  const walk = (v: unknown, key: string | undefined, path: string): unknown => {
    if (typeof v === "string") {
      const out = repairLatexString(v, modeOf(key), fixes, doubts, path);
      if (out !== v) fixes.add(changeLine(path, v, out));
      return out;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, key, path + "[" + i + "]"));
    if (typeof v === "object" && v !== null) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, path === "" ? k : path + "." + k)]));
    }
    return v;
  };
  const out = walk(value, undefined, "");
  return { value: out, fixes: [...fixes], doubts };
}
