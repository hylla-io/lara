import { type Graph, shortHash } from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { hash53 } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Held } from "./pieces.ts";
import type { SetKind } from "./problem-sets.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { setAsideEarlierVersion } from "./set-aside.ts";

export const GAME_FORMS = ["what-does-this-need", "spot-the-wrong-step", "match-statement-to-name", "daily-puzzle", "olympiad-of-the-week"] as const;
export type GameForm = (typeof GAME_FORMS)[number];

/** How a game's answer is known: by rule from the graph, or by a person (model-written, not provable by rule). */
export type GameCheck = "rule" | "person";

/** Pick every concept the named concept needs directly. The answer comes from the graph's prereq links. */
export interface NeedGame {
  form: "what-does-this-need";
  id: string;
  concept: string;
  options: string[];
  answer: string[];
  check: "rule";
}

/** Find the one wrong step of a worked argument the model wrote for a concept. */
export interface WrongStepGame {
  form: "spot-the-wrong-step";
  id: string;
  concept: string;
  claim: string;
  steps: string[];
  /** 0-based. */
  wrongStep: number;
  why: string;
  check: "person";
}

/** Match each one-line statement to its concept's name. Both come from the graph. */
export interface MatchGame {
  form: "match-statement-to-name";
  id: string;
  pairs: { concept: string; statement: string; name: string }[];
  check: "rule";
}

/** One puzzle a day from the puzzle collections, in a fixed rotation. */
export interface DailyPuzzle {
  form: "daily-puzzle";
  id: string;
  day: number;
  problem: string;
  check: "rule";
}

/** One olympiad problem a week, with hints in three levels; the hints are model-written and checked by a person. */
export interface OlympiadOfTheWeek {
  form: "olympiad-of-the-week";
  id: string;
  week: number;
  problem: string;
  hints: [string, string, string];
  check: "person";
}

export type Game = NeedGame | WrongStepGame | MatchGame | DailyPuzzle | OlympiadOfTheWeek;

export interface Games {
  format: "lara-bok-games";
  version: 1;
  games: Game[];
}

/** A game as a page may see it: no answer, no wrong step, no reason, and a match game's pairs split apart. */
export type PublicGame =
  | Omit<NeedGame, "answer">
  | Omit<WrongStepGame, "wrongStep" | "why">
  | { form: "match-statement-to-name"; id: string; statements: string[]; names: string[]; check: "rule" }
  | DailyPuzzle
  | OlympiadOfTheWeek;

/**
 * The only form of a game for a page. Built field by field from an allow-list, so a field added
 * to a game later does not reach a page by default: answer (what-does-this-need), wrongStep and
 * why (spot-the-wrong-step) are left out, and a match game's statements and names are given as
 * two lists in a fixed shuffled order, since its pairs are its answer. The raw game stays with
 * the checker.
 */
export function publicGame(game: Game): PublicGame {
  switch (game.form) {
    case "what-does-this-need": return { form: game.form, id: game.id, concept: game.concept, options: [...game.options], check: game.check };
    case "spot-the-wrong-step": return { form: game.form, id: game.id, concept: game.concept, claim: game.claim, steps: [...game.steps], check: game.check };
    case "match-statement-to-name": {
      const order = (salt: string) => (a: string, b: string) => shortHash(game.id + salt + a).localeCompare(shortHash(game.id + salt + b));
      return {
        form: game.form, id: game.id, check: game.check,
        statements: game.pairs.map((p) => p.statement).sort(order("|s|")), names: game.pairs.map((p) => p.name).sort(order("|n|")),
      };
    }
    case "daily-puzzle": return { form: game.form, id: game.id, day: game.day, problem: game.problem, check: game.check };
    case "olympiad-of-the-week": return { form: game.form, id: game.id, week: game.week, problem: game.problem, hints: [...game.hints], check: game.check };
  }
}

/** Every "what does this need" game the graph gives: each concept with a direct prerequisite, with up to three other concepts as distractors. */
export function needGames(graph: Graph, maxOptions = 4): NeedGame[] {
  const prereqs = (id: string): string[] => graph.edges.filter((e) => e.kind === "prereq" && e.to === id).map((e) => e.from);
  const dependents = (id: string): Set<string> => new Set(graph.edges.filter((e) => e.kind === "prereq" && e.from === id).map((e) => e.to));
  return graph.concepts.flatMap((c) => {
    const answer = prereqs(c.id);
    if (answer.length === 0) return [];
    const after = dependents(c.id);
    const others = graph.concepts.map((x) => x.id).filter((id) => id !== c.id && !answer.includes(id) && !after.has(id));
    const distract = [...others].sort((a, b) => shortHash(c.id + a).localeCompare(shortHash(c.id + b))).slice(0, Math.max(0, maxOptions - answer.length));
    const options = [...answer, ...distract].sort((a, b) => shortHash(c.id + "|" + a).localeCompare(shortHash(c.id + "|" + b)));
    return [{ form: "what-does-this-need" as const, id: "game/need/" + c.id, concept: c.id, options, answer, check: "rule" as const }];
  });
}

/** Match games over the concepts, size at a time, in graph order. */
export function matchGames(graph: Graph, size = 4): MatchGame[] {
  const out: MatchGame[] = [];
  for (let i = 0; i + size <= graph.concepts.length; i += size) {
    const group = graph.concepts.slice(i, i + size);
    out.push({ form: "match-statement-to-name", id: "game/match/" + (out.length + 1), pairs: group.map((c) => ({ concept: c.id, statement: c.one_line, name: c.title })), check: "rule" });
  }
  return out;
}

/** A puzzle for each of the days, in a fixed rotation through the puzzles. */
export function dailyPuzzles(puzzles: readonly string[], days: number): DailyPuzzle[] {
  if (puzzles.length === 0) return [];
  return Array.from({ length: days }, (_, day) => ({ form: "daily-puzzle" as const, id: "game/daily/" + (day + 1), day: day + 1, problem: puzzles[day % puzzles.length]!, check: "rule" as const }));
}

/** Every fault of a game against the graph and its rules; empty when it holds. */
export function gameFaults(graph: Graph, game: Game, setProblems: ReadonlyMap<string, SetKind>): string[] {
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const problems = new Set(graph.problems.map((p) => p.id));
  const f: string[] = [];
  const at = game.id + ": ";
  if (game.form === "what-does-this-need") {
    const want = graph.edges.filter((e) => e.kind === "prereq" && e.to === game.concept).map((e) => e.from).sort();
    if (JSON.stringify([...game.answer].sort()) !== JSON.stringify(want)) f.push(at + "the answer is not the concept's direct prerequisites");
    if (!game.answer.every((a) => game.options.includes(a))) f.push(at + "an answer is not among the options");
    if (new Set(game.options).size !== game.options.length) f.push(at + "an option is given twice");
    for (const o of [game.concept, ...game.options]) if (!concepts.has(o)) f.push(at + o + " is not a concept");
  } else if (game.form === "match-statement-to-name") {
    for (const p of game.pairs) {
      const c = concepts.get(p.concept);
      if (c === undefined || c.title !== p.name || c.one_line !== p.statement) f.push(at + "a pair does not match its concept in the graph");
    }
    if (new Set(game.pairs.map((p) => p.name)).size !== game.pairs.length) f.push(at + "two pairs have one name");
  } else if (game.form === "spot-the-wrong-step") {
    if (!concepts.has(game.concept)) f.push(at + game.concept.slice(0, 60) + " is not a concept");
    if (game.steps.length < 3 || game.steps.length > 8) f.push(at + "give 3 to 8 steps");
    if (!Number.isInteger(game.wrongStep) || game.wrongStep < 0 || game.wrongStep >= game.steps.length) f.push(at + "the wrong step is not one of the steps");
    if (game.claim.trim() === "" || game.why.trim() === "" || game.steps.some((s) => s.trim() === "")) f.push(at + "the claim, each step and the reason must be written");
  } else if (game.form === "daily-puzzle") {
    if (!problems.has(game.problem) || setProblems.get(game.problem) !== "puzzle") f.push(at + "the problem is not a puzzle of the graph");
  } else {
    if (!problems.has(game.problem) || setProblems.get(game.problem) !== "olympiad") f.push(at + "the problem is not an olympiad problem of the graph");
    if (game.hints.some((h) => h.trim() === "")) f.push(at + "each of the three hints must be written");
    if (game.hints.some((h) => /\b(?:the answer is|solution:|therefore the answer)\b/iu.test(h))) f.push(at + "a hint gives the answer away");
    if (!(game.hints[0].length <= game.hints[1].length && game.hints[1].length <= game.hints[2].length)) f.push(at + "each hint level must say more than the one before");
  }
  return f;
}

export const WRONG_STEP_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["games"],
  properties: {
    games: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["concept", "claim", "steps", "wrong_step", "why"],
        properties: { concept: { type: "string" }, claim: { type: "string" }, steps: { type: "array", items: { type: "string" } }, wrong_step: { type: "integer" }, why: { type: "string" } },
      },
    },
  },
};

export const HINTS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["hints"],
  properties: { hints: { type: "array", items: { type: "string" } } },
};

export const GAMES_TAG = "lara-bok:course-games";
/**
 * The key of every call of stage E. It names no graph: each call's window is the hash of its own
 * message, so a grown library asks again only the calls whose message changed (a new concept for
 * the wrong-step game, an olympiad problem of the week whose tags changed), and the log is never
 * set aside for it.
 */
export const GAMES_LOG_KEY = "games-v2";

export interface GamesOptions {
  graph: Graph;
  model: Model;
  store: StateStore;
  calls: string;
  setProblems: ReadonlyMap<string, SetKind>;
  /** The statement of each olympiad problem, for the hint writer, when its source may be shown to the model. */
  statements: ReadonlyMap<string, string>;
  /** Concepts to write a wrong-step game for; default the first few with a theorem or technique kind. */
  wrongStepConcepts?: readonly string[];
  days?: number;
  weeks?: number;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  /** Told in one line when a call log of an earlier version is set aside. */
  onSetAside?: (line: string) => void;
}

export interface GamesResult {
  games: Games;
  held: Held[];
  usage: Usage;
}

/**
 * Stage E: games as data. What the graph decides is made by rule (what does this need, match
 * statement to name, the daily puzzle); what needs writing (a wrong step, three levels of hints)
 * is asked of the model and checked by rule as far as a rule can, then marked for a person.
 */
export async function generateGames(o: GamesOptions): Promise<GamesResult> {
  const days = o.days ?? 7;
  const weeks = o.weeks ?? 4;
  const puzzles = [...o.setProblems].filter(([, k]) => k === "puzzle").map(([id]) => id);
  // A week's problem is one tied to concepts: its hints name them. Untied problems are in the graph too, and only in the curriculum.
  const tied = new Set(o.graph.problems.filter((p) => p.concepts.length > 0).map((p) => p.id));
  const olympiad = [...o.setProblems].filter(([id, k]) => k === "olympiad" && tied.has(id)).map(([id]) => id);
  const wrongFor = o.wrongStepConcepts ?? o.graph.concepts.filter((c) => c.kind === "theorem" || c.kind === "technique").slice(0, 3).map((c) => c.id);
  await setAsideEarlierVersion({ store: o.store, path: o.calls, key: GAMES_LOG_KEY, say: o.onSetAside ?? (() => {}), what: "games" });
  const log = await CallLog.open({
    store: o.store, path: o.calls, key: GAMES_LOG_KEY, model: o.model, tag: GAMES_TAG,
    otherJob: "lara-bok: the games call log belongs to another job",
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  const held: Held[] = [];
  const games: Game[] = [...needGames(o.graph), ...matchGames(o.graph), ...dailyPuzzles(puzzles, days)];
  const ask = async <T>(schema: JsonSchema, name: string, message: string, check: (json: unknown) => Checked<T>): Promise<T | null> => {
    const window = hash53(shortHash(name + "\n" + message));
    if (log.blocked.has(window) && o.retryLost !== true) throw new Error(lostMessage(window));
    const done = await askTwice(log, window, { system: GRAPH_BUILDER_SYSTEM, json: { schema, name }, temperature: 0 }, userMessage(message),
      (r: Response) => check(jsonOf(r)), (u) => addUsage(usage, u));
    if (!done.ok) held.push({ stage: "E", what: name, faults: done.faults });
    return done.ok ? done.value : null;
  };
  if (wrongFor.length > 0) {
    const menu = wrongFor.map((id) => o.graph.concepts.find((c) => c.id === id)).filter((c) => c !== undefined).map((c) => "- " + c.id + ": " + c.title + ". " + c.one_line);
    const made = await ask(WRONG_STEP_SCHEMA, "spot_the_wrong_step", [
      "Task: for each concept below write one short worked argument of 3 to 8 steps about it with exactly one wrong step, for a spot-the-wrong-step game.",
      "Give the claim, the steps, the 0-based index of the wrong step and why it is wrong. Use the concept ids as given.",
      "Concepts:\n" + menu.join("\n"),
    ].join("\n\n"), (json) => {
      const shape = checkJson(WRONG_STEP_SCHEMA, json);
      if (shape.length > 0) return { ok: false, faults: shape };
      const list = (json as { games: { concept: string; claim: string; steps: string[]; wrong_step: number; why: string }[] }).games.map((g, i): WrongStepGame => ({
        form: "spot-the-wrong-step", id: "game/wrong-step/" + (i + 1), concept: g.concept, claim: g.claim, steps: g.steps, wrongStep: g.wrong_step, why: g.why, check: "person",
      }));
      const faults = list.flatMap((g) => gameFaults(o.graph, g, o.setProblems));
      return faults.length > 0 ? { ok: false, faults } : { ok: true, value: list };
    });
    if (made !== null) games.push(...made);
  }
  for (let week = 1; week <= Math.min(weeks, olympiad.length); week++) {
    const problem = olympiad[week - 1]!;
    const statement = o.statements.get(problem);
    const p = o.graph.problems.find((x) => x.id === problem)!;
    const shown = statement ?? (p.statement[0]?.kind === "text" ? p.statement[0].text : problem);
    const hints = await ask(HINTS_SCHEMA, "olympiad_hints_week_" + week, [
      "Task: write three hints for this olympiad problem, for a learner who wants to solve it alone.",
      "Level 1 points to the idea, level 2 says more, level 3 says the most without solving it. Never give the answer or the solution.",
      "The concepts it needs: " + p.concepts.join(", "),
      "Problem:\n<<<\n" + shown + "\n>>>",
    ].join("\n\n"), (json) => {
      const shape = checkJson(HINTS_SCHEMA, json);
      if (shape.length > 0) return { ok: false, faults: shape };
      const h = (json as { hints: string[] }).hints;
      if (h.length !== 3) return { ok: false, faults: ["give exactly three hints, one per level"] };
      const game: OlympiadOfTheWeek = { form: "olympiad-of-the-week", id: "game/olympiad/" + week, week, problem, hints: [h[0]!, h[1]!, h[2]!], check: "person" };
      const faults = gameFaults(o.graph, game, o.setProblems);
      return faults.length > 0 ? { ok: false, faults } : { ok: true, value: game };
    });
    if (hints !== null) games.push(hints);
  }
  const broken = games.flatMap((g) => gameFaults(o.graph, g, o.setProblems));
  if (broken.length > 0) throw new Error("lara-bok: a game made by rule broke a rule: " + broken[0]);
  return { games: { format: "lara-bok-games", version: 1, games }, held, usage };
}
