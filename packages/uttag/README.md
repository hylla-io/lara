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
  (`inputTokens`, `outputTokens`, `costUsd?`), `model`, `provider?`, `raw?`.
- Every failure is a `ModelError` with a `kind`: `refused-by-limits`, `provider-not-allowed`,
  `unreachable`, `bad-response`, `aborted`, `provider-error` (with `status` for HTTP), or
  `unsupported`. Its message is short and fixed: it never carries prompt text, model output, a
  reply body or stderr. That raw text, when there is any, is on `error.detail`, which is not
  enumerable, so `String(error)`, `JSON.stringify(error)` and `Bun.inspect(error)` never show it.
  Read it only on purpose. `error.requests` says how many requests reached the provider, when more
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
  `allowedProviders` (OpenRouter) is sent as `provider: { only, allow_fallbacks: false }`.
- `claudeCode({ model, systemPrompt, isolation, bin?, spawn?, files? })`: the Claude Code CLI,
  headless: no tools (`--tools ""`), no MCP servers (`--strict-mcp-config`), no skills or slash
  commands, no saved session. The conversation goes on stdin. The system prompt goes in a file
  with mode 0600 in a fresh private temporary directory (`--system-prompt-file`), removed after the
  call; no prompt text is ever on the command line. Images: JPEG, PNG, GIF and WebP in user turns.
  An earlier conversation is sent as labelled text in one user message.
  `isolation` is required, because the two modes need different logins (from `claude --help` 2.1.352):
  - `"bare"` (`--bare`): skips hooks from settings and installed plugins, LSP, plugin sync,
    auto-memory and CLAUDE.md discovery. The hooks of an organization's managed plugins still run.
    It reads only `ANTHROPIC_API_KEY` or an `apiKeyHelper` given by `--settings`, never a
    subscription login. The purest mode, but it needs an API key.
  - `"safe-mode"` (`--safe-mode`): turns off CLAUDE.md, skills, installed plugins, hooks, MCP
    servers, custom commands and agents, output styles and workflows. Managed policy settings and
    managed plugins' hooks still apply. A subscription login works. The help does not say whether
    auto-memory is off in this mode.
- `withLimits(model, { ledger, now, maxCostUsd?, maxCalls?, allowedModels?, allowedResponseModels?,
  allowedProviders?, estimateCostUsd?, onLedgerError?, recordContent? })`: refuses a call that would
  pass a cap before it is sent, and records every call once.
  - `maxCalls` counts requests: a structured-output fallback sends, and counts, two. A model's
    `maxRequests(request)` is reserved before sending.
  - `allowedResponseModels` and `allowedProviders` are checked against `response.model` and
    `response.provider` after the reply; a reply that fails them throws `provider-not-allowed`
    and is still recorded with its cost.
  - A cost the provider does not report is recorded as unknown (no `costUsd`, plus the
    `costEstimateUsd`). With `maxCostUsd`, `estimateCostUsd` is required, and an unknown cost
    counts at its estimate.
  - A ledger write that fails never changes the call's outcome: the response is returned and the
    fault goes to `onLedgerError`, which is required for every ledger but `memoryLedger`.
- `memoryLedger()`, `jsonlLedger({ path })`, `totalByTag(entries)`: local bookkeeping only.
  Prompt text and image bytes are kept only with `recordContent: true`.
- `fakeModel(script)`: scripted answers and recorded requests, for tests of other packages.
- `checkJson(schema, value)`: the JSON Schema subset used for structured output
  (`type`, `properties`, `required`, `items`, `enum`, `additionalProperties`).
