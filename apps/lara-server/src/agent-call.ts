/**
 * The two agent calls of the hand trainer, through the reader's model and limits: tracing
 * photographed or drawn characters into pen paths, and proposing adjustments to a hand from what
 * the person asks. Nothing here is learnt: the model reads, the reply is checked here, and the
 * page decides what to keep. One repair round names the problems of a malformed reply.
 */
import type { Message, Model, ModelReply } from "blicka";

/** A reply that stayed malformed after the repair round; the server answers 502. */
export class AgentReplyError extends Error {
  override name = "AgentReplyError";
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super("the model's reply did not have the asked shape");
    this.problems = problems;
  }
}

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problems: readonly string[] };

const MAX_LISTED_PROBLEMS = 20;

/** Asks once; on problems asks again, naming them; throws AgentReplyError when that fails too. */
export async function askChecked<T>(options: {
  model: Model;
  system: string;
  first: Message;
  schema: object;
  name: string;
  tag: string;
  maxOutputTokens: number;
  check: (reply: unknown) => Checked<T>;
  /** Stops the call, for a caller's time limit. */
  signal?: AbortSignal;
}): Promise<T> {
  const ask = (messages: readonly Message[]): Promise<ModelReply> =>
    options.model.complete({ system: options.system, messages, json: { schema: options.schema, name: options.name }, temperature: 0, maxOutputTokens: options.maxOutputTokens, tag: options.tag, ...(options.signal ? { signal: options.signal } : {}) });
  const read = (reply: ModelReply): Checked<T> => options.check(reply.json !== undefined ? reply.json : parseOrNull(reply.text));
  const reply = await ask([options.first]);
  const first = read(reply);
  if (first.ok) return first.value;
  const again = await ask([
    options.first,
    { role: "assistant", parts: [{ type: "text", text: reply.text || JSON.stringify(reply.json ?? null) }] },
    {
      role: "user",
      parts: [{ type: "text", text: "That reply cannot be used. Fix these problems and send the whole JSON again, in the same schema:\n" + first.problems.slice(0, MAX_LISTED_PROBLEMS).map((p) => "- " + p).join("\n") }],
    },
  ]);
  const second = read(again);
  if (second.ok) return second.value;
  throw new AgentReplyError(second.problems);
}

function parseOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
