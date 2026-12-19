import type {
  API,
  Dataset,
  Diff,
  Edge,
  Gap,
  Lot,
  RecordRow,
  Snapshot,
  Source,
} from '../shared/contracts.ts'
import {classifyPrepared, prepare, RULE_VERSION, type PreparedDataset} from './classify.ts'
import {EngineError, StaleRevisionError} from './errors.ts'
import {buildGraph, explainUnit} from './graph.ts'
import {rankGapsPrepared, type Ranking} from './rank.ts'
import {simulatePrepared, type Simulation} from './simulate.ts'
import {
  applyVerifiedEvidence,
  countsFromUnitStates,
  createRevisionSnapshot,
  validateRevisionSnapshot,
  validateRevisionSources,
  validateRevisionSummaries,
  type DecodedUnitState,
  type RevisionMeta,
  type RevisionSnapshot,
  type VerifiedEvidenceRequest,
  type VerifiedEvidenceResult,
} from './snapshot.ts'
import type {Classification, GapModel} from './types.ts'

export type SnapshotMeta = Pick<
  RevisionMeta,
  'investigationId' | 'revision' | 'parent' | 'at' | 'reviewerId' | 'reason'
>

export type TrustedCommitContext = {reviewerId: string; at: string}

const STATES = ['C', 'U', 'X'] as const
const LOCATIONS = ['shipped', 'warehouse', 'unknown'] as const

function toWireGap(
  gap: GapModel,
  impact: number | null,
  shipped: number | null
): Gap {
  return {
    gapId: gap.gapId,
    batchId: gap.batchId,
    question: gap.question,
    team: gap.team,
    required: gap.required,
    impact,
    shipped,
    options: [...gap.options],
  }
}

export function projectRanking(ranking: Ranking): Gap[] {
  return [
    ...ranking.ranked.map((gap) => toWireGap(gap, gap.impact, gap.shipped)),
    ...ranking.unmodelled.map((gap) => toWireGap(gap, null, null)),
  ]
}

function sameStrings(left: readonly unknown[], right: readonly string[]): boolean {
  if (
    left.length !== right.length ||
    new Set(left).size !== left.length ||
    left.some((value) => typeof value !== 'string')
  ) {
    return false
  }
  const expected = new Set(right)
  return left.every((value) => expected.has(value as string))
}

function projectGapFields(
  revision: RevisionSnapshot,
  units: ReadonlyMap<string, DecodedUnitState>,
  gaps?: readonly Gap[]
): Gap[] {
  if (gaps === undefined) {
    return revision.gaps.map((gap) => toWireGap(gap, null, null))
  }
  if (!Array.isArray(gaps) || gaps.length !== revision.gaps.length) {
    throw new EngineError('INVALID_INPUT')
  }
  const saved = new Map(revision.gaps.map((gap) => [gap.gapId, gap] as const))
  const seen = new Set<string>()
  return gaps.map((raw) => {
    const value = raw as Gap & Record<string, unknown>
    if (!value || typeof value !== 'object' || typeof value.gapId !== 'string') {
      throw new EngineError('INVALID_INPUT')
    }
    const canonical = saved.get(value.gapId)
    if (!canonical || seen.has(value.gapId)) throw new EngineError('INVALID_INPUT')
    seen.add(value.gapId)
    if (
      value.batchId !== canonical.batchId ||
      value.question !== canonical.question ||
      value.team !== canonical.team ||
      value.required !== canonical.required ||
      !Array.isArray(value.options) ||
      !sameStrings(value.options, canonical.options) ||
      ('subjectId' in value && value.subjectId !== canonical.subjectId) ||
      ('position' in value && value.position !== canonical.position) ||
      ('unitIds' in value &&
        (!Array.isArray(value.unitIds) || !sameStrings(value.unitIds, canonical.unitIds)))
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    const impact = value.impact ?? null
    const shipped = value.shipped ?? null
    const applicableShipped = canonical.unitIds.filter(
      (id) => units.get(id)?.location === 'shipped'
    ).length
    // These are consistency bounds, not independent authentication of the
    // supplied ranking numbers.
    if (
      (impact !== null && (!Number.isSafeInteger(impact) || impact < 0)) ||
      (shipped !== null && (!Number.isSafeInteger(shipped) || shipped < 0)) ||
      (impact === null) !== (shipped === null) ||
      (impact !== null && impact > canonical.unitIds.length) ||
      (impact !== null && impact > revision.expectedUnits) ||
      (shipped !== null && impact !== null && shipped > impact) ||
      (shipped !== null && shipped > applicableShipped) ||
      (impact !== null && shipped !== null && impact - shipped > canonical.unitIds.length - applicableShipped) ||
      (canonical.options.length === 0 && impact !== null)
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    return toWireGap(canonical, impact, shipped)
  })
}

function assertRevisionContext(revision: RevisionSnapshot): void {
  if (
    !revision ||
    !Number.isSafeInteger(revision.revision) ||
    revision.revision < 1 ||
    (revision.revision === 1 ? revision.parent !== null : revision.parent !== revision.revision - 1) ||
    revision.ruleVersion !== RULE_VERSION ||
    typeof revision.investigationId !== 'string' ||
    !revision.investigationId ||
    typeof revision.at !== 'string' ||
    !revision.at ||
    typeof revision.reason !== 'string' ||
    !revision.reason ||
    (revision.revision > 1 && !revision.reviewerId)
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  if (
    !revision.lot ||
    typeof revision.lot.supplierId !== 'string' ||
    !revision.lot.supplierId ||
    typeof revision.lot.partId !== 'string' ||
    !revision.lot.partId ||
    typeof revision.lot.lotId !== 'string' ||
    !revision.lot.lotId ||
    revision.lot.datasetVersion !== revision.datasetVersion
  ) {
    throw new EngineError('INVALID_INPUT')
  }
}

export function projectRevisionSnapshot(
  revision: RevisionSnapshot,
  gaps?: readonly Gap[]
): Snapshot {
  const units = validateRevisionSnapshot(revision)
  return {
    investigationId: revision.investigationId,
    revision: revision.revision,
    lot: {...revision.lot},
    parent: revision.parent,
    ruleVersion: revision.ruleVersion,
    at: revision.at,
    reviewerId: revision.reviewerId,
    reason: revision.reason,
    sourceVersions: {...revision.sourceVersions},
    counts: structuredClone(revision.counts),
    batches: [...structuredClone(revision.batches)] as Snapshot['batches'],
    gaps: projectGapFields(revision, units, gaps),
  }
}

export function investigateRevision(revision: RevisionSnapshot, gaps?: readonly Gap[]): Snapshot {
  return projectRevisionSnapshot(revision, gaps)
}

// Physical evidence versions are always pinned; contextual sources keep the
// legacy part-matched, non-candidate preview semantics. A wider contextual
// policy remains a platform decision.
export function investigationSourceVersions(
  dataset: Dataset,
  lot: Lot
): Record<string, string> {
  const candidateIds = new Set(dataset.candidates.map((candidate) => candidate.id))
  return Object.fromEntries(
    dataset.sources
      .filter(
        (source) =>
          source.kind === 'physical' ||
          (source.partId === lot.partId && !candidateIds.has(source.id))
      )
      .map((source) => [source.id, source.version] as const)
      .sort(([left], [right]) => left.localeCompare(right))
  )
}

export function investigate(dataset: Dataset, lot: Lot, meta: SnapshotMeta): Snapshot {
  const prepared = prepare(dataset)
  const classification = classifyPrepared(prepared, lot)
  const ranking = rankGapsPrepared(prepared, lot)
  const revision = createRevisionSnapshot(dataset, classification, {
    ...meta,
    sourceVersions: investigationSourceVersions(dataset, classification.query),
  })
  return projectRevisionSnapshot(revision, projectRanking(ranking))
}

function classificationForRevision(
  dataset: Dataset,
  revision: RevisionSnapshot
): {prepared: PreparedDataset; classification: Classification} {
  assertRevisionContext(revision)
  if (dataset.version !== revision.datasetVersion) throw new EngineError('INVALID_INPUT')
  const saved = validateRevisionSnapshot(revision)
  validateRevisionSources(dataset, revision)
  const prepared = prepare(dataset)
  const classification = classifyPrepared(prepared, revision.lot, {
    activeRecordIds: revision.overlay,
  })
  if (saved.size !== classification.units.size) throw new EngineError('INVALID_INPUT')
  for (const [id, unit] of classification.units) {
    const recorded = saved.get(id)
    if (
      !recorded ||
      recorded.batchId !== unit.batchId ||
      recorded.state !== unit.state ||
      recorded.location !== unit.location
    ) {
      throw new EngineError('INVALID_INPUT')
    }
  }
  const recordedCounts = countsFromUnitStates(saved)
  for (const state of STATES) {
    for (const location of LOCATIONS) {
      if (
        recordedCounts[state][location] !== revision.counts[state][location] ||
        recordedCounts[state][location] !== classification.counts[state][location]
      ) {
        throw new EngineError('INVALID_INPUT')
      }
    }
  }
  validateRevisionSummaries(revision, classification)
  return {prepared, classification}
}

function checkRef(revision: RevisionSnapshot, ref: {investigationId: string; revision: number}): void {
  if (!ref || ref.investigationId !== revision.investigationId) {
    throw new EngineError('INVALID_INPUT')
  }
  if (ref.revision !== revision.revision) throw new StaleRevisionError()
}

export function explain(
  dataset: Dataset,
  revision: RevisionSnapshot,
  request: API['explain'][0]
): API['explain'][1] {
  checkRef(revision, request?.ref)
  if (!request || typeof request.batchId !== 'string' || !request.batchId) {
    throw new EngineError('INVALID_INPUT')
  }
  const {prepared, classification} = classificationForRevision(dataset, revision)
  if (!classification.batches.some((batch) => batch.batchId === request.batchId)) {
    throw new EngineError('INVALID_INPUT')
  }
  const graph = revision.overlay.length
    ? buildGraph(dataset, prepared.population, {activeRecordIds: revision.overlay})
    : prepared.graph
  const edges = new Map<string, Edge>()
  const sources = new Map<string, Source>()
  const reasons = new Set<string>()
  const candidates = new Map<string, RecordRow>()
  const batchUnits = [...classification.units.values()].filter(
    (unit) => unit.batchId === request.batchId
  )

  for (const unit of batchUnits) {
    for (const reason of unit.reasons) reasons.add(reason)
    const explanation = explainUnit(graph, dataset, prepared.population.get(unit.unitId)!, {
      activeRecordIds: revision.overlay,
    })
    const activeSources = new Set(explanation.activeSourceIds)
    for (const id of explanation.historicalSourceIds) reasons.add(`HISTORICAL:${id}`)
    for (const source of explanation.sources) {
      if (activeSources.has(source.id)) sources.set(source.id, structuredClone(source))
    }
    for (const path of explanation.backward.paths) {
      for (const edge of path.edges) {
        for (const sourceId of edge.sourceIds) {
          if (!activeSources.has(sourceId)) continue
          const projected: Edge = {
            from: edge.from,
            to: edge.to,
            sourceId,
            disputed: edge.disputed,
          }
          edges.set(
            [projected.from, projected.to, projected.sourceId, projected.disputed].join('\u0000'),
            projected
          )
        }
      }
    }
  }

  for (const gap of classification.gaps) {
    const unitIds = new Set(gap.unitIds)
    if (!batchUnits.some((unit) => unitIds.has(unit.unitId))) continue
    for (const option of gap.options) {
      const row = dataset.candidates.find((candidate) => candidate.id === option)
      if (row) candidates.set(row.id, structuredClone(row))
    }
  }

  const candidateLots = new Set(
    [...candidates.values()].map((candidate) => candidate.lotId.trim())
  )
  for (const unit of batchUnits) {
    const activeLots = new Set(
      unit.positions.map((position) => position.lotId).filter((id): id is string => id !== null)
    )
    for (const source of dataset.sources) {
      if (source.kind === 'physical' || source.partId !== unit.partId) continue
      const lot = source.lotId?.trim()
      if (lot === undefined || activeLots.has(lot) || candidateLots.has(lot)) {
        sources.set(source.id, structuredClone(source))
      }
    }
  }

  return {
    edges: [...edges.values()].sort(
      (left, right) =>
        left.from.localeCompare(right.from) ||
        left.to.localeCompare(right.to) ||
        left.sourceId.localeCompare(right.sourceId) ||
        Number(left.disputed) - Number(right.disputed)
    ),
    sources: [...sources.values()].sort((left, right) => left.id.localeCompare(right.id)),
    reasons: [...reasons].sort(),
    candidates: [...candidates.values()].sort((left, right) => left.id.localeCompare(right.id)),
  }
}

export function simulateRevision(
  dataset: Dataset,
  revision: RevisionSnapshot,
  request: API['simulate'][0]
): Simulation {
  checkRef(revision, request?.ref)
  if (
    !request ||
    typeof request.gapId !== 'string' ||
    !request.gapId ||
    typeof request.outcomeId !== 'string' ||
    !request.outcomeId
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  const {prepared, classification} = classificationForRevision(dataset, revision)
  const matches = classification.gaps.filter((gap) => gap.gapId === request.gapId)
  if (matches.length !== 1) throw new EngineError('INVALID_INPUT')
  return simulatePrepared(prepared, revision.lot, matches[0], request.outcomeId, {
    activeRecordIds: revision.overlay,
  })
}

function cloneDiff(diff: Diff): Diff {
  return {
    before: structuredClone(diff.before),
    after: structuredClone(diff.after),
    changedIds: [...diff.changedIds],
  }
}

export function projectVerifiedTransition(
  result: VerifiedEvidenceResult
): API['commitEvidence'][1] {
  return {
    snapshot: projectRevisionSnapshot(result.snapshot),
    diff: cloneDiff(result.diff),
  }
}

export function verifiedEvidenceRequest(
  dataset: Dataset,
  revision: RevisionSnapshot,
  input: API['commitEvidence'][0],
  trusted: TrustedCommitContext
): VerifiedEvidenceRequest {
  if (!input || input.investigationId !== revision.investigationId) {
    throw new EngineError('INVALID_INPUT')
  }
  if (input.expectedRevision !== revision.revision) throw new StaleRevisionError()
  if (input.confirmed !== true) throw new EngineError('INVALID_INPUT')
  if (
    typeof input.recordId !== 'string' ||
    !input.recordId ||
    typeof input.reason !== 'string' ||
    !trusted ||
    typeof trusted.reviewerId !== 'string' ||
    !trusted.reviewerId ||
    typeof trusted.at !== 'string' ||
    !trusted.at
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  const {classification} = classificationForRevision(dataset, revision)
  const matches = classification.gaps.filter((gap) => gap.options.includes(input.recordId))
  if (matches.length !== 1) throw new EngineError('INVALID_INPUT')
  return {
    investigationId: revision.investigationId,
    expectedRevision: revision.revision,
    subjectId: matches[0].subjectId,
    candidateId: input.recordId,
    reason: input.reason,
    confirmed: true,
    reviewerId: trusted.reviewerId,
    at: trusted.at,
  }
}

export function commitEvidence(
  dataset: Dataset,
  revision: RevisionSnapshot,
  input: API['commitEvidence'][0],
  trusted: TrustedCommitContext
): API['commitEvidence'][1] {
  const request = verifiedEvidenceRequest(dataset, revision, input, trusted)
  return projectVerifiedTransition(applyVerifiedEvidence(dataset, revision, request))
}

export function projectHistory(
  revisions: readonly RevisionSnapshot[],
  request: API['history'][0],
  dataset?: Dataset
): API['history'][1] {
  if (!request || typeof request.investigationId !== 'string' || !request.investigationId) {
    throw new EngineError('INVALID_INPUT')
  }
  if (revisions.some((revision) => revision.investigationId !== request.investigationId)) {
    throw new EngineError('INVALID_INPUT')
  }
  const seen = new Set<number>()
  for (const revision of revisions) {
    if (seen.has(revision.revision)) throw new EngineError('INVALID_INPUT')
    seen.add(revision.revision)
    // Dataset-backed history gets canonical verification. Without a pinned
    // dataset only structural validation is possible and is never presented
    // as canonical integrity.
    if (dataset) classificationForRevision(dataset, revision)
  }
  if (request.revision !== undefined) {
    const one = revisions.find((revision) => revision.revision === request.revision)
    if (!one) throw new EngineError('INVALID_INPUT')
    return {revisions: [projectRevisionSnapshot(one)]}
  }
  return {
    revisions: [...revisions]
      .sort((left, right) => right.revision - left.revision)
      .map((revision) => projectRevisionSnapshot(revision)),
  }
}
