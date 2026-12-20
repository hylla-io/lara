/**
 * The model contract. One JSON Schema for a whole turn (structured output), the same as tool
 * definitions (one tool per action), the system prompt, the user message, and the reader of a
 * reply with one round of repair. All of it comes from the vocabulary's tables.
 *
 * Provider-neutral: messages are { role, content } with text and image parts; docs/wiring.md
 * says how the server's tutor harness (Claude Code) and an OpenAI-compatible connection take them.
 */
import { type Digest, digestText } from "./digest.ts";
import { type Problem, toJsonSchema } from "./spec.ts";
import { type Checked, type Context, validateReply } from "./validate.ts";
import { ACTION_NAMES, ACTIONS, LIMITS, REPLY } from "./vocabulary.ts";

/** The name the schema goes by in response_format. */
export const SCHEMA_NAME = "ordna_turn";

/** The JSON Schema of a reply ({ actions: [...] }), strict-mode ready. */
export function replySchema(): Record<string, unknown> {
  return toJsonSchema(REPLY);
}

/** OpenAI-style response_format for structured output. */
export function responseFormat(): { type: "json_schema"; json_schema: { name: string; strict: true; schema: Record<string, unknown> } } {
  return { type: "json_schema", json_schema: { name: SCHEMA_NAME, strict: true, schema: replySchema() } };
}

export interface ToolDefinition {
  readonly type: "function";
  readonly function: { readonly name: string; readonly description: string; readonly strict: true; readonly parameters: Record<string, unknown> };
}

/** One tool per action; a tool's parameters are the action without its "do". */
export function toolDefinitions(): ToolDefinition[] {
  return ACTIONS.map((a) => {
    const { do: _do, ...props } = a.props;
    const parameters = toJsonSchema({ t: "obj", props, optional: (a.optional as readonly string[]).filter((k) => k !== "do") });
    return { type: "function", function: { name: a.props.do.value, description: a.desc, strict: true, parameters } };
  });
}

/** A tool call as a provider gives it: arguments as JSON text or as an object. */
export interface ToolCall {
  readonly name: string;
  readonly arguments: string | Record<string, unknown>;
}

/** Tool calls back into a reply, read as strictly as a structured reply. */
export function fromToolCalls(calls: readonly ToolCall[], context: Context = {}): Checked {
  const problems: Problem[] = [];
  const actions: unknown[] = [];
  calls.forEach((c, i) => {
    if (!(ACTION_NAMES as readonly string[]).includes(c.name)) {
      problems.push({ path: "actions[" + i + "]", reason: "calls " + JSON.stringify(c.name) + ", which is not a tool here; the tools are " + ACTION_NAMES.join(", ") });
      return;
    }
    let args: unknown = c.arguments;
    if (typeof args === "string") {
      try {
        args = JSON.parse(args === "" ? "{}" : args);
      } catch {
        problems.push({ path: "actions[" + i + "]", reason: "its arguments are not JSON" });
        return;
      }
    }
    if (typeof args !== "object" || args === null || Array.isArray(args)) {
      problems.push({ path: "actions[" + i + "]", reason: "its arguments must be an object" });
      return;
    }
    actions.push({ ...(args as Record<string, unknown>), do: c.name });
  });
  if (problems.length > 0) return { ok: false, problems };
  return validateReply({ actions }, context);
}

// ---- prompts -------------------------------------------------------------------------------------

export interface PromptOptions {
  /** Answer in this language (a name, such as "Swedish"); default: the language the person writes in. */
  readonly language?: string;
  /** "schema" when the reply is one JSON object; "tools" when each action is a tool call. */
  readonly form?: "schema" | "tools";
}

/** The system prompt: who the agent is, how it may act, and the vocabulary in words. */
export function systemPrompt(options: PromptOptions = {}): string {
  const form = options.form ?? "schema";
  const lines = [
    "You help a learner with their handwritten notebook page. You can see the page as a description (and sometimes a picture of the part on screen), and you can act on it: move things, tidy drawings, mark and convert sections, edit converted text, add text boxes and portals, make pages and file them.",
    "",
    "How to help:",
    "- Arrange and tidy; do not do the learner's mathematics for them. Do not solve, finish or correct their working unless they ask you to. When they ask, give a hint before an answer.",
    "- Act at once when the request is clear: everything you do in one reply is one step the learner can undo with one tap. Their ink is never deleted: a neat version lies over it and one tap shows the ink again.",
    "- When the request is unclear or a choice is theirs, use ask, and do nothing else that depends on the answer.",
    "- Always end with say: one or two short sentences of what you did, in plain words. Maths in say, labels and text goes as LaTeX between $ signs.",
    "",
    "The page:",
    "- Places are page units: x to the right, y down, the same as the ink. A rect is {x, y, w, h} with x, y its top left.",
    "- Refer to things only by the ref the description gives: section:<id>, group:<id> (loose ink), text:<id> (a text box), portal:<id>, neat:<id>. Ink you cannot see in the description is out of reach; say so.",
    "- tidy draws a neat version of a section or ink group: lines, arrows, polylines, rects, ellipses and arcs, and labels for the words and maths, all where the ink is (inside or right around its rect). Keep what the learner drew; make it straight, round and readable, not different.",
    "- A move moves sections, ink groups, text boxes, neat layers and portals together by dx, dy.",
    "- convert asks for ink to be read as text, latex, lean, graph or image; the app does it and you will not see the result in this turn.",
    "",
    "Limits in one reply: at most " + LIMITS.actions + " actions, " + LIMITS.shapes + " shapes, " + LIMITS.labels + " labels, " + LIMITS.asks + " ask. Places stay on the page (inside bounds, or a little past).",
    "",
    "The actions: " + ACTIONS.map((a) => a.props.do.value + " (" + a.desc + ")").join("; "),
    "",
    form === "schema"
      ? 'Reply with one JSON object and nothing else: {"actions": [...]}, each action an object whose "do" names it, as the schema says. Give every field; a field you leave out is null.'
      : "Reply by calling the tools, one call per action, in order. End with a say call.",
  ];
  if (options.language !== undefined) lines.push("", "Write say, ask, labels and text in " + options.language + ".");
  return lines.join("\n");
}

export type ContentPart = { readonly type: "text"; readonly text: string } | { readonly type: "image"; readonly mediaType: string; readonly data: string };
export interface Message {
  readonly role: "user" | "assistant";
  readonly content: readonly ContentPart[];
}

/** A past turn, as the chat history keeps it. */
export interface HistoryTurn {
  readonly request: string;
  readonly say?: readonly string[];
  readonly ask?: string;
  /** What it did, in a few words, such as "move ×2, tidy". */
  readonly did?: string;
  readonly undone?: boolean;
}

/** The longest history sent, in characters: the newest turns are kept. */
export const HISTORY_CAP = 4000;

/** The user message: the page, the history in brief, then the request. The picture goes as an image part. */
export function userMessage(d: Digest, request: string, history: readonly HistoryTurn[] = []): Message {
  const past: string[] = [];
  let used = 0;
  for (const h of [...history].reverse()) {
    const line =
      "- They asked: " + JSON.stringify(h.request.slice(0, 500)) +
      (h.did !== undefined ? "; you did: " + h.did : "") +
      (h.say !== undefined && h.say.length > 0 ? "; you said: " + JSON.stringify(h.say.join(" ").slice(0, 500)) : "") +
      (h.ask !== undefined ? "; you asked: " + JSON.stringify(h.ask.slice(0, 300)) : "") +
      (h.undone === true ? " (they undid it)" : "");
    if (used + line.length > HISTORY_CAP) break;
    past.unshift(line);
    used += line.length;
  }
  const text = [
    "The page now:",
    digestText(d),
    ...(past.length > 0 ? ["", "Earlier on this page:", ...past] : []),
    "",
    "The learner asks:",
    request,
  ].join("\n");
  return {
    role: "user",
    content: [{ type: "text", text }, ...(d.picture !== undefined ? [{ type: "image" as const, mediaType: d.picture.mediaType, data: d.picture.data }] : [])],
  };
}

// ---- reading a reply -----------------------------------------------------------------------------

/** One round of repair: a reply that does not read is sent back once with its problems; then the turn fails. */
export const MAX_REPAIR_ROUNDS = 1;
/** At most this many problems are sent back. */
export const MAX_PROBLEMS_SENT = 20;

/** The JSON object in a reply: inside a code fence when there is one, else from the first { to its matching }. */
export function extractJson(reply: string): string | null {
  const fence = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/.exec(reply);
  const text = fence !== null ? fence[1]! : reply;
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

export type Parsed = Checked & { readonly repair?: string };

/** Reads a reply as text: tolerant of code fences and words around the JSON, strict about the JSON. */
export function parse(reply: string, context: Context = {}): Parsed {
  const json = extractJson(reply);
  if (json === null) {
    const problems = [{ path: "the reply", reason: "holds no JSON object" }];
    return { ok: false, problems, repair: repairMessage(problems) };
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (e) {
    const problems = [{ path: "the reply", reason: "is not valid JSON (" + (e instanceof Error ? e.message : "it does not parse") + ")" }];
    return { ok: false, problems, repair: repairMessage(problems) };
  }
  const checked = validateReply(value, context);
  return checked.ok ? checked : { ...checked, repair: repairMessage(checked.problems) };
}

/** What to send back after a reply that did not read: the problems, each with its path, and what to do. */
export function repairMessage(problems: readonly Problem[]): string {
  const shown = problems.slice(0, MAX_PROBLEMS_SENT).map((p) => "- " + p.path + ": " + p.reason);
  const more = problems.length > MAX_PROBLEMS_SENT ? ["- and " + (problems.length - MAX_PROBLEMS_SENT) + " more like these"] : [];
  return [
    "Your reply could not be used, so nothing was done:",
    ...shown,
    ...more,
    "",
    'Send the whole reply again, corrected, as one JSON object {"actions": [...]} and nothing else. Keep what was right.',
  ].join("\n");
}

/** What the host does after reading attempt n (0 the first): use the reply, ask once more, or give up. */
export function nextStep(parsed: Parsed, attempt: number): "use" | "repair" | "give-up" {
  if (parsed.ok) return "use";
  return attempt < MAX_REPAIR_ROUNDS ? "repair" : "give-up";
}
