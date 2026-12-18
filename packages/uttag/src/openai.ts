import { toBase64 } from "./base64.ts";
import { abortedError, causeText, isModelError, ModelError, withRequests } from "./errors.ts";
import { jsonInstruction, parseAndCheck } from "./json.ts";
import { asRecord, numberOr } from "./record.ts";
import type { Message, Model, Request, Response } from "./types.ts";

export interface OpenAiCompatibleOptions {
  /** For example "https://openrouter.ai/api/v1"; "/chat/completions" is added. */
  readonly baseUrl: string;
  readonly model: string;
  /** Read at each call, so the key is never stored here. */
  readonly apiKey: () => string | Promise<string>;
  /**
   * OpenRouter only: restricts routing to exactly these provider slugs.
   * Sent as provider: { only, allow_fallbacks: false }.
   */
  readonly allowedProviders?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetch?: typeof fetch;
  /**
   * How to ask for structured output. "auto" (the default) sends response_format
   * and falls back to a prompt instruction when the endpoint refuses it.
   */
  readonly structuredOutput?: "auto" | "native" | "prompt";
  /**
   * Whether the endpoint takes a temperature; true when absent. false leaves the request's
   * temperature out, for an endpoint that refuses any but its own (SubQ Savant answers 400
   * "Unsupported value: 'temperature' must be 1." to temperature 0).
   */
  readonly sendTemperature?: boolean;
}

/** A Model over any OpenAI-compatible Chat Completions endpoint. */
export function openAiCompatible(options: OpenAiCompatibleOptions): Model {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const mode = options.structuredOutput ?? "auto";

  async function send(request: Request, native: boolean): Promise<{ status: number; body: string }> {
    if (request.signal?.aborted) throw abortedError();
    const key = await options.apiKey();
    const init: RequestInit = {
      method: "POST",
      headers: { ...options.headers, "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(buildBody(options, request, native)),
    };
    if (request.signal !== undefined) init.signal = request.signal;
    try {
      const res = await doFetch(url, init);
      return { status: res.status, body: await res.text() };
    } catch (cause) {
      if (request.signal?.aborted) throw abortedError();
      throw new ModelError({ kind: "unreachable", message: `could not reach ${url}`, detail: causeText(cause) });
    }
  }

  return {
    id: options.model,
    maxRequests(request) {
      return request.json !== undefined && mode === "auto" ? 2 : 1;
    },
    async complete(request) {
      const native = request.json !== undefined && mode !== "prompt";
      let sent = 0;
      try {
        sent += 1;
        let reply = await send(request, native);
        if (native && mode === "auto" && refusedStructuredOutput(reply)) {
          sent += 1;
          reply = await send(request, false);
        }
        if (reply.status < 200 || reply.status > 299) {
          throw new ModelError({
            kind: "provider-error",
            status: reply.status,
            message: `the endpoint answered ${reply.status}`,
            detail: reply.body,
          });
        }
        const response = readReply(reply.body, request, options.model);
        return sent === 1 ? response : { ...response, usage: { ...response.usage, requests: sent } };
      } catch (error) {
        throw isModelError(error) ? withRequests(error, sent) : error;
      }
    },
  };
}

export function buildBody(
  options: Pick<OpenAiCompatibleOptions, "model" | "allowedProviders" | "sendTemperature">,
  request: Request,
  native: boolean,
): Record<string, unknown> {
  const system = [request.system, request.json !== undefined && !native ? jsonInstruction(request.json.schema) : undefined]
    .filter((s): s is string => s !== undefined && s !== "")
    .join("\n\n");
  const messages: unknown[] = system === "" ? [] : [{ role: "system", content: system }];
  messages.push(...request.messages.map(toWire));
  const body: Record<string, unknown> = { model: options.model, messages };
  if (request.maxOutputTokens !== undefined) body.max_tokens = request.maxOutputTokens;
  if (request.temperature !== undefined && options.sendTemperature !== false) body.temperature = request.temperature;
  if (native && request.json !== undefined) {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: request.json.name ?? "response", strict: true, schema: request.json.schema },
    };
  }
  if (options.allowedProviders !== undefined) {
    body.provider = { only: [...options.allowedProviders], allow_fallbacks: false };
  }
  return body;
}

function toWire(message: Message): unknown {
  return {
    role: message.role,
    content: message.parts.map((part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image_url", image_url: { url: `data:${part.mediaType};base64,${toBase64(part.data)}` } },
    ),
  };
}

function refusedStructuredOutput(reply: { status: number; body: string }): boolean {
  return (reply.status === 400 || reply.status === 422) && /response_format|json_schema|structured/i.test(reply.body);
}

function readReply(body: string, request: Request, configuredModel: string): Response {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    // The parser's message can quote the body, so it is kept only as detail.
    throw new ModelError({ kind: "bad-response", message: "the endpoint's reply is not JSON", detail: body });
  }
  const root = asRecord(data);
  const choice = asRecord(Array.isArray(root?.choices) ? root.choices[0] : undefined);
  const message = asRecord(choice?.message);
  if (message === undefined) {
    throw new ModelError({ kind: "bad-response", message: "the reply has no choices[0].message", detail: body });
  }
  if (typeof message.refusal === "string" && message.refusal !== "") {
    throw new ModelError({ kind: "bad-response", message: "the model refused", detail: message.refusal });
  }
  const text = contentText(message.content);
  const usage = asRecord(root?.usage);
  const cost = usage?.cost;
  const response: Response = {
    text,
    usage: {
      inputTokens: numberOr(usage?.prompt_tokens, 0),
      outputTokens: numberOr(usage?.completion_tokens, 0),
      ...(typeof cost === "number" ? { costUsd: cost } : {}),
    },
    model: typeof root?.model === "string" ? root.model : configuredModel,
    ...(typeof root?.provider === "string" ? { provider: root.provider } : {}),
    raw: data,
  };
  if (request.json === undefined) return response;
  return { ...response, json: parseAndCheck(text, request.json.schema) };
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => asRecord(p))
      .map((p) => (p?.type === "text" && typeof p.text === "string" ? p.text : ""))
      .join("");
  }
  if (content === null || content === undefined) return "";
  throw new ModelError({ kind: "bad-response", message: "the reply's content is neither text nor parts" });
}

