/**
 * The model shape blicka needs, declared here so that any client with this structure fits,
 * the package "uttag" among them. blicka never reaches a model on its own.
 */

export interface TextPart {
  readonly type: "text";
  readonly text: string;
}

export interface ImagePart {
  readonly type: "image";
  readonly mediaType: string;
  /** Raw bytes, or base64 text. */
  readonly data: Uint8Array | string;
}

export type Part = TextPart | ImagePart;

export interface Message {
  readonly role: "user" | "assistant";
  readonly parts: readonly Part[];
}

export interface ModelRequest {
  readonly system?: string;
  readonly messages: readonly Message[];
  readonly json?: { readonly schema: object; readonly name?: string };
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
  readonly tag?: string;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd?: number;
}

export interface ModelReply {
  readonly text: string;
  readonly json?: unknown;
  readonly usage: Usage;
  readonly model: string;
}

export interface Model {
  complete(request: ModelRequest): Promise<ModelReply>;
}

/** The sum of two usages; cost stays only when both sides know it. */
export function addUsage(a: Usage, b: Usage): Usage {
  const sum = { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens };
  return a.costUsd !== undefined && b.costUsd !== undefined ? { ...sum, costUsd: a.costUsd + b.costUsd } : sum;
}

export const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
