# uttag

The model connection: the one place that talks to a language model. Everything above it
depends only on the `Model` interface, so any engine can stand behind it.

## The interface

```ts
interface Model {
  readonly id?: string;
  complete(request: Request): Promise<Response>;
}
```

- `Request`: `system?`, `messages` (`user` or `assistant`, each with text and image parts),
  `json?: { schema, name? }` for structured output, `maxOutputTokens?`, `temperature?`,
  `signal?`, `tag?` (what the call is for, for the ledger).
- `Response`: `text`, `json?` (parsed and checked against the schema), `usage`
  (`inputTokens`, `outputTokens`, `costUsd?`), `model` (the one that wrote the final answer),
  `models?` (every model that took part, when the adapter can tell), `provider?`, `providers?`, `raw?`.
- Every failure is a `ModelError` with a `kind`: `refused-by-limits`, `provider-not-allowed`,
  `unreachable`, `bad-response`, `aborted`, `provider-error` (with `status` for HTTP),
  `out-of-room` (the model spent its whole allowance, often thinking, and wrote nothing), `cut-short` (its answer
  was cut at the allowance), or `unsupported`. A failure the provider billed carries `usage` (tokens, thinking
  tokens, the reported cost) and `finish`; `withLimits` books it at that cost with a `why`, never at the estimate.
  `withRoom` asks again after `out-of-room` or `cut-short`: thinking off, then twice the allowance. Its message is short and fixed: it never carries prompt text, model output, a
  reply body or stderr. That raw text, when there is any, is on `error.detail`, which is not
  enumerable, so `String(error)`, `JSON.stringify(error)` and `Bun.inspect(error)` never show it.
  Read it only on purpose. No `ModelError` has a `cause`: a caught error (from `fetch` or a
  spawn) can quote prompt text, so its name and message go on `detail` instead. `error.requests` says how many requests reached the provider, when more
  than one did.

## Your own model in ten lines

```ts
import { type Model, ModelError } from "uttag";

export const echo: Model = {
  id: "echo",
  async complete(request) {
    if (request.signal?.aborted) throw new ModelError({ kind: "aborted", message: "aborted" });
    const last = request.messages.at(-1)?.parts.find((p) => p.type === "text");
    const text = last?.type === "text" ? last.text : "";
    return { text, usage: { inputTokens: 0, outputTokens: 0 }, model: "echo" };
  },
};
```

## What is included

- `openAiCompatible({ baseUrl, model, apiKey, allowedProviders?, headers?, fetch?, structuredOutput? })`:
  Chat Completions with text and image parts. The key is a function, read at each call.
  Structured output uses `response_format` `json_schema`; when the endpoint refuses it, the
  call is sent again with the schema in the system prompt, and the answer is checked.
  `allowedProviders` and `providerOrder` (OpenRouter) are sent as `provider: { order, only, allow_fallbacks: false }`,
  one list standing for both when only one is given, so OpenRouter tries them in order and never leaves the list.
  `Request.reasoning` (`"off"` / `"on"`) is sent to OpenRouter as `reasoning: { enabled }`, to no other endpoint
  unless `reasoningControl: "openrouter"`; an endpoint that refuses it is asked again without it, once, and never sent
  it again. `Response.finishReason` and `Response.reasoningTokens` say why the model stopped and how much it thought.
- `claudeCode({ model, systemPrompt, isolation, bin?, spawn?, files? })`: the Claude Code CLI,
  headless: no tools (`--tools ""`), no MCP servers (`--strict-mcp-config`), no skills or slash
  commands, no saved session. The conversation goes on stdin. The system prompt goes in a file
  with mode 0600 in a fresh private temporary directory (`--system-prompt-file`), removed after the
  call; no prompt text is ever on the command line. Images: JPEG, PNG, GIF and WebP in user turns.
  An earlier conversation is sent as labelled text in one user message.
  `response.model` is the model on the last assistant line of the stream; `response.models` adds
  every model in the result's `modelUsage`; `response.provider` is that model's `modelUsage`
  provider (`firstParty` for a direct login).
  Both modes also pass `--no-session-persistence` ("Don't save sessions to disk") and
  `--system-prompt-snapshot off` ("off: never record"; the help says it is on by default except
  under `--bare`).
  `isolation` is required, because the two modes need different logins (from `claude --help` 2.1.352):
  - `"bare"` (`--bare`): skips hooks from settings and installed plugins, LSP, plugin sync,
    auto-memory and CLAUDE.md discovery. The hooks of an organization's managed plugins still run.
    It reads only `ANTHROPIC_API_KEY` or an `apiKeyHelper` given by `--settings`, never a
    subscription login. The purest mode, but it needs an API key.
  - `"safe-mode"` (`--safe-mode`): turns off CLAUDE.md, skills, installed plugins, hooks, MCP
    servers, custom commands and agents, output styles and workflows. Managed policy settings and
    managed plugins' hooks still apply. A subscription login works. The help names no switch for
    auto-memory, so it is not known to be off in this mode. Seen in a real run (2.1.352): the
    stream's init line lists no tools, MCP servers, skills or slash commands, but it still names
    the installed plugins, so whether safe mode leaves them out entirely is not shown.
- `claudeCodeStripped({ model: "sonnet" | "opus" | "haiku", systemPrompt, bin?, spawn?, files? })`: the
  stripped-down harness over `claudeCode`'s safe mode. The caller's system prompt is the whole system
  prompt (it replaces Claude Code's own; keep it to about ten lines), in a 0600 file; the prompt is on
  stdin. No tools but the structured reply (`--json-schema`, when the request asks for JSON). It adds
  `--permission-prompts none` (from `claude --help` 2.1.352: anything that would prompt is denied).
  `strippedArgFaults(args)` says why an argument list is not stripped: print mode with stream-json, the
  prompt only as a file, `--tools ""`, `--strict-mcp-config` and no `--mcp-config`,
  `--disable-slash-commands`, `--safe-mode`, no saved session or prompt snapshot, prompts denied, and
  none of `LOADING_FLAGS` (settings, plugins, agents, added directories, appended prompts, resumes and
  the like). The tests check every list the preset sends against it.
  `--system-prompt-file` is not listed in the 2.1.352 help on its own; the help names it only as
  `--system-prompt[-file]` under `--bare`.
- `withLimits(model, { ledger, now, maxCostUsd?, maxCalls?, allowedModels?, allowedResponseModels?,
  allowedProviders?, estimateCostUsd?, onLedgerError?, recordContent? })`: refuses a call that would
  pass a cap before it is sent, and records every call once.
  - `maxCalls` counts requests: a structured-output fallback sends, and counts, two. A model's
    `maxRequests(request)` is reserved before sending.
  - `allowedResponseModels` and `allowedProviders` are checked after the reply against
    `response.model` and `response.models`, and `response.provider` and `response.providers`:
    every one must be allowed; a reply that fails them throws `provider-not-allowed`
    and is still recorded with its cost.
  - A cost the provider does not report is recorded as unknown (no `costUsd`, plus the
    `costEstimateUsd`). With `maxCostUsd`, `estimateCostUsd` is required, and an unknown cost
    counts at its estimate.
  - A ledger write that fails never changes the call's outcome: the response is returned and the
    fault goes to `onLedgerError`, which is required for every ledger but `memoryLedger`.
- `fromEnv({ env, fetch? })`: reads `OPENROUTER_API_KEY`, `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`
  from `env` and returns `found` (the names that are set, never the values) and a maker for each:
  `openRouter(model)`, `openAi(model)`, `anthropic(model)`. Each needs a model name from you, and
  each reads its key from `env` at every call. `anthropic` uses Anthropic's OpenAI-compatible
  endpoint `https://api.anthropic.com/v1` with a Bearer key, which Anthropic describes as for
  testing and comparing models. It takes `response_format` only as `json_schema` with
  `strict: true` (what this package sends), and its replies carry no provider and no cost, so
  `allowedProviders` refuses them. Newer Claude models refuse a `temperature` below 1 there.
- Embeddings, beside `Model`: `interface Embedder { id?; maxRequests?(request); embed({ texts, dimensions?,
  signal?, tag? }) -> { vectors: Float32Array[], model, models?, provider?, providers?, usage } }`.
  - `openAiEmbedder({ baseUrl, model, apiKey, allowedProviders?, headers?, fetch?, maxBatchItems?, maxBatchChars? })`:
    `POST {base}/embeddings` with `{ model, input: string[], encoding_format: "float", dimensions? }`, and
    reads `{ data: [{ index, embedding }], model, usage: { prompt_tokens } }` (OpenAI's documented
    shape; vectors are placed by `index`; a base64 embedding is read too). Texts go in batches of at
    most 256 texts (OpenAI allows 2048) and 200,000 characters (OpenAI caps a request at 300,000
    tokens), sent one after another; `maxRequests` is the batch count. An empty text is refused,
    as OpenAI refuses it. A cost is reported only when every batch reported one.
  - `withEmbedLimits(embedder, options)`: the same caps, allow-lists and ledger as `withLimits`,
    from one gate per ledger; give both the same ledger and they share one budget and one set of
    reservations, so a chat call and an embed call at the same moment cannot both take the last
    slot. An embed that fails after some batches answered records what those batches used
    (tokens, and cost when reported); for the cost cap it counts at no less than its estimate. Entries carry
    `operation: "embed"`; with `recordContent` the texts are kept as one user message.
  - `fromEnv` adds `openAiEmbedder(model)` and `openRouterEmbedder(model)`. Anthropic has no
    embeddings endpoint.
  - `fakeEmbedder({ id?, dimensions?, vectors?, failOn? })`: a unit vector from a hash of each
    text, the same on every run, or a fixed vector for a chosen text.
- `memoryLedger()`, `jsonlLedger({ path })`, `totalByTag(entries)`: local bookkeeping only. Ledgers
  with one `key` (a `jsonlLedger`'s resolved path) share one reservation gate in `withLimits`, so
  two ledger objects over one file cannot both take its last slot; a wrapper passes `key` on.
  Prompt text and image bytes are kept only with `recordContent: true`.
- `fakeModel(script)`: scripted answers and recorded requests, for tests of other packages.
- `checkJson(schema, value)`: the JSON Schema subset used for structured output
  (`type`, `properties`, `required`, `items`, `enum`, `additionalProperties`).
