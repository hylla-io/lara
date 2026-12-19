export { BLOCK_KINDS, type BlockKind, blockText, NOTE_KINDS, type NoteKind, type ParsedReply, parseReply, REPLY_SCHEMA, type TutorBlock } from "./blocks.ts";
export { TUTOR_SYSTEM_LINES, TUTOR_SYSTEM_PROMPT } from "./prompt.ts";
export {
  answerValues, asksForAnswer, enforce, HINT_RULES, type HintLevel, hintLevelOf, LOCKED_CAPS, LOCKED_KINDS, locked, lockedReplySchema, NEXT_HINT_LINE,
  ruleProblems, solutionShape, SPOILER_HELD, type TurnRules, turnRules,
} from "./hints.ts";
export { badMath, latexParses, mathAsText } from "./latex.ts";
export {
  type BuiltContext, buildContext, placeKey, type ContextInput, type ContextPart, estimateTokens, type Fitted, fitBudget, flatten, type Mastery,
  type Where, type Work,
} from "./context.ts";
export { conceptsByWords, findAbout, type MeaningSearch } from "./search.ts";
export {
  addNote, deleteNote, editNote, emptyNotes, fileNotesStore, MAX_NOTE_CHARS, MAX_NOTES, memoryNotesStore, type Note, type Notes, type NotesFiles,
  notesPath, type NotesResult, type NotesStore, parseNotes,
} from "./memory.ts";
export { type TutorChoice, tutorChoice, tutorModel, type TutorModelOptions } from "./model.ts";
export {
  type AskOptions, createTutor, newTutorState, parseTutorState, transcript, type TranscriptEntry, type Tutor, type TutorDeps, type TutorEvent,
  type TutorReply, type TutorState, type TutorTurn,
} from "./session.ts";
