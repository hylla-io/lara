/**
 * The applet name rule the host's builder states: the manifest's name equals the paired name and
 * matches [a-z][a-z0-9-]{0,31}.
 */
export const NAME_RULE = /^[a-z][a-z0-9-]{0,31}$/;

/** Why a name breaks the rule, or null when it keeps it. */
export function nameProblem(name: string): string | null {
  if (NAME_RULE.test(name)) return null;
  return "the name " + JSON.stringify(name) + " must be a lower-case letter, then at most 31 lower-case letters, digits or hyphens";
}
