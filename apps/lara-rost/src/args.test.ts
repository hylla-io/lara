import { expect, test } from "bun:test";
import { numberFlag, parseFlags, portFlag, requireFlag } from "./args.ts";

test("reads known --name value pairs and refuses the rest", () => {
  const f = parseFlags(["--port", "9000", "--host", "::1"], ["port", "host"]);
  expect(portFlag(f)).toBe(9000);
  expect(requireFlag(f, "host")).toBe("::1");
  expect(() => parseFlags(["--nope", "1"], ["port"])).toThrow("unknown argument");
  expect(() => parseFlags(["--port"], ["port"])).toThrow("needs a value");
  expect(() => parseFlags(["--port", "--host"], ["port", "host"])).toThrow("needs a value");
  expect(() => requireFlag(new Map(), "data")).toThrow("--data is required");
  expect(() => portFlag(new Map([["port", "70000"]]))).toThrow("--port");
  expect(numberFlag(new Map([["cap", "0.5"]]), "cap", 0, 100)).toBe(0.5);
  expect(numberFlag(new Map(), "cap", 0, 100)).toBeUndefined();
  expect(() => numberFlag(new Map([["cap", "x"]]), "cap", 0, 100)).toThrow("--cap");
});
