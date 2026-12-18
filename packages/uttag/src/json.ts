import { ModelError } from "./errors.ts";
import { checkJson, type JsonSchema } from "./schema.ts";

/** Parses model text as JSON (a fenced block is accepted) and checks it against the schema. */
export function parseAndCheck(text: string, schema: JsonSchema): unknown {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?```\s*$/.exec(text);
  const body = fenced?.[1] ?? text;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    // The parser's message can quote the answer, so the answer is kept only as detail.
    throw new ModelError({ kind: "bad-response", message: "the model's answer is not valid JSON", detail: text });
  }
  return checkValue(value, schema);
}

/** Checks an already parsed value against the schema. */
export function checkValue(value: unknown, schema: JsonSchema): unknown {
  const problems = checkJson(schema, value);
  if (problems.length > 0) {
    throw new ModelError({
      kind: "bad-response",
      // The problems name keys and types from the model's answer, so they are detail only.
      message: "the model's JSON does not fit the schema",
      detail: problems.slice(0, 5).join("; "),
    });
  }
  return value;
}

/** The instruction used when an endpoint cannot take a schema natively. */
export function jsonInstruction(schema: JsonSchema): string {
  return `Answer with one JSON value only, no prose and no code fence. It must fit this JSON Schema:\n${JSON.stringify(schema)}`;
}
