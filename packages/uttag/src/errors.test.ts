import { describe, expect, test } from "bun:test";
import { ModelError, providerMessage, withRequests } from "./errors.ts";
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

  test("providerMessage reads the provider's own error text from detail, only when asked", () => {
    const e = (detail: string | undefined, kind: "provider-error" | "bad-response" = "provider-error") =>
      new ModelError({ kind, status: 400, message: "the endpoint answered 400", ...(detail !== undefined ? { detail } : {}) });
    const savant = '{"error":{"message":"Unsupported value: \'temperature\' must be 1.","type":"invalid_request_error","param":"temperature"}}';
    expect(providerMessage(e(savant))).toBe("Unsupported value: 'temperature' must be 1.");
    expect(providerMessage(e('{"error":"model not found"}'))).toBe("model not found");
    expect(providerMessage(e('{"message":"rate limited"}'))).toBe("rate limited");
    expect(providerMessage(e(JSON.stringify({ error: { message: "two\n  lines" } })))).toBe("two lines");
    expect(providerMessage(e(JSON.stringify({ error: { message: "x".repeat(500) } })))?.length).toBe(300);
    // A body that is not JSON, or JSON with no message, gives nothing: the raw body is never passed on.
    for (const d of ["<html>bad gateway</html>", "{}", '{"error":{"code":7}}', undefined]) expect(providerMessage(e(d))).toBeUndefined();
    expect(providerMessage(e(savant, "bad-response"))).toBeUndefined();
    expect(providerMessage(new Error(savant))).toBeUndefined();
  });

  test("withRequests keeps kind, status and detail", () => {
    const error = withRequests(new ModelError({ kind: "bad-response", message: "m", status: 7, detail: "d" }), 2);
    expect([error.kind, error.status, error.detail, error.requests]).toEqual(["bad-response", 7, "d", 2]);
  });
});
