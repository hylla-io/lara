/** Checks a model's reply against the reply schema by hand and turns it into blocks. */
import type { ModelReply } from "./model.ts";
import { MARK_CLOSE, MARK_OPEN } from "./prompts.ts";
import { MARKED_DOUBT_FLOOR, settleDoubt } from "./doubt.ts";
import { BLOCK_KINDS, type Block, type BlockKind, type Box, clamp01, type DoubtMark } from "./reading.ts";

export type ReplyCheck = { readonly ok: true; readonly blocks: Block[] } | { readonly ok: false; readonly problems: string[] };

export { MARKED_DOUBT_FLOOR };

/** How far outside 0..1 a box number may stray and still be clamped rather than refused. */
const BOX_SLACK = 0.05;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The reply's JSON: the parsed value when the client gave one, else the text, fences stripped. */
export function replyValue(reply: Pick<ModelReply, "text" | "json">): { ok: true; value: unknown } | { ok: false; problem: string } {
  if (reply.json !== undefined) return { ok: true, value: reply.json };
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(reply.text);
  const body = fenced ? fenced[1]! : reply.text.trim();
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch {
    return { ok: false, problem: "the reply is not valid JSON" };
  }
}

interface Span {
  readonly start: number;
  readonly end: number;
}

/** Removes ⟦ ⟧ marks from a field, returning the clean string and the marked spans in it. */
export function stripMarks(raw: string): { clean: string; spans: Span[] } | { problem: string } {
  let clean = "";
  const spans: Span[] = [];
  let open = -1;
  for (const ch of raw) {
    if (ch === MARK_OPEN) {
      if (open >= 0) return { problem: "a mark opens inside another mark" };
      open = clean.length;
    } else if (ch === MARK_CLOSE) {
      if (open < 0) return { problem: "a mark closes that never opened" };
      if (clean.length === open) return { problem: "a mark is empty" };
      spans.push({ start: open, end: clean.length });
      open = -1;
    } else {
      clean += ch;
    }
  }
  if (open >= 0) return { problem: "a mark never closes" };
  return { clean, spans };
}

function optString(block: Obj, key: string, at: string, problems: string[]): string | undefined {
  const v = block[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") {
    problems.push(`${at}.${key} must be a string or null`);
    return undefined;
  }
  return v;
}

function checkBox(v: unknown, at: string, problems: string[]): Box | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) {
    problems.push(`${at}.box must be an object or null`);
    return undefined;
  }
  const n: number[] = [];
  for (const k of ["x", "y", "w", "h"]) {
    const x = v[k];
    if (typeof x !== "number" || !Number.isFinite(x) || x < -BOX_SLACK || x > 1 + BOX_SLACK) {
      problems.push(`${at}.box.${k} must be a fraction of the page, 0 to 1`);
      return undefined;
    }
    n.push(clamp01(x));
  }
  const [x, y, w, h] = n as [number, number, number, number];
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
}

interface RawDoubt {
  read: string;
  alternatives: string[];
  why?: string;
}

function checkDoubts(v: unknown, at: string, problems: string[]): RawDoubt[] {
  if (!Array.isArray(v)) {
    problems.push(`${at}.doubts must be an array`);
    return [];
  }
  const out: RawDoubt[] = [];
  v.forEach((d, i) => {
    const here = `${at}.doubts[${i}]`;
    if (!isObj(d)) return void problems.push(`${here} must be an object`);
    if (typeof d.read !== "string") return void problems.push(`${here}.read must be a string`);
    if (!Array.isArray(d.alternatives) || !d.alternatives.every((a) => typeof a === "string")) {
      return void problems.push(`${here}.alternatives must be an array of strings`);
    }
    const read = d.read;
    const alternatives = [...new Set(d.alternatives as string[])].filter((a) => a !== read);
    if (d.why !== undefined && d.why !== null && typeof d.why !== "string") {
      return void problems.push(`${here}.why must be a string or null`);
    }
    out.push(typeof d.why === "string" && d.why.length > 0 ? { read, alternatives, why: d.why } : { read, alternatives });
  });
  return out;
}

function checkBlock(raw: unknown, at: string, problems: string[]): Block | undefined {
  if (!isObj(raw)) {
    problems.push(`${at} must be an object`);
    return undefined;
  }
  const before = problems.length;
  const kind = raw.kind;
  if (typeof kind !== "string" || !(BLOCK_KINDS as readonly string[]).includes(kind)) {
    problems.push(`${at}.kind must be one of ${BLOCK_KINDS.join(", ")}`);
  }
  const rawText = optString(raw, "text", at, problems);
  const rawLatex = optString(raw, "latex", at, problems);
  const why = optString(raw, "why", at, problems)?.trim();
  const label = optString(raw, "label", at, problems)?.trim();
  if (label !== undefined && (label.includes(MARK_OPEN) || label.includes(MARK_CLOSE))) problems.push(`${at}.label holds no marks`);
  const box = checkBox(raw.box, at, problems);
  const doubt = raw.doubt;
  if (typeof doubt !== "number" || !Number.isFinite(doubt)) problems.push(`${at}.doubt must be a number from 0 to 1`);
  const rawDoubts = checkDoubts(raw.doubts, at, problems);
  if (problems.length > before) return undefined;

  const fields: Array<["text" | "latex", string | undefined]> = [["text", rawText], ["latex", rawLatex]];
  const clean: { text?: string; latex?: string } = {};
  const located: Array<{ in: "text" | "latex"; span: Span; read: string }> = [];
  for (const [name, value] of fields) {
    if (value === undefined) continue;
    const s = stripMarks(value);
    if ("problem" in s) {
      problems.push(`${at}.${name}: ${s.problem}`);
      continue;
    }
    clean[name] = s.clean;
    for (const span of s.spans) located.push({ in: name, span, read: s.clean.slice(span.start, span.end) });
  }
  if (problems.length > before) return undefined;
  if (located.length !== rawDoubts.length) {
    problems.push(`${at} has ${located.length} marked spans but ${rawDoubts.length} doubts; give one doubt per span`);
    return undefined;
  }
  const doubts: DoubtMark[] = [];
  located.forEach((loc, i) => {
    const d = rawDoubts[i]!;
    if (d.read !== loc.read) {
      problems.push(`${at}.doubts[${i}].read is ${JSON.stringify(d.read)} but the span marked in ${loc.in} holds ${JSON.stringify(loc.read)}`);
      return;
    }
    const mark: DoubtMark = { in: loc.in, at: [loc.span.start, loc.span.end], read: loc.read, alternatives: d.alternatives };
    doubts.push(d.why === undefined ? mark : { ...mark, why: d.why });
  });
  const k = kind as BlockKind;
  if (k === "math" && clean.latex === undefined) problems.push(`${at} is math but has no latex`);
  if ((k === "text" || k === "figure") && clean.text === undefined) problems.push(`${at} is ${k} but has no text`);
  if (problems.length > before) return undefined;
  return settleDoubt({
    kind: k,
    ...clean,
    ...(label ? { label } : {}),
    ...(box ? { box } : {}),
    doubt: clamp01(doubt as number),
    doubts,
    ...(why ? { why } : {}),
  });
}

/** Validates a reply; on success the blocks carry clean fields and located doubt marks. */
export function checkReply(reply: Pick<ModelReply, "text" | "json">): ReplyCheck {
  const v = replyValue(reply);
  if (!v.ok) return { ok: false, problems: [v.problem] };
  if (!isObj(v.value) || !Array.isArray(v.value.blocks)) return { ok: false, problems: ["the reply must be an object with a blocks array"] };
  const problems: string[] = [];
  const blocks: Block[] = [];
  v.value.blocks.forEach((raw, i) => {
    const b = checkBlock(raw, `blocks[${i}]`, problems);
    if (b) blocks.push(b);
  });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, blocks };
}
