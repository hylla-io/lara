/**
 * paj/explain: an explainer scene kit for a mathematics course. Each maker takes plain data and returns a scene
 * with timing, one narration sentence per slot and colours by role; sequence joins scenes; a JSON spec lets an
 * agent write an explainer and edit it by scene id. Reached today through @hylla-io/paj/math.
 */
export { ExplainError, badString, MAX_NUMBER } from "./check.ts";
export type { ExplainIssue, Schema } from "./check.ts";
export { formula } from "./expr.ts";
export type { Env, Formula } from "./expr.ts";
export { COMPACT_LAYOUT, EXPLAIN_ROLES, fitView, laidOut, layoutOf, plane, themeOf, THEME_NAMES, WIDE_LAYOUT, withSaidWords } from "./kit.ts";
export type { ExplainOptions, ExplainRole, ExplainScene, Frame, FrameKind, Layout, Plane, Slot, SlotNarration } from "./kit.ts";
export { deltaFor, makeDerivative, makeEpsilonDelta, makeLimit, makeRiemann } from "./calculus.ts";
export type { DerivativeData, EpsilonDeltaData, LimitData, RiemannData } from "./calculus.ts";
export { intervalTex, makeNumberLine } from "./line.ts";
export type { IntervalData, NumberLineData } from "./line.ts";
export { makeUnitCircle } from "./trig.ts";
export type { UnitCircleData } from "./trig.ts";
export { eigen2, makeMatrix, makeVectors } from "./linear.ts";
export type { Eigen, Matrix2, MatrixData, VectorsData } from "./linear.ts";
export { makeSlopeField, solve } from "./ode.ts";
export type { SlopeFieldData } from "./ode.ts";
export { makeProof } from "./proof.ts";
export type { ProofData, ProofStep } from "./proof.ts";
export { groupOf, makeCayleyTable, makeSymmetries } from "./group.ts";
export type { CayleyData, Group, SymmetriesData, SymmetryAction } from "./group.ts";
export { sequence } from "./sequence.ts";
export type { SequenceOptions, SequenceScene, Transition } from "./sequence.ts";
export { type BuildOptions, buildSpec, describeMakers, editSpec, MAKER_NAMES, MAKERS, parseSpec, SPEC_LIMITS, validateSpec } from "./spec.ts";
export type { ExplainSpec, MakerEntry, MakerName, SceneSpec, SpecEdit, SpecResult } from "./spec.ts";
export { derivativeSpec, explainDemoScenes, explainDemoSpecs, matrixSpec, sineSpec } from "./demos.ts";
