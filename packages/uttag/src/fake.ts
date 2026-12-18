import { ModelError } from "./errors.ts";
import type { Model, Request, Response } from "./types.ts";

/** A scripted answer: a whole or partial response, an error to throw, or a function of the request. */
export type FakeStep =
  | (Partial<Response> & { readonly text: string })
  | ModelError
  | ((request: Request) => Response | Promise<Response>);

export interface FakeModel extends Model {
  /** Every request received, in order. */
  readonly requests: readonly Request[];
}

/** A Model for tests: answers from the script in order and records each request. */
export function fakeModel(script: readonly FakeStep[], options: { id?: string } = {}): FakeModel {
  const requests: Request[] = [];
  const id = options.id ?? "fake";
  return {
    id,
    requests,
    async complete(request) {
      requests.push(request);
      const step = script[requests.length - 1];
      if (step === undefined) {
        throw new Error(`fakeModel: no scripted step for call ${requests.length}`);
      }
      if (step instanceof ModelError) throw step;
      if (typeof step === "function") return step(request);
      return { usage: { inputTokens: 0, outputTokens: 0 }, model: id, ...step };
    },
  };
}
