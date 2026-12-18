import { expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { toBase64url, utf8 } from "./bytes.ts";
import { canonicalText, freshTimestamp, isNonce, sign, signedHeaders, verify } from "./sign.ts";

const key = new Uint8Array(32).map((_, i) => i);
const secret = toBase64url(key);
const body = utf8('{"v":1}');
const input = { secret, method: "POST", pathWithQuery: "/sync/push", ts: "1700000000", nonce: "nonce-0001", body };

test("the canonical text and signature match an independent HMAC", async () => {
  const hash = createHash("sha256").update(body).digest("hex");
  const text = "POST\n/sync/push\n1700000000\nnonce-0001\n" + hash;
  expect(await canonicalText(input)).toBe(text);
  expect(await sign(input)).toBe(createHmac("sha256", key).update(text).digest("base64url"));
});

test("verify accepts the signature and refuses any change", async () => {
  const sig = await sign(input);
  expect(await verify({ ...input, sig })).toBe(true);
  const changes = [
    { method: "GET" },
    { method: "REPLY" },
    { pathWithQuery: "/sync/push?x=1" },
    { ts: "1700000001" },
    { nonce: "nonce-0002" },
    { body: utf8('{"v":2}') },
    { secret: toBase64url(new Uint8Array(32).fill(9)) },
  ];
  for (const c of changes) expect({ c, ok: await verify({ ...input, ...c, sig }) }).toEqual({ c, ok: false });
  expect(await verify({ ...input, sig: sig.slice(0, -2) })).toBe(false);
  expect(await verify({ ...input, sig: "!!" })).toBe(false);
});

test("a secret that is not 32 bytes is refused", async () => {
  await expect(sign({ ...input, secret: toBase64url(new Uint8Array(16)) })).rejects.toThrow("32 bytes");
});

test("timestamps within 120 seconds, case by case", () => {
  const cases: Array<[string, boolean]> = [
    ["1000", true],
    ["880", true],
    ["1120", true],
    ["879", false],
    ["1121", false],
    ["10e2", false],
    ["", false],
    ["-1000", false],
  ];
  for (const [ts, want] of cases) expect({ ts, got: freshTimestamp({ ts, nowSeconds: 1000 }) }).toEqual({ ts, got: want });
});

test("nonces and signed headers", async () => {
  expect(isNonce("abcdefgh")).toBe(true);
  expect(isNonce("short")).toBe(false);
  expect(isNonce("has space ok")).toBe(false);
  const h = await signedHeaders({ secret, device: "dev1", method: "POST", pathWithQuery: "/sync/push", nowSeconds: 1700000000.9, nonce: "nonce-0001", body });
  expect(h).toEqual({ "x-zs-device": "dev1", "x-zs-ts": "1700000000", "x-zs-nonce": "nonce-0001", "x-zs-sig": await sign(input) });
});
