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
