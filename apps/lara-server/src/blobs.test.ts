import { expect, test } from "bun:test";
import { sha256Hex } from "lara-delat";
import { BlobInputError, openBlobStore } from "./blobs.ts";
import { CapError } from "./changelog.ts";
import { encode, memoryBlobFiles } from "./test-fakes.ts";

test("put checks the hash, keeps a blob once, and says which are missing", async () => {
  const files = memoryBlobFiles();
  const blobs = await openBlobStore({ files });
  const bytes = encode("a picture");
  const hash = await sha256Hex(bytes);
  const other = "0".repeat(64);
  expect(blobs.missing([hash, other, hash])).toEqual([hash, other]);
  expect(await blobs.put(hash, bytes)).toBe("stored");
  expect(await blobs.put(hash, bytes)).toBe("had");
  expect(blobs.missing([hash, other])).toEqual([other]);
  expect(await blobs.get(hash)).toEqual(bytes);
  expect(await blobs.get(other)).toBeNull();
  expect(await blobs.get("../x")).toBeNull();
  await expect(blobs.put(other, bytes)).rejects.toBeInstanceOf(BlobInputError);
  await expect(blobs.put("ABC", bytes)).rejects.toBeInstanceOf(BlobInputError);
  expect(blobs.bytes()).toBe(bytes.length);
  expect((await openBlobStore({ files })).bytes()).toBe(bytes.length);
});

test("the byte cap counts the log too", async () => {
  const blobs = await openBlobStore({ files: memoryBlobFiles(), caps: { maxBytes: 20, otherBytes: () => 15 } });
  const bytes = encode("123456");
  await expect(blobs.put(await sha256Hex(bytes), bytes)).rejects.toBeInstanceOf(CapError);
  const small = encode("12345");
  expect(await blobs.put(await sha256Hex(small), small)).toBe("stored");
});
