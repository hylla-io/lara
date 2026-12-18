/** What the page says about changes the server refused, and the text a person copies out. */
import type { Refused } from "./outbox.ts";

/** Longest reason shown; a server message is one short line, anything longer is cut. */
export const REASON_MAX = 200;

/** The reason to keep for a refusal: the server's own words on one line, or its status. */
export function refusalReason(options: { readonly status: number; readonly body: string }): string {
  const line = options.body.replace(/\s+/g, " ").trim();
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
