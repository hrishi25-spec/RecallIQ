import type {Dataset, Diff, Lot, RecordRow} from '../shared/contracts.ts'
import {
  classifyPrepared,
  prepare,
  type ClassifyOptions,
  type PreparedDataset,
} from './classify.ts'
import {EngineError} from './errors.ts'
import type {Classification, GapModel, UnitId} from './types.ts'

export type Simulation = Diff & {simulation: true}

export type SimulationOptions = ClassifyOptions

export type OutcomeSimulation = {
  diff: Simulation
  after: Classification
}

function unitNumber(id: UnitId): number {
  return Number(id.slice(1))
}

function sortUnitIds(ids: Iterable<UnitId>): UnitId[] {
  return [...new Set(ids)].sort((left, right) => unitNumber(left) - unitNumber(right))
}

// The caller may locate a gap, but only subjectId is trusted. Every other gap
// field, including options and unit scope, is recomputed from the pinned
// baseline revision.
function canonicalGap(baseline: Classification, gap: GapModel): GapModel {
  if (!gap || typeof gap.subjectId !== 'string' || !gap.subjectId) {
    throw new EngineError('INVALID_INPUT')
  }
  const matches = baseline.gaps.filter((item) => item.subjectId === gap.subjectId)
  if (matches.length !== 1) throw new EngineError('INVALID_INPUT')
  return matches[0]
}

function candidateRow(dataset: Dataset, candidateId: string): RecordRow {
  const row = dataset.candidates.find((candidate) => candidate.id === candidateId)
  if (!row) throw new EngineError('INVALID_INPUT')
  return row
}

export function admissibleCandidatesFrom(
  dataset: Dataset,
  baseline: Classification,
  gap: GapModel
): RecordRow[] {
  const canonical = canonicalGap(baseline, gap)
  return canonical.options.map((id) => candidateRow(dataset, id))
}

export function admissibleCandidates(
  dataset: Dataset,
  query: Lot,
  gap: GapModel,
  options: SimulationOptions = {}
): RecordRow[] {
  const prepared = prepare(dataset)
  const baseline = classifyPrepared(prepared, query, options)
  return admissibleCandidatesFrom(dataset, baseline, gap)
}

export function assertWhitelistedCandidate(
  dataset: Dataset,
  query: Lot,
  gap: GapModel,
  candidateId: string,
  options: SimulationOptions = {}
): RecordRow {
  const row = admissibleCandidates(dataset, query, gap, options).find(
    (candidate) => candidate.id === candidateId
  )
  if (!row) throw new EngineError('INVALID_INPUT')
  return row
}

// Simulation of one explicit outcome against an already verified baseline.
// The baseline must come from this engine for the same pinned dataset and
// overlay; it is never accepted from an untrusted caller.
export function simulateOutcome(
  prepared: PreparedDataset,
  baseline: Classification,
  gap: GapModel,
  outcomeId: string,
  options: SimulationOptions = {}
): OutcomeSimulation {
  const canonical = canonicalGap(baseline, gap)
  if (!canonical.options.includes(outcomeId)) throw new EngineError('INVALID_INPUT')
  candidateRow(prepared.dataset, outcomeId)

  const active = [...new Set(options.activeRecordIds ?? [])].sort()
  const after = classifyPrepared(prepared, baseline.query, {
    ...options,
    activeRecordIds: [...active, outcomeId].sort(),
  })
  const changedIds = sortUnitIds(
    [...baseline.units.keys()].filter(
      (id) => baseline.units.get(id)?.state !== after.units.get(id)?.state
    )
  )
  return {
    diff: {
      before: baseline.counts,
      after: after.counts,
      changedIds,
      simulation: true,
    },
    after,
  }
}

export function simulatePrepared(
  prepared: PreparedDataset,
  query: Lot,
  gap: GapModel,
  outcomeId: string,
  options: SimulationOptions = {}
): Simulation {
  const baseline = classifyPrepared(prepared, query, options)
  return simulateOutcome(prepared, baseline, gap, outcomeId, options).diff
}

export function simulate(
  dataset: Dataset,
  query: Lot,
  gap: GapModel,
  outcomeId: string,
  options: SimulationOptions = {}
): Simulation {
  return simulatePrepared(prepare(dataset), query, gap, outcomeId, options)
}
