/**
 * How serialise writes an error node: \\kvoterror{message}{source}, with \\, { and } in each part escaped by a
 * backslash. The parser reads it back as an error node with that message and source, so a half-written formula
 * survives a LaTeX round trip. A well-formed tree has no error node, so its LaTeX never holds this command.
 */
export const ERROR_COMMAND = "\\kvoterror";

export const escapeArg = (s: string): string => s.replace(/[\\{}]/g, (c) => "\\" + c);
export const unescapeArg = (s: string): string => s.replace(/\\([\\{}])/g, "$1");

/** An error node as LaTeX that parses back to the same error node. */
export function errorLatex(message: string, source: string): string {
  return ERROR_COMMAND + "{" + escapeArg(message) + "}{" + escapeArg(source) + "}";
}
