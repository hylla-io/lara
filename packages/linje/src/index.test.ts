import { expect, test } from "bun:test";
import * as main from "./index.ts";
import * as slumpEntry from "linje/slump";
import * as penEntry from "linje/pen";

test("the main entry, linje/slump and linje/pen resolve by package name", () => {
  expect(slumpEntry.createRandom).toBe(main.createRandom);
  expect(slumpEntry.createNoise).toBe(main.createNoise);
  expect(typeof penEntry.attachPen).toBe("function");
  expect(typeof penEntry.createCaptureCore).toBe("function");
});

test("the main entry keeps DOM capture out", () => {
  expect("attachPen" in main).toBe(false);
  expect("createCaptureCore" in main).toBe(false);
});
