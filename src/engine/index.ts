export {EngineError, StaleRevisionError, type EngineFailure} from './errors'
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
} from './graph'
export {expandPopulation, unitId} from './population'
export {
  classify,
  classifyPrepared,
  partitionLocation,
  prepare,
  RULE_VERSION,
  type ClassifyOptions,
  type PreparedDataset,
} from './classify'
export {
  admissibleCandidates,
  assertWhitelistedCandidate,
  simulate,
  simulatePrepared,
  type Simulation,
  type SimulationOptions,
} from './simulate'
export {
  rankGaps,
  rankGapsPrepared,
  type Ranking,
  type RankedGap,
  type UnmodelledGap,
} from './rank'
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
} from './snapshot'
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
} from './investigate'
export {
  evidenceStatus,
  linkedPhysicalSources,
  resolveActiveRows,
  validateDataset,
  validateQuery,
  type ActiveResolution,
} from './validate'
export type {
  Classification,
  GapModel,
  PositionFinding,
  ReasonCode,
  Unit,
  UnitClassification,
  UnitId,
} from './types'
