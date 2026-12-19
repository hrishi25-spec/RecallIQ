import type {Batch, Counts, Gap, Location, Lot, State} from '../shared/contracts.ts'

export type UnitId = string

export type Unit = {
  unitId: UnitId
  batchId: string
  assemblyId: string
  plant: string
  partId: string
  builtAt: string
  requiredPositions: readonly string[]
}

export type ReasonCode =
  | 'TARGET_VERIFIED'
  | 'TARGET_PROVISIONAL'
  | 'MISSING_POSITION'
  | 'MISSING_PROVENANCE'
  | 'UNVERIFIED_ALTERNATE'
  | 'INCOMPLETE_ALTERNATE'
  | 'CONFLICTING_PROVENANCE'
  | 'INVALID_SUPERSESSION'
  | 'CYCLE'
  | 'INCOMPLETE_TRAVERSAL'
  | 'LOCATION_CONFLICT'
  | 'LOCATION_UNKNOWN'

export type PositionFinding = {
  position: string
  kind: 'target' | 'alternate' | 'unresolved'
  lotId: string | null
  activeRecordIds: readonly string[]
  supersededRecordIds: readonly string[]
  sourceIds: readonly string[]
  reasons: readonly ReasonCode[]
  conflicts: readonly string[]
}

export type UnitClassification = {
  unitId: UnitId
  batchId: string
  assemblyId: string
  partId: string
  requiredPositions: readonly string[]
  state: State
  location: Location
  destinationId: string | null
  eventId: string | null
  positions: readonly PositionFinding[]
  reasons: readonly ReasonCode[]
  conflicts: readonly string[]
}

// Options are the explicit admissible outcomes for this gap. Impact is added
// by the ranking phase; an unmodelled gap keeps a null impact on the wire.
// gapId is revision-local display identity. subjectId is the stable identity of
// the unresolved evidence subject and scope; downstream cross-revision
// references must use subjectId, never reuse gapId across revisions.
export type GapModel = Pick<
  Gap,
  'gapId' | 'batchId' | 'question' | 'team' | 'required' | 'options'
> & {
  subjectId: string
  position: string
  unitIds: readonly UnitId[]
}

export type Classification = {
  ruleVersion: string
  query: Lot
  counts: Counts
  units: ReadonlyMap<UnitId, UnitClassification>
  batches: readonly Batch[]
  gaps: readonly GapModel[]
}
