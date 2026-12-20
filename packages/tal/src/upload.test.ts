import { describe, expect, test } from "bun:test";
import { connectionUpload, fetchUpload, type ConnectionUploadHost } from "./upload.ts";

const call = { path: "/audio/transcriptions", headers: { "content-type": "multipart/form-data; boundary=B", accept: "application/json", authorization: "Bearer page-must-not-set", "x-extra": "1" }, body: Uint8Array.from([1, 2, 3]) };

describe("connectionUpload", () => {
  test("passes only the headers the host takes, the bytes as they are, and reads the answer", async () => {
    const seen: Parameters<ConnectionUploadHost["request"]>[0][] = [];
    const host: ConnectionUploadHost = {
      async request(r) {
        seen.push(r);
        return { status: 429, body: '{"error":"busy"}', headers: { "Retry-After": "4" } };
      },
    };
    const answer = await connectionUpload(host, "openai")(call);
    expect(seen[0]).toEqual({ connection: "openai", method: "POST", path: "audio/transcriptions", headers: { "content-type": "multipart/form-data; boundary=B", accept: "application/json" }, body: Uint8Array.from([1, 2, 3]) });
    expect(answer).toEqual({ status: 429, body: '{"error":"busy"}', retryAfter: "4" });
  });

  test("an answer that came as base64 is decoded", async () => {
    const host: ConnectionUploadHost = { request: async () => ({ status: 200, body: "", bodyBase64: btoa('{"text":"hej"}') }) };
    expect(await connectionUpload(host, "c")(call)).toEqual({ status: 200, body: '{"text":"hej"}' });
  });
});

describe("fetchUpload", () => {
  test("posts the bytes to the base with the key read at the call", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    let reads = 0;
    const t = fetchUpload({
      baseUrl: "https://api.example.com/v1/",
      apiKey: () => {
        reads += 1;
        return "k-test";
      },
      fetch: async (url, init) => {
        seen.push({ url, init });
        return new Response('{"text":"x"}', { status: 200, headers: { "retry-after": "2" } });
      },
    });
    const answer = await t(call);
    expect(reads).toBe(1);
    expect(seen[0]?.url).toBe("https://api.example.com/v1/audio/transcriptions");
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer k-test");
    expect(seen[0]?.init.body).toEqual(Uint8Array.from([1, 2, 3]));
    expect(answer).toEqual({ status: 200, body: '{"text":"x"}', retryAfter: "2" });
  });
});
