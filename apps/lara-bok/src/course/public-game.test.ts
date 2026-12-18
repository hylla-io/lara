import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Game, publicGame } from "./games.ts";

const games: Game[] = [
  { form: "what-does-this-need", id: "n", concept: "c/b", options: ["c/a", "c/x"], answer: ["c/a"], check: "rule" },
  { form: "spot-the-wrong-step", id: "w", concept: "c/b", claim: "All odd numbers are prime.", steps: ["3 is prime", "5 is prime", "so all are"], wrongStep: 2, why: "SECRET-WHY", check: "person" },
  { form: "match-statement-to-name", id: "m", pairs: [{ concept: "c/a", statement: "S-A", name: "N-A" }, { concept: "c/b", statement: "S-B", name: "N-B" }, { concept: "c/c", statement: "S-C", name: "N-C" }], check: "rule" },
  { form: "daily-puzzle", id: "d", day: 1, problem: "p/1", check: "rule" },
  { form: "olympiad-of-the-week", id: "o", week: 1, problem: "p/2", hints: ["a", "bb", "ccc"], check: "person" },
];

describe("publicGame", () => {
  test("strips answer, wrongStep and why, and splits a match game's pairs", () => {
    const shown = games.map(publicGame);
    for (const g of shown) for (const k of ["answer", "wrongStep", "why", "pairs"]) expect(Object.keys(g)).not.toContain(k);
    const text = JSON.stringify(shown);
    expect(text).not.toContain("SECRET-WHY");
    expect(shown[0]).toEqual({ form: "what-does-this-need", id: "n", concept: "c/b", options: ["c/a", "c/x"], check: "rule" });
    const m = shown[2] as { statements: string[]; names: string[] };
    expect([...m.statements].sort()).toEqual(["S-A", "S-B", "S-C"]);
    expect([...m.names].sort()).toEqual(["N-A", "N-B", "N-C"]);
    expect(text).not.toContain("c/c");
  });

  test("nothing outside lara-bok reads raw games for a page", async () => {
    const root = join(import.meta.dir, "../../../..");
    const raw = /games\.json|\b(?:generateGames|needGames|matchGames|dailyPuzzles|NeedGame|WrongStepGame|MatchGame|OlympiadOfTheWeek|DailyPuzzle|GamesResult)\b|\btype\s+Games?\b|\{[^}]*\bGames?\b[^}]*\}\s*from\s*["']lara-bok/u;
    const found: string[] = [];
    for (const pattern of ["apps/*/src/**/*.{ts,tsx,js}", "apps/*/site/**/*.{ts,js,html}", "packages/*/src/**/*.{ts,tsx,js}"]) {
      for await (const path of new Bun.Glob(pattern).scan({ cwd: root })) {
        if (path.startsWith("apps/lara-bok/")) continue;
        if (raw.test(await Bun.file(join(root, path)).text())) found.push(path);
      }
    }
    expect(found).toEqual([]);
  });
});
