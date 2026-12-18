/**
 * The environment a Claude Code child process gets: built from an allow-list, never inherited.
 * A child that inherited everything would see every key in the parent (OPENROUTER_API_KEY,
 * OPENAI_API_KEY, ...), and ANTHROPIC_API_KEY would make even the subscription route bill an
 * API key. Facts are from `claude --help` 2.1.352 and uttag's own notes in claude-code.ts.
 */

/** Each name the child may get, and why it needs it. */
export const CHILD_ENV_ALLOWED: Readonly<Record<string, string>> = {
  PATH: "to find the claude program and the programs it runs at start",
  HOME: "Claude Code finds its config folder (~/.claude, ~/.claude.json) and so its login under HOME",
  USER: "the macOS keychain item of a subscription login is looked up under the user's name",
  LOGNAME: "the same user name, for systems that set LOGNAME and not USER",
  SHELL: "the user's shell, read at start; holds no secret",
  LANG: "the locale, so text is read and written as UTF-8",
  TERM: "the terminal type; harmless in --print mode, kept so output is not set up for a dumb terminal",
  TMPDIR: "where the CLI writes its temporary files; on macOS it is a per-user folder",
  CLAUDE_CONFIG_DIR: "names the config folder (and so the login) when it is not ~/.claude; passed when set",
};

/** Names of the LC_ family (LC_ALL, LC_CTYPE, ...) are allowed as locale settings. */
const LOCALE_PREFIX = "LC_";

/** A name holding one of these words is never passed unless the caller opts that exact name in. */
export const SECRET_WORDS: readonly string[] = ["KEY", "TOKEN", "SECRET", "PASSWORD", "CREDENTIAL", "AUTH"];

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function looksSecret(name: string): boolean {
  const upper = name.toUpperCase();
  return SECRET_WORDS.some((w) => upper.includes(w));
}

/**
 * The minimal environment for a child: the allowed names that are set in source, plus each
 * name of passEnv that is set. A name with a secret word is dropped unless passEnv names it
 * exactly. Throws on a passEnv entry that is not a plain variable name.
 */
export function childEnv(
  source: Readonly<Record<string, string | undefined>>,
  passEnv: readonly string[] = [],
): Record<string, string> {
  for (const name of passEnv) if (!NAME.test(name)) throw new Error(`childEnv: "${name}" is not a variable name`);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const allowed = Object.hasOwn(CHILD_ENV_ALLOWED, name) || name.startsWith(LOCALE_PREFIX);
    if (passEnv.includes(name) || (allowed && !looksSecret(name))) env[name] = value;
  }
  return env;
}
