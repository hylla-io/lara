import type { Graph } from "karta";
import { isModelError, type JsonSchema, type Message, type Model, type Response } from "uttag/core";
import { BLOCK_KINDS, blockText, parseReply, REPLY_SCHEMA, type TutorBlock } from "./blocks.ts";
import { buildContext, type Mastery, placeKey, type Where, type Work } from "./context.ts";
import {
  answerValues, enforce, type HintLevel, hintLevelOf, LOCKED_CAPS, locked, lockedReplySchema, NEXT_HINT_LINE, ruleProblems, solutionShape, SPOILER_HELD,
  problemLike, turnRules,
} from "./hints.ts";
import { badMath, latexParses, mathAsText } from "./latex.ts";
import { addNote, type Note, type NotesStore } from "./memory.ts";
import { TUTOR_SYSTEM_PROMPT } from "./prompt.ts";
import { findAbout, type MeaningSearch } from "./search.ts";

export interface AskOptions {
  where?: Where;
  work?: Work;
  /** His strength per concept now (karta's standings fit as they are). */
  mastery?: Mastery;
  signal?: AbortSignal;
  /** What the tutor cannot see this time (context.ts ContextInput.unavailable). */
  unavailable?: readonly string[];
  /** With a streaming model: each piece of the first answer's text as it arrives, for progress only. */
  onDelta?: (text: string) => void;
}

/** One question and its answer, as kept. */
export interface TutorTurn {
  at: number;
  question: string;
  where?: Where;
  blocks: TutorBlock[];
  problemId: string | null;
  hintLevel: HintLevel;
  gaveAnswer: boolean;
  /** True when he was on a problem and asked plainly for the solution: the turn the answer was unlocked. */
  askedForSolution: boolean;
}

/** The whole state of a conversation: small JSON, saved and resumed as it is. */
export interface TutorState {
  format: "lara-tutor-session";
  version: 1;
  learner: string;
  /** The latest turns, oldest first. */
  turns: TutorTurn[];
  /** Highest hint level given per problem id. */
  hints: Record<string, number>;
}

export interface TutorReply {
  blocks: TutorBlock[];
  hintLevel: HintLevel;
  gaveAnswer: boolean;
  /** True when the reply holds an unsure block. */
  unsure: boolean;
  /** Model calls this answer took: 1, or more with repairs. */
  calls: number;
  /** What was sent back once to be fixed. */
  repaired: ("shape" | "rules" | "math" | "spoiler")[];
  notesAdded: Note[];
  contextTokens: number;
}

export type TutorEvent = { type: "block"; block: TutorBlock } | { type: "done"; reply: TutorReply };

export type TranscriptEntry =
  | { role: "learner"; at: number; text: string; where?: Where }
  | { role: "tutor"; at: number; blocks: TutorBlock[] };

export interface TutorDeps {
  model: Model;
  graph: Graph;
  /** The learner's id: lower-case letters, digits and hyphens. */
  learner: string;
  now: () => number;
  /** Where notes about him live; without it remember blocks are shown but not kept. */
  notes?: NotesStore;
  /** Search by meaning for free questions; words alone without it. */
  meaning?: MeaningSearch;
  /** Most tokens of graph context per question. Default 1500. */
  budget?: number;
  count?: (text: string) => number;
  /** Earlier turns sent with a question. Default 4. */
  turnsSent?: number;
  /** Turns kept in the state. Default 20. */
  turnsKept?: number;
  maxOutputTokens?: number;
}

export interface Tutor {
  ask(question: string, options?: AskOptions): Promise<TutorReply>;
  /** The same answer, block by block, then the whole reply. The model call itself is whole. */
  stream(question: string, options?: AskOptions): AsyncGenerator<TutorEvent>;
  state(): TutorState;
  transcript(): TranscriptEntry[];
}

export function newTutorState(learner: string): TutorState {
  return { format: "lara-tutor-session", version: 1, learner, turns: [], hints: {} };
}

const FIX_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["fixes"],
  properties: {
    fixes: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["index", "latex"], properties: { index: { type: "integer" }, latex: { type: "string" } } },
    },
  },
};

/** A tutor for one learner. Questions are answered one at a time, in the order asked. */
export function createTutor(deps: TutorDeps, resumed?: TutorState): Tutor {
  let state: TutorState = resumed ?? newTutorState(deps.learner);
  if (state.learner !== deps.learner) throw new Error("the saved session belongs to another learner");
  let queue: Promise<unknown> = Promise.resolve();
  const conceptIds = new Set(deps.graph.concepts.map((c) => c.id));
  const sourceIds = new Set(deps.graph.sources.map((s) => s.id));

  const pointerProblems = (blocks: readonly TutorBlock[]): string[] =>
    blocks.flatMap((b, i) => {
      const unknown = (id: string | undefined) => id !== undefined && !conceptIds.has(id);
      if ((b.kind === "concept" && unknown(b.conceptId)) || ((b.kind === "next" || b.kind === "remember") && unknown(b.conceptId)))
        return [`$.blocks[${i}]: concept ${b.kind === "concept" ? b.conceptId : b.conceptId ?? ""} is not in the map`];
      if (b.kind === "section" && !sourceIds.has(b.source)) return [`$.blocks[${i}]: source ${b.source} is not in the map`];
      return [];
    });

  /** Pointers the map does not hold cannot be followed: a concept pointer keeps only its words, a section pointer goes. */
  const dropBadPointers = (blocks: readonly TutorBlock[]): TutorBlock[] =>
    blocks.flatMap((b): TutorBlock[] => {
      if (b.kind === "concept" && !conceptIds.has(b.conceptId)) return b.text !== undefined ? [{ kind: "text", text: b.text }] : [];
      if ((b.kind === "next" || b.kind === "remember") && b.conceptId !== undefined && !conceptIds.has(b.conceptId)) {
        const { conceptId: _gone, ...rest } = b;
        return [rest];
      }
      if (b.kind === "section" && !sourceIds.has(b.source)) return [];
      return [b];
    });

  // The earlier turns sent are those asked at the same place, so a talk about one problem does not leak into another.
  const history = (where: Where | undefined): Message[] =>
    state.turns.filter((t) => placeKey(t.where) === placeKey(where)).slice(-(deps.turnsSent ?? 4)).flatMap((t): Message[] => [
      { role: "user", parts: [{ type: "text", text: t.question }] },
      { role: "assistant", parts: [{ type: "text", text: t.blocks.map((b) => `[${b.kind}] ${blockText(b)}`).join("\n") }] },
    ]);

  async function answer(question: string, options: AskOptions): Promise<TutorReply> {
    const where = options.where;
    // A note that holds a problem is worked like a course problem: its hints climb per note, the answer only when asked plainly.
    const problemId = where?.kind === "problem" ? where.problemId : where?.kind === "note" && problemLike(where.text) ? placeKey(where) : null;
    const rules = turnRules({ problemId, given: problemId === null ? 0 : (state.hints[problemId] ?? 0), question });
    const notes = deps.notes !== undefined ? await deps.notes.read(deps.learner) : undefined;
    // What the question is about is searched in what he is looking at too: "How do I solve this?" names nothing alone.
    const seen = where?.kind === "note" ? where.text : where?.kind === "region" ? (where.text ?? "") : "";
    const related = await findAbout(deps.graph, (seen.slice(0, 1200) + "\n" + question).trim(), {
      ...(deps.meaning !== undefined ? { meaning: deps.meaning } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
    const ctx = buildContext(deps.graph, {
      rules, related,
      ...(where !== undefined ? { where } : {}),
      ...(options.work !== undefined ? { work: options.work } : {}),
      ...(options.mastery !== undefined ? { mastery: options.mastery } : {}),
      ...(notes !== undefined ? { notes: notes.notes } : {}),
      ...(deps.budget !== undefined ? { budget: deps.budget } : {}),
      ...(deps.count !== undefined ? { count: deps.count } : {}),
      ...(options.unavailable !== undefined ? { unavailable: options.unavailable } : {}),
    });
    const values = answerValues(ctx.problem);
    const messages: Message[] = [...history(where), { role: "user", parts: [{ type: "text", text: `${ctx.text}\n\nQuestion: ${question}` }] }];
    const send = (msgs: Message[], schema: JsonSchema, tag: string) =>
      deps.model.complete({
        system: TUTOR_SYSTEM_PROMPT, messages: msgs, json: { schema, name: tag === "tutor-math-fix" ? "math_fix" : "tutor_reply" }, tag,
        ...(deps.maxOutputTokens !== undefined ? { maxOutputTokens: deps.maxOutputTokens } : {}),
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
        ...(options.onDelta !== undefined && tag === "tutor" ? { onDelta: options.onDelta } : {}),
      });

    let calls = 1;
    const repaired: TutorReply["repaired"] = [];
    // While he works a problem without asking plainly, the schema itself holds the reply to hints and pointers.
    const isLocked = locked(rules);
    const schema = isLocked ? lockedReplySchema(rules.maxHint) : REPLY_SCHEMA;
    const first = await send(messages, schema, "tutor");
    let parsed = parseReply(jsonOf(first));
    const faults = (p: typeof parsed) => ({ shape: [...p.problems, ...pointerProblems(p.blocks)], rules: ruleProblems(p.blocks, rules, values) });
    let found = faults(parsed);
    if (found.shape.length + found.rules.length > 0) {
      repaired.push(found.shape.length > 0 ? "shape" : "rules");
      if (found.shape.length > 0 && found.rules.length > 0) repaired.push("rules");
      const fix = [...found.shape, ...found.rules].map((p) => `- ${p}`).join("\n");
      try {
        calls++;
        const again = await send(
          [...messages, { role: "assistant", parts: [{ type: "text", text: first.text }] }, { role: "user", parts: [{ type: "text", text: `Your reply broke these rules:\n${fix}\nSend the whole reply again, fixed.` }] }],
          schema, "tutor-repair",
        );
        const second = parseReply(jsonOf(again));
        if (second.blocks.length > 0) parsed = second;
      } catch (e) {
        if (!isModelError(e) || e.kind === "aborted") throw e;
      }
      found = faults(parsed);
    }
    let blocks = enforce(dropBadPointers(parsed.blocks), rules, values);
    const spoiler = isLocked ? solutionShape(blocks) : null;
    if (spoiler !== null) {
      // The reply has the shape of a worked solution: it is held back, and the next allowed hint is asked for once.
      repaired.push("spoiler");
      const level = Math.max(1, rules.maxHint) as 1 | 2 | 3;
      let hint: TutorBlock | undefined;
      try {
        calls++;
        const only = await send(
          [...messages, { role: "user", parts: [{ type: "text", text: `Your reply worked the problem out (${spoiler}), and he did not ask for the solution. Send only one hint block of level ${level}, at most ${LOCKED_CAPS.hint[level]} characters, that does not solve it.` }] }],
          schema, "tutor-hint-only",
        );
        const again = enforce(dropBadPointers(parseReply(jsonOf(only)).blocks), rules, values).filter((b) => b.kind === "hint");
        if (again.length === 1 && solutionShape(again) === null) hint = again[0];
      } catch (e) {
        if (!isModelError(e) || e.kind === "aborted") throw e;
      }
      blocks = [{ kind: "text", text: SPOILER_HELD }, hint ?? { kind: "text", text: NEXT_HINT_LINE }];
    }
    if (blocks.length === 0) blocks = [{ kind: "unsure", text: "I could not form a clear answer this time. Please ask again, perhaps in other words." }];

    const bad = badMath(blocks);
    if (bad.length > 0) {
      repaired.push("math");
      const list = bad.map((i) => `${i}: ${(blocks[i] as { latex: string }).latex}`).join("\n");
      try {
        calls++;
        const fixed = await send(
          [{ role: "user", parts: [{ type: "text", text: `These LaTeX strings do not parse. Give each one fixed, by its index, meaning the same:\n${list}` }] }],
          FIX_SCHEMA, "tutor-math-fix",
        );
        const fixes = (jsonOf(fixed) as { fixes?: { index: number; latex: string }[] } | undefined)?.fixes ?? [];
        blocks = blocks.map((b, i) => {
          const f = fixes.find((x) => x.index === i);
          return b.kind === "math" && bad.includes(i) && f !== undefined && typeof f.latex === "string" && latexParses(f.latex) ? { ...b, latex: f.latex } : b;
        });
      } catch (e) {
        if (!isModelError(e) || e.kind === "aborted") throw e;
      }
      blocks = mathAsText(blocks);
    }

    const notesAdded: Note[] = [];
    if (deps.notes !== undefined && notes !== undefined && blocks.some((b) => b.kind === "remember")) {
      let book = notes;
      blocks = blocks.map((b) => {
        if (b.kind !== "remember") return b;
        const r = addNote(book, { kind: b.note, text: b.text, at: deps.now(), by: "tutor", ...(b.conceptId !== undefined ? { conceptId: b.conceptId } : {}) });
        if (!r.ok || r.note === undefined) return b;
        book = r.notes;
        notesAdded.push(r.note);
        return { ...b, noteId: r.note.id };
      });
      if (notesAdded.length > 0) await deps.notes.write(book);
    }

    const hintLevel = hintLevelOf(blocks);
    const gaveAnswer = blocks.some((b) => b.kind === "answer");
    const askedForSolution = problemId !== null && rules.answerAllowed;
    const turn: TutorTurn = { at: deps.now(), question, blocks, problemId, hintLevel, gaveAnswer, askedForSolution, ...(where !== undefined ? { where } : {}) };
    const hints = { ...state.hints };
    if (problemId !== null) hints[problemId] = Math.max(hints[problemId] ?? 0, gaveAnswer ? 3 : hintLevel);
    state = { ...state, turns: [...state.turns, turn].slice(-(deps.turnsKept ?? 20)), hints };
    return { blocks, hintLevel, gaveAnswer, unsure: blocks.some((b) => b.kind === "unsure"), calls, repaired, notesAdded, contextTokens: ctx.tokens };
  }

  const tutor: Tutor = {
    ask(question, options = {}) {
      const run = queue.then(() => answer(question, options));
      queue = run.catch(() => undefined);
      return run;
    },
    async *stream(question, options = {}) {
      const reply = await tutor.ask(question, options);
      for (const block of reply.blocks) yield { type: "block", block };
      yield { type: "done", reply };
    },
    state: () => state,
    transcript: () => transcript(state),
  };
  return tutor;
}

/** The conversation as a page renders it: his question, then the tutor's blocks, turn by turn. */
export function transcript(state: TutorState): TranscriptEntry[] {
  return state.turns.flatMap((t): TranscriptEntry[] => [
    { role: "learner", at: t.at, text: t.question, ...(t.where !== undefined ? { where: t.where } : {}) },
    { role: "tutor", at: t.at, blocks: t.blocks },
  ]);
}

/** Reads a saved state, refusing what is not a session of this learner. */
export function parseTutorState(value: unknown, learner: string): { ok: true; state: TutorState } | { ok: false; error: string } {
  const v = value as Partial<TutorState> | null;
  if (typeof v !== "object" || v === null || v.format !== "lara-tutor-session" || v.version !== 1) return { ok: false, error: "not a tutor session" };
  if (v.learner !== learner) return { ok: false, error: "the session belongs to another learner" };
  if (!Array.isArray(v.turns) || typeof v.hints !== "object" || v.hints === null) return { ok: false, error: "the session is damaged" };
  for (const t of v.turns as unknown[]) {
    const x = t as Partial<TutorTurn> | null;
    const good =
      typeof x === "object" && x !== null && typeof x.at === "number" && typeof x.question === "string" && Array.isArray(x.blocks) &&
      x.blocks.every((b) => typeof b === "object" && b !== null && (BLOCK_KINDS as readonly string[]).includes((b as { kind: string }).kind));
    if (!good) return { ok: false, error: "a turn in the session is damaged" };
  }
  // A turn saved before askedForSolution was kept is read as not asked.
  const turns = (v.turns as TutorTurn[]).map((t) => ({ ...t, askedForSolution: t.askedForSolution === true }));
  return { ok: true, state: { ...(v as TutorState), turns } };
}

/** The reply's JSON: checked structured output, or JSON in the text (fences allowed). */
function jsonOf(response: Response): unknown {
  if (response.json !== undefined) return response.json;
  const text = response.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
