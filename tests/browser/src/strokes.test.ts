import { expect, test } from "bun:test";
import { penLine, penLoop } from "./strokes.ts";
import { quietEnv } from "./server.ts";

test("a pen line runs end to end with pressure that rises then falls", () => {
  const line = penLine([0, 0], [10, 0], 4);
  expect(line.map((p) => p.x)).toEqual([0, 2.5, 5, 7.5, 10]);
  expect(line[0]!.pressure).toBeCloseTo(0.25);
  expect(line[2]!.pressure).toBeCloseTo(0.75);
});

test("a loop closes where it began and has no repeated corners", () => {
  const loop = penLoop(0, 0, 10, 10);
  const at = (i: number): [number, number] => [loop[i]!.x, loop[i]!.y];
  expect(at(0)).toEqual(at(loop.length - 1));
  for (let i = 1; i < loop.length; i++) expect(at(i)).not.toEqual(at(i - 1));
});

test("the server's environment holds no reader key or math secret", () => {
  expect(quietEnv({ PATH: "/bin", OPENROUTER_API_KEY: "k", FUNDERA_SECRET: "s", FUNDERA_URL: "u", HOME: undefined })).toEqual({ PATH: "/bin" });
});
