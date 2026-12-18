/** Reading a page: one model call, checked, with one repair round. */
import { addUsage, type Message, type Model, type ModelReply, type Part } from "./model.ts";
import { PROMPTS, REPLY_SCHEMA, REPLY_SCHEMA_NAME } from "./prompts.ts";
import { type Block, READING_VERSION, type Reading } from "./reading.ts";
import { checkReply } from "./reply.ts";
import { type StrokesInput, strokesToSvg } from "./strokes.ts";
import { styleSection, type StyleSheet } from "./style.ts";

export interface ImageInput {
  readonly kind: "image";
  /** For example "image/png" or "image/jpeg". */
  readonly mediaType: string;
  /** Raw bytes, or base64 text. */
  readonly data: Uint8Array | string;
}

export type PageInput = ImageInput | StrokesInput;

/** A picture a model can take, made from an SVG page: PNG or JPEG bytes, or base64 text. */
export type Rasterise = (svg: { svg: string; width: number; height: number }) => Promise<Omit<ImageInput, "kind">>;

export interface ReadOptions {
  readonly model: Model;
  readonly style?: StyleSheet;
  /** Short context lines, for example "a quadratic equations worksheet". */
  readonly hints?: readonly string[];
  /**
   * Turns rendered strokes into a picture the model accepts. Without it, strokes go to the
   * model as an image/svg+xml part, which only a client that rasterises SVG itself can send.
   */
  readonly rasterise?: Rasterise;
  readonly styleChars?: number;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
  readonly tag?: string;
}

export type ReadErrorKind = "malformed" | "empty-page";

/** A reading that could not be made. The message never carries the page or the model's text. */
export class ReadError extends Error {
  readonly kind: ReadErrorKind;
  readonly problems: readonly string[];
  constructor(options: { kind: ReadErrorKind; problems: readonly string[] }) {
    super(`blicka read: ${options.kind}: ${options.problems.slice(0, 3).join("; ")}`);
    this.name = "ReadError";
    this.kind = options.kind;
    this.problems = options.problems;
  }
}

async function picture(input: PageInput, rasterise: Rasterise | undefined): Promise<ImageInput> {
  if (input.kind === "image") return input;
  if (input.strokes.length === 0) throw new ReadError({ kind: "empty-page", problems: ["there are no strokes to read"] });
  const svg = strokesToSvg({ strokes: input.strokes, width: input.width, height: input.height });
  if (!rasterise) return { kind: "image", mediaType: "image/svg+xml", data: svg };
  return { kind: "image", ...(await rasterise({ svg, width: input.width, height: input.height })) };
}

/** The user's first message: the page, then the task, hints and style. */
export function firstMessage(options: { image: ImageInput; style?: StyleSheet; hints?: readonly string[]; styleChars?: number }): Message {
  const lines: string[] = [PROMPTS.task];
  if (options.hints && options.hints.length > 0) lines.push("", PROMPTS.hintsHeading, ...options.hints.map((h) => `- ${h}`));
  if (options.style) {
    const section = styleSection(options.styleChars === undefined ? { style: options.style } : { style: options.style, maxChars: options.styleChars });
    if (section) lines.push("", PROMPTS.styleHeading, section);
  }
  const parts: Part[] = [
    { type: "image", mediaType: options.image.mediaType, data: options.image.data },
    { type: "text", text: lines.join("\n") },
  ];
  return { role: "user", parts };
}

/**
 * Reads a page. Sends the page with the prompts and the reply schema; checks the reply; on a
 * malformed reply asks once more, naming the problems; then throws ReadError "malformed".
 */
export async function read(input: PageInput, options: ReadOptions): Promise<Reading> {
  const image = await picture(input, options.rasterise);
  const first = firstMessage({
    image,
    ...(options.style ? { style: options.style } : {}),
    ...(options.hints ? { hints: options.hints } : {}),
    ...(options.styleChars !== undefined ? { styleChars: options.styleChars } : {}),
  });
  const ask = (messages: readonly Message[]): Promise<ModelReply> =>
    options.model.complete({
      system: PROMPTS.system,
      messages,
      json: { schema: REPLY_SCHEMA, name: REPLY_SCHEMA_NAME },
      temperature: options.temperature ?? 0,
      ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.tag !== undefined ? { tag: options.tag } : {}),
    });
  const done = (blocks: Block[], reply: ModelReply, usage = reply.usage): Reading => ({
    version: READING_VERSION,
    blocks,
    usage,
    model: reply.model,
  });

  const reply = await ask([first]);
  const checked = checkReply(reply);
  if (checked.ok) return done(checked.blocks, reply);

  const again = await ask([
    first,
    { role: "assistant", parts: [{ type: "text", text: reply.text || JSON.stringify(reply.json ?? null) }] },
    { role: "user", parts: [{ type: "text", text: PROMPTS.repair(checked.problems) }] },
  ]);
  const usage = addUsage(reply.usage, again.usage);
  const rechecked = checkReply(again);
  if (rechecked.ok) return done(rechecked.blocks, again, usage);
  throw new ReadError({ kind: "malformed", problems: rechecked.problems });
}
