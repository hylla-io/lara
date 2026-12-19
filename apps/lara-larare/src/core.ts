/**
 * The part of lara-larare a browser page can load: the tutor (its prompt, context, rules and
 * session), notes kept in memory, and the explainer maker. Left out: the notes on disk
 * (memory-file.ts) and the model maker (model.ts), which reach Node, Bun or a program.
 */
export { BLOCK_KINDS, type BlockKind, blockText, NOTE_KINDS, type NoteKind, type ParsedReply, parseReply, REPLY_SCHEMA, type TutorBlock } from "./blocks.ts";
export { TUTOR_SYSTEM_LINES, TUTOR_SYSTEM_PROMPT } from "./prompt.ts";
export { type HintLevel, hintLevelOf, locked, turnRules, type TurnRules } from "./hints.ts";
export { type BuiltContext, buildContext, type ContextInput, estimateTokens, placeKey, type Where, type Work } from "./context.ts";
export { conceptsByWords } from "./search.ts";
export { addNote, emptyNotes, memoryNotesStore, type Note, type Notes, type NotesStore, parseNotes } from "./memory.ts";
export {
  type AskOptions, createTutor, newTutorState, parseTutorState, transcript, type TranscriptEntry, type Tutor, type TutorDeps, type TutorReply, type TutorState, type TutorTurn,
} from "./session.ts";
export {
  askForExplainer, checkAgainstCourse, EXPLAINER_MAX_OUTPUT_TOKENS, EXPLAINER_SCHEMA, EXPLAINER_SYSTEM_LINES, explainerContext, explainerSystem, joinKnownIdeas, type MakeOutcome,
} from "./explainer.ts";
