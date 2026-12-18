import { toBase64 } from "./base64.ts";
import { abortedError, causeText, ModelError } from "./errors.ts";
import { checkValue } from "./json.ts";
import { asRecord, numberOr } from "./record.ts";
import { type PrivateFile, type PrivateFiles, tempPrivateFiles } from "./private-file.ts";
import { childEnv } from "./child-env.ts";
import { bunSpawn, type Spawn } from "./spawn.ts";
import type { Message, Model, Request, Response } from "./types.ts";

/**
 * How the CLI is kept from loading the person's own setup. Both modes also pass
 * --tools "" (no built-in tools), --strict-mcp-config (no MCP servers but those of
 * --mcp-config, and none is given), --disable-slash-commands (no skills or commands),
 * --no-session-persistence ("Don't save sessions to disk") and
 * --system-prompt-snapshot off ("off: never record"; the help says the snapshot is on by
 * default except under --bare). Facts below are from `claude --help` 2.1.352. The help
 * names no switch for auto-memory, so in safe-mode that is not known to be off.
 *
 * - "bare": --bare. Skips hooks from settings and installed plugins, LSP, plugin sync,
 *   attribution, auto-memory, background prefetches, keychain reads and CLAUDE.md
 *   auto-discovery. The hooks of an organization's managed plugins still run. Anthropic
 *   auth is only ANTHROPIC_API_KEY or an apiKeyHelper given by --settings: a subscription
 *   login is never read, so this mode needs an API key.
 * - "safe-mode": --safe-mode. Turns off CLAUDE.md, skills, installed plugins, hooks, MCP
 *   servers, custom commands and agents, output styles and workflows. Admin-managed policy
 *   settings and the hooks of managed plugins still apply. Auth works as usual, so a
 *   subscription login works. The help does not say whether auto-memory is off here.
 */
export type ClaudeCodeIsolation = "bare" | "safe-mode";

export interface ClaudeCodeOptions {
  /** An alias such as "haiku", or a full model name. */
  readonly model: string;
  /** Replaces Claude Code's own system prompt. Sent in a private file, never on the command line. */
  readonly systemPrompt: string;
  /** Required: there is no default, because the two modes need different logins. */
  readonly isolation: ClaudeCodeIsolation;
  /** The claude program; "claude" on PATH by default. */
  readonly bin?: string;
  readonly spawn?: Spawn;
  /** Where the system prompt file is written; a private temporary file by default. */
  readonly files?: PrivateFiles;
  /**
   * Where the child's environment is read from; Bun.env by default. The child never inherits
   * it: it gets only the names of CHILD_ENV_ALLOWED (and LC_*) that are set here.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * Exact names the caller opts in beyond the allow-list, for example ["ANTHROPIC_API_KEY"]
   * for "bare", which needs an API key. Only these names pass; no other key does. Under
   * "safe-mode" ANTHROPIC_API_KEY is refused: it would make the subscription route bill a key.
   */
  readonly passEnv?: readonly string[];
}

/** Names that, opted in under safe mode, would move the call off the subscription login. */
const SAFE_MODE_REFUSED_ENV: readonly string[] = ["ANTHROPIC_API_KEY"];

/** The image types the Anthropic API takes. */
export const CLAUDE_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"];

/**
 * response.model is the model on the last stream-json assistant line: the one that wrote
 * the answer. response.models lists every key of the result's modelUsage too, and
 * response.provider is modelUsage[model].provider (for example "firstParty"), so
 * withLimits can require every model and provider of the call to be allowed.
 *
 * A Model that runs the Claude Code CLI headless, as a pure model: no tools, no MCP
 * servers, no slash commands, no saved session. The conversation goes on stdin as one
 * stream-json user message; text and images are both supported. The system prompt goes
 * in a file with mode 0600 in a private temporary directory (--system-prompt-file), which
 * is removed after the call, so no prompt text is ever on the command line.
 */
export function claudeCode(options: ClaudeCodeOptions): Model {
  return claudeCodeWith(options, [], `claude-code:${options.model}`);
}

/**
 * claudeCode with arguments added after the fixed ones, for a preset that narrows the CLI
 * further (claudeCodeStripped). Not exported from the package: a caller cannot add a flag that
 * loads anything.
 */
export function claudeCodeWith(options: ClaudeCodeOptions, extraArgs: readonly string[], id: string): Model {
  const spawn = options.spawn ?? bunSpawn;
  const bin = options.bin ?? "claude";
  const files = options.files ?? tempPrivateFiles;
  const passEnv = options.passEnv ?? [];
  if (options.isolation === "safe-mode") {
    const refused = passEnv.filter((n) => SAFE_MODE_REFUSED_ENV.includes(n));
    if (refused.length > 0) throw new Error(`claudeCode: safe mode uses the subscription login; ${refused.join(", ")} may not be passed`);
  }
  childEnv({}, passEnv); // refuses a bad name now, not at the first call
  const source = options.env ?? Bun.env;
  return {
    id,
    async complete(request) {
      if (request.signal?.aborted) throw abortedError();
      const stdin = buildStdin(request);
      let promptFile: PrivateFile;
      try {
        promptFile = await files.write(systemText(options, request));
      } catch {
        // The cause is left out: a file error is not worth the risk of quoting content.
        throw new ModelError({ kind: "unreachable", message: "could not write the system prompt file" });
      }
      try {
        const args = [...buildArgs(options, request, promptFile.path), ...extraArgs];
        let result;
        try {
          result = await spawn({ cmd: bin, args, stdin, env: childEnv(source, passEnv), ...(request.signal ? { signal: request.signal } : {}) });
        } catch (cause) {
          if (request.signal?.aborted) throw abortedError();
          throw new ModelError({ kind: "unreachable", message: `could not run ${bin}`, detail: causeText(cause) });
        }
        if (request.signal?.aborted) throw abortedError();
        return readResult(result.stdout, result.stderr, result.exitCode, request, options.model);
      } finally {
        await promptFile.remove();
      }
    },
  };
}

function systemText(options: ClaudeCodeOptions, request: Request): string {
  return [options.systemPrompt, request.system].filter((s) => s !== undefined && s !== "").join("\n\n");
}

/** The argument list. No prompt text goes here: the system prompt is a file path, the rest is stdin. */
export function buildArgs(
  options: Pick<ClaudeCodeOptions, "model" | "isolation">,
  request: Request,
  systemPromptPath: string,
): string[] {
  const args = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    options.model,
    "--system-prompt-file",
    systemPromptPath,
    "--tools",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--system-prompt-snapshot",
    "off",
    "--permission-mode",
    "dontAsk",
    options.isolation === "bare" ? "--bare" : "--safe-mode",
  ];
  if (request.json !== undefined) args.push("--json-schema", JSON.stringify(request.json.schema));
  return args;
}

/**
 * One stream-json user message. The CLI takes only user messages as input, so an
 * earlier conversation is written into it as labelled text.
 */
export function buildStdin(request: Request): string {
  const content: unknown[] = [];
  const history = request.messages.length > 1;
  for (const message of request.messages) {
    if (history) content.push({ type: "text", text: `[${message.role}]` });
    content.push(...message.parts.map((part) => toBlock(part, message)));
  }
  const line = { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
  return `${JSON.stringify(line)}\n`;
}

function toBlock(part: Message["parts"][number], message: Message): unknown {
  if (part.type === "text") return { type: "text", text: part.text };
  if (message.role !== "user") {
    throw new ModelError({ kind: "unsupported", message: "claudeCode cannot send an image in an assistant turn" });
  }
  if (!CLAUDE_IMAGE_TYPES.includes(part.mediaType)) {
    throw new ModelError({
      kind: "unsupported",
      message: `claudeCode takes images of type ${CLAUDE_IMAGE_TYPES.join(", ")}, not ${part.mediaType}`,
    });
  }
  return { type: "image", source: { type: "base64", media_type: part.mediaType, data: toBase64(part.data) } };
}

function readResult(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  request: Request,
  configuredModel: string,
): Response {
  const { result, finalModel } = readStream(stdout);
  if (result === undefined) {
    throw new ModelError({
      kind: exitCode === 0 ? "bad-response" : "provider-error",
      message: `claude gave no result message (exit ${exitCode ?? "none"})`,
      detail: stderr,
    });
  }
  const text = typeof result.result === "string" ? result.result : "";
  if (result.is_error === true || result.subtype !== "success") {
    throw new ModelError({
      kind: "provider-error",
      message: `claude ended with ${safeWord(result.subtype)}`,
      detail: text,
    });
  }
  const usage = asRecord(result.usage);
  const cost = result.total_cost_usd;
  const modelUsage = asRecord(result.modelUsage) ?? {};
  const model = finalModel ?? configuredModel;
  const models = unique([...Object.keys(modelUsage), ...(finalModel !== undefined ? [finalModel] : [])]);
  const providers = unique(models.map((m) => asRecord(modelUsage[m])?.provider).filter((p) => typeof p === "string"));
  const provider = asRecord(modelUsage[model])?.provider;
  const response: Response = {
    text,
    usage: {
      inputTokens:
        numberOr(usage?.input_tokens, 0) +
        numberOr(usage?.cache_creation_input_tokens, 0) +
        numberOr(usage?.cache_read_input_tokens, 0),
      outputTokens: numberOr(usage?.output_tokens, 0),
      ...(typeof cost === "number" ? { costUsd: cost } : {}),
    },
    model,
    models,
    ...(typeof provider === "string" ? { provider } : {}),
    providers,
    raw: result,
  };
  if (request.json === undefined) return response;
  if (!("structured_output" in result)) {
    throw new ModelError({ kind: "bad-response", message: "claude returned no structured_output" });
  }
  return { ...response, json: checkValue(result.structured_output, request.json.schema) };
}

/**
 * The last result line, and the model named on the last assistant line: that model
 * wrote the final answer. modelUsage alone cannot say which model that was.
 */
function readStream(stdout: string): { result?: Record<string, unknown>; finalModel?: string } {
  let result: Record<string, unknown> | undefined;
  let finalModel: string | undefined;
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const record = asRecord(parsed);
    if (record?.type === "result") result = record;
    const named = asRecord(record?.message)?.model;
    if (record?.type === "assistant" && typeof named === "string" && named !== "") finalModel = named;
  }
  return { ...(result !== undefined ? { result } : {}), ...(finalModel !== undefined ? { finalModel } : {}) };
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

/** A subtype word for a message, or "an error" when it is anything else. */
function safeWord(value: unknown): string {
  return typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : "an error";
}
