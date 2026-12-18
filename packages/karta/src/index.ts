export * from "./types.ts";
export { licenceAllowsRedistribution, problemLicence, sourceMayShare } from "./licence.ts";
export { DEFAULT_LIMITS, type Limits, wordCount } from "./limits.ts";
export { assertGraph, type CheckOptions, checkGraph, GraphFaults } from "./check.ts";
export { parseGraph, readGraph, toJson } from "./json.ts";
export {
  frontier, type Neighbour, type NeighbourOptions, neighbours, prerequisites, type StudyOrderOptions, studyOrder, subgraphForSources,
} from "./ops.ts";
export { allocateIds, baseId, type IdRequest, normaliseTitle, shortHash, sourceId } from "./ids.ts";
export { canonicalIds, foldEdges, joinSameAs, merge, type SameAsPair, union, unmerge } from "./merge.ts";
export {
  type ConceptVector, cosine, nameSimilarity, type ProposeOptions, proposeSameAs, type SameAsCandidate, searchByVector,
  type VectorHit, type VectorSearchOptions,
} from "./similarity.ts";
export {
  type Credit, type CreditPolicy, creditFlow, DEFAULT_CREDIT_POLICY, type FsrsLike, fsrsScheduler, type Grade, type ItemState,
  masteredSet, type ReviewEvent, reviewEvents, type Scheduler, type SimpleSchedulerOptions, simpleScheduler,
} from "./mastery.ts";
export { gradeAnswer, type Verdict } from "./answer.ts";
export {
  type ConceptRef, type ExplainedPrerequisite, explain, type Explanation, type OtherBook, type SourceSpans, type Unlock,
} from "./explain.ts";
export {
  type ConceptEstimate, DEFAULT_PLACEMENT_POLICY, type Placement, placement, type PlacementPolicy, type ProbeAnswer,
} from "./placement.ts";
export {
  DEFAULT_PLAN_COSTS, plan, type PlanCosts, type PlanDay, type PlanInput, type PlanItem, type PlanReviews, type StudyPlan,
} from "./plan.ts";
