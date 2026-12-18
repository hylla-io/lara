import { expect, test } from "bun:test";
import { packageName } from "./index.ts";

test("handstil exposes its name", () => {
  expect(packageName).toBe("handstil");
});
