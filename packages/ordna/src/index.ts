/** ordna: an agent acts on a notebook page. The page it sees, what it may do, apply and undo, the model contract, tidy by rule. */
export { type ApplyOptions, type ApplyResult, apply, fingerprint, groupOf, type InverseResult, inverse, labelBox, movedStroke, shapeBox, undoGroupOf } from "./apply.ts";
export { cluster, type ClusterOptions, DEFAULT_CLUSTER, groupId, type InkGroup, inkGroups, joinGap } from "./cluster.ts";
export {
  DEFAULT_BUDGET,
  DEFAULT_TEXT_CAP,
  type Digest,
  type DigestInk,
  type DigestNeat,
  type DigestOptions,
  type DigestPortal,
  type DigestSection,
  type DigestText,
  digest,
  digestText,
  type Picture,
} from "./digest.ts";
export {
  EXISTING_KINDS,
  type Intent,
  KIND_AGENT_TURN,
  KIND_NEAT_REMOVE,
  KIND_NEAT_SET,
  NEW_KINDS,
  type OutEntry,
  projectView,
  type TurnRecord,
  type UndoPlan,
  type UndoStep,
} from "./entries.ts";
export { type Pt, type Rect } from "./geometry.ts";
export {
  type ContentPart,
  extractJson,
  fromToolCalls,
  HISTORY_CAP,
  type HistoryTurn,
  MAX_PROBLEMS_SENT,
  MAX_REPAIR_ROUNDS,
  type Message,
  nextStep,
  parse,
  type Parsed,
  type PromptOptions,
  repairMessage,
  replySchema,
  responseFormat,
  SCHEMA_NAME,
  systemPrompt,
  type ToolCall,
  type ToolDefinition,
  toolDefinitions,
  userMessage,
} from "./model.ts";
export { type Infer, type Problem, type Spec, toJsonSchema } from "./spec.ts";
export { recognise, type RuleOptions, type RuleTidy, tidyByRule, tidyStrokes } from "./tidy.ts";
export { allowedBounds, type Checked, type Context, contextOf, pageBounds, validateReply } from "./validate.ts";
export {
  type Action,
  ACTION_NAMES,
  type ActionName,
  type ActionOf,
  type Cost,
  type Label,
  LIMITS,
  parseRef,
  REF_KINDS,
  type RefKind,
  type Reply,
  type Shape,
  type Turn,
  TURN_ID,
} from "./vocabulary.ts";
export type { NeatLabel, NeatLayer, NeatShape, NeatShow, PageView, PortalIn, RegionIn, ResultIn, StrokeIn, TurnState } from "./view.ts";
