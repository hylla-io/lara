import { expect, test } from "bun:test";
import { parsePairLink } from "lara-delat";
import { createDeviceRegistry, DeviceInputError, isLabel } from "./devices.ts";
import { memoryDeviceFiles } from "./test-fakes.ts";

const bytes = (seed: number) => (n: number): Uint8Array => new Uint8Array(n).map((_, i) => (i * 13 + seed + n) & 255);

test("pair, list, revoke; the secret is in the link and the file, never in the list", async () => {
  const files = memoryDeviceFiles();
  const reg = createDeviceRegistry({ files });
  const { device, link } = await reg.pair({ label: "iPad", base: "https://mac.tail1.ts.net:8790", randomBytes: bytes(1), now: () => 5 });
  const parsed = parsePairLink(link);
  expect(device).toEqual({ id: parsed.device, label: "iPad", pairedAt: 5, revoked: false });
  expect(await reg.list()).toEqual([device]);
  expect(JSON.stringify(await reg.list())).not.toContain(parsed.secret);
  expect(files.text).toContain(parsed.secret);
  expect(await reg.secretFor(device.id)).toBe(parsed.secret);
  expect(await reg.secretFor("nobody")).toBeNull();
  expect(await reg.revoke(device.id)).toBe(true);
  expect(await reg.revoke("nobody")).toBe(false);
  expect(await reg.secretFor(device.id)).toBeNull();
  expect((await reg.list())[0]!.revoked).toBe(true);
});

test("a second registry over the same file sees a revoke at once", async () => {
  const files = memoryDeviceFiles();
  const a = createDeviceRegistry({ files });
  const b = createDeviceRegistry({ files });
  const { device } = await a.pair({ label: "iPad", base: "https://mac.tail1.ts.net", randomBytes: bytes(2), now: () => 1 });
  expect(await b.secretFor(device.id)).not.toBeNull();
  await a.revoke(device.id);
  expect(await b.secretFor(device.id)).toBeNull();
});

test("bad labels and an unreadable file are refused, never read as empty", async () => {
  const files = memoryDeviceFiles();
  const reg = createDeviceRegistry({ files });
  for (const label of ["", "x".repeat(65), "a" + String.fromCharCode(10) + "b"]) {
    expect(isLabel(label)).toBe(false);
    await expect(reg.pair({ label, base: "https://mac.tail1.ts.net", randomBytes: bytes(3), now: () => 1 })).rejects.toBeInstanceOf(DeviceInputError);
  }
  files.text = "{";
  await expect(reg.list()).rejects.toThrow();
  await expect(reg.secretFor("x")).rejects.toThrow();
});
