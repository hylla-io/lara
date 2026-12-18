/** The words of a server's error body, { error, message }, cut short and made plain for a person. */

const MAX = 200;

/** The message of an error body, one line, at most 200 characters; "" when there is none. */
export function serverMessage(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const m = (body as { message?: unknown }).message;
  if (typeof m !== "string") return "";
  const line = m.replace(/\s+/g, " ").trim();
  return line.length > MAX ? line.slice(0, MAX - 1) + "…" : line;
}

/** The error code of an error body; "" when there is none. */
export function serverError(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const e = (body as { error?: unknown }).error;
  return typeof e === "string" ? e : "";
}
