/** What the page says about changes the server refused, and the text a person copies out. */
import type { Refused, SendResult } from "./outbox.ts";

/** Longest reason shown; a server message is one short line, anything longer is cut. */
export const REASON_MAX = 200;

/**
 * The words in an error body: the server answers JSON `{ error, message }`, and plain text from
 * an older server; the message is the sentence, the error code stands in when it has none.
 */
export function serverWords(body: string): string {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return body;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return body;
  const { message, error } = value as { message?: unknown; error?: unknown };
  if (typeof message === "string" && message.trim() !== "") return message;
  return typeof error === "string" ? error : body;
}

/** The reason to keep for a refusal: the server's own words on one line, or its status. */
export function refusalReason(options: { readonly status: number; readonly body: string }): string {
  const line = serverWords(options.body).replace(/\s+/g, " ").trim();
  if (line === "") return "the server answered " + options.status;
  return line.length > REASON_MAX ? line.slice(0, REASON_MAX - 1) + "…" : line;
}

function kindOf(r: Refused): string | null {
  try {
    const value: unknown = JSON.parse(r.data);
    if (typeof value === "object" && value !== null && "kind" in value) {
      const kind = (value as { kind: unknown }).kind;
      return typeof kind === "string" ? kind : null;
    }
  } catch {
    // Not JSON: counted as a change of unknown kind.
  }
  return null;
}

/** The notice text, for example "1 stroke was not saved: <reason>"; "" when nothing was refused. */
export function refusedNotice(refused: readonly Refused[]): string {
  const n = refused.length;
  const first = refused[0];
  if (first === undefined) return "";
  const strokes = refused.every((r) => kindOf(r) === "add");
  const noun = strokes ? (n === 1 ? "stroke" : "strokes") : n === 1 ? "change" : "changes";
  if (n === 1) return `1 ${noun} was not saved: ${first.reason}`;
  return `${n} ${noun} were not saved. The first reason: ${first.reason}`;
}

/** The text the copy button gives: every refused change with its reason, as readable JSON. */
export function refusedExport(refused: readonly Refused[]): string {
  return JSON.stringify(
    refused.map((r) => {
      let change: unknown = r.data;
      try {
        change = JSON.parse(r.data);
      } catch {
        // Kept as the raw text.
      }
      return { reason: r.reason, change };
    }),
    null,
    2,
  );
}

/**
 * What a stroke send's answer means for the queue. 507 is a full store on the Mac: the change
 * waits. Any other 5xx, a non-error status that is not a success, or no answer is retried. A 4xx
 * cannot succeed if sent again, so it is refused with the server's words. `status` null: no answer.
 */
export function sendResultFor(options: { readonly status: number | null; readonly body: string }): SendResult {
  const { status } = options;
  if (status === null) return { outcome: "unreachable" };
  if (status >= 200 && status < 300) return { outcome: "stored" };
  if (status === 507) return { outcome: "full" };
  if (status < 400 || status >= 500) return { outcome: "unreachable" };
  return { outcome: "refused", reason: refusalReason({ status, body: options.body.slice(0, 4096) }) };
}
