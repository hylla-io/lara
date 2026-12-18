import { buildArgs, type ClaudeCodeOptions, claudeCodeWith } from "./claude-code.ts";
import type { Model, Request } from "./types.ts";

/** The models the stripped harness runs, by the CLI's own aliases. */
export const STRIPPED_MODELS = ["sonnet", "opus", "haiku"] as const;
export type StrippedModel = (typeof STRIPPED_MODELS)[number];

export interface ClaudeCodeStrippedOptions {
  readonly model: StrippedModel;
  /**
   * The whole system prompt: it replaces Claude Code's own, so keep it short (about ten
   * lines). Sent in a 0600 file, never on the command line. Refused when empty.
   */
  readonly systemPrompt: string;
  readonly bin?: ClaudeCodeOptions["bin"];
  readonly spawn?: ClaudeCodeOptions["spawn"];
  readonly files?: ClaudeCodeOptions["files"];
  /** Where the child's environment is read from; the child gets only allowed names (see claudeCode). */
  readonly env?: ClaudeCodeOptions["env"];
  /** Exact names opted in beyond the allow-list; ANTHROPIC_API_KEY is refused (safe mode). */
  readonly passEnv?: ClaudeCodeOptions["passEnv"];
}

/**
 * Flags the stripped harness adds to claudeCode's safe mode. Checked against
 * `claude --help` 2.1.352: --permission-prompts none ("nobody: anything that would prompt is
 * denied automatically"), so even a tool that slipped through could not be approved.
 */
export const STRIPPED_EXTRA_ARGS: readonly string[] = ["--permission-prompts", "none"];

/**
 * Flags that load something: a tool, a server, a setting, a plugin, an agent, a directory, a
 * saved session, or prompt text on the command line. None may appear in a stripped call.
 */
export const LOADING_FLAGS: readonly string[] = [
  "--mcp-config", "--settings", "--setting-sources", "--plugin-dir", "--agents", "--agent", "--add-dir", "--allowedTools",
  "--allowed-tools", "--append-system-prompt", "--append-system-prompt-file", "--system-prompt", "--resume", "-r", "--continue", "-c",
  "--session-id", "--fork-session", "--from-pr", "--file", "--ide", "--worktree", "-w", "--chrome", "--fallback-model", "--bare",
];

/**
 * Why an argument list is not a stripped call, one line per fault; empty when it is. What
 * must hold: headless print mode with stream-json in and out; the system prompt only as a
 * file; no tools ("--tools" ""); no MCP server (--strict-mcp-config, and no --mcp-config); no
 * skill or command; customisations off (--safe-mode); no saved session and no snapshot of
 * the prompt; prompts denied; and no flag of LOADING_FLAGS. --json-schema is the one way
 * to ask for a structured reply, and it is allowed.
 */
export function strippedArgFaults(args: readonly string[]): string[] {
  const faults: string[] = [];
  const valueOf = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const needs: [string, string | null][] = [
    ["--print", null], ["--safe-mode", null], ["--strict-mcp-config", null], ["--disable-slash-commands", null],
    ["--no-session-persistence", null], ["--input-format", "stream-json"], ["--output-format", "stream-json"], ["--tools", ""],
    ["--system-prompt-snapshot", "off"], ["--permission-mode", "dontAsk"], ["--permission-prompts", "none"],
  ];
  for (const [flag, value] of needs) {
    if (!args.includes(flag)) faults.push(`${flag} is missing`);
    else if (value !== null && valueOf(flag) !== value) faults.push(`${flag} must be "${value}"`);
  }
  if (!args.includes("--system-prompt-file")) faults.push("--system-prompt-file is missing");
  for (const flag of LOADING_FLAGS) if (args.includes(flag)) faults.push(`${flag} loads something and is not allowed`);
  for (const a of args) if (/^--[\w-]+=/u.test(a)) faults.push(`${a.split("=")[0]} is given with "=", which hides it from this check`);
  const counted = new Map<string, number>();
  for (const a of args) if (a.startsWith("-")) counted.set(a, (counted.get(a) ?? 0) + 1);
  for (const [flag, n] of counted) if (n > 1) faults.push(`${flag} is given ${n} times`);
  return faults;
}

/** The argument list the stripped harness sends for this request; the prompt file path stands in for the file. */
export function strippedArgs(model: StrippedModel, request: Request, systemPromptPath: string): string[] {
  return [...buildArgs({ model, isolation: "safe-mode" }, request, systemPromptPath), ...STRIPPED_EXTRA_ARGS];
}

/**
 * The stripped-down harness: Claude Code headless (--print) as a bare model. The caller's
 * system prompt replaces Claude Code's own; there are no tools, MCP servers, skills, slash
 * commands, hooks, plugins, CLAUDE.md or saved sessions; the only reply is text, or with
 * request.json the structured reply (--json-schema). The prompt goes on stdin and the system
 * prompt in a 0600 file, never on the command line. Safe mode, so a subscription login works.
 */
export function claudeCodeStripped(options: ClaudeCodeStrippedOptions): Model {
  if (!(STRIPPED_MODELS as readonly string[]).includes(options.model))
    throw new Error(`claudeCodeStripped: the model must be one of ${STRIPPED_MODELS.join(", ")}`);
  if (options.systemPrompt.trim() === "") throw new Error("claudeCodeStripped: give a system prompt; it replaces Claude Code's own");
  const base: ClaudeCodeOptions = {
    model: options.model, systemPrompt: options.systemPrompt, isolation: "safe-mode",
    ...(options.bin !== undefined ? { bin: options.bin } : {}),
    ...(options.spawn !== undefined ? { spawn: options.spawn } : {}),
    ...(options.files !== undefined ? { files: options.files } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.passEnv !== undefined ? { passEnv: options.passEnv } : {}),
  };
  return claudeCodeWith(base, STRIPPED_EXTRA_ARGS, `claude-code-stripped:${options.model}`);
}
