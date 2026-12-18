import { describe, expect, test } from "bun:test";
import { ModelError, withRequests } from "./errors.ts";
import { printedForms } from "./printed.test-support.ts";


describe("ModelError", () => {
  test("keeps raw detail off every printed form, for a caller who asks", () => {
    // Built at run time, so Bun.inspect's source excerpt of this file cannot hold it.
    const secret = ["SECRET", "PROMPT"].join("_");
    const error = new ModelError({ kind: "provider-error", status: 400, message: "the endpoint answered 400", detail: `echo: ${secret}` });
    for (const form of printedForms(error)) expect(form).not.toContain(secret);
    expect(error.detail).toBe(`echo: ${secret}`);
    expect(error.kind).toBe("provider-error");
    expect(error.status).toBe(400);
  });

  test("withRequests keeps kind, status and detail", () => {
    const error = withRequests(new ModelError({ kind: "bad-response", message: "m", status: 7, detail: "d" }), 2);
    expect([error.kind, error.status, error.detail, error.requests]).toEqual(["bad-response", 7, "d", 2]);
  });
});
