export {EngineError, StaleRevisionError, type EngineFailure} from './errors.ts'
export {
  assemblyNode,
  buildGraph,
  explainUnit,
  lotNode,
  trace,
  unitNode,
  type GraphEdge,
  type NodeId,
  type NodeKind,
  type PhysicalGraph,
  type Trace,
  type TraceOptions,
  type UnitExplanation,
} from './graph.ts'
export {expandPopulation, unitId} from './population.ts'
export {
  classify,
  classifyPrepared,
  partitionLocation,
  prepare,
  RULE_VERSION,
  type ClassifyOptions,
  type PreparedDataset,
} from './classify.ts'
export {
  admissibleCandidates,
  assertWhitelistedCandidate,
  simulate,
  simulatePrepared,
  type Simulation,
  type SimulationOptions,
} from './simulate.ts'
export {
  rankGaps,
  rankGapsPrepared,
  type Ranking,
  type RankedGap,
  type UnmodelledGap,
} from './rank.ts'
export {
  applyVerifiedEvidence,
  countsFromUnitStates,
  createRevisionSnapshot,
  decodeUnitStates,
  diffRevisions,
  encodeUnitStates,
  locationChangedIds,
  sourceVersionsOf,
  validateRevisionSnapshot,
  validateRevisionSources,
  validateRevisionSummaries,
  type CompactUnitState,
  type DecodedUnitState,
  type RevisionMeta,
  type RevisionSnapshot,
  type VerifiedEvidenceRequest,
  type VerifiedEvidenceResult,
} from './snapshot.ts'
export {
  commitEvidence,
  explain,
  investigationSourceVersions,
  investigate,
  investigateRevision,
  projectHistory,
  projectRanking,
  projectRevisionSnapshot,
  projectVerifiedTransition,
  simulateRevision,
  verifiedEvidenceRequest,
  type SnapshotMeta,
  type TrustedCommitContext,
} from './investigate.ts'
export {
  evidenceStatus,
  linkedPhysicalSources,
  resolveActiveRows,
  validateDataset,
  validateQuery,
  type ActiveResolution,
} from './validate.ts'
export type {
  Classification,
  GapModel,
  PositionFinding,
  ReasonCode,
  Unit,
  UnitClassification,
  UnitId,
} from './types.ts'
