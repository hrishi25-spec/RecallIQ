import type {Dataset, Lot, State} from '../shared/contracts.ts'
import {
  classifyPrepared,
  prepare,
  type ClassifyOptions,
  type PreparedDataset,
} from './classify.ts'
import {simulateOutcome} from './simulate.ts'
import type {GapModel, UnitId} from './types.ts'

export type RankedGap = GapModel & {
  impact: number
  shipped: number
  outcomes: readonly {outcomeId: string; changedIds: readonly UnitId[]}[]
}

export type UnmodelledGap = GapModel & {impact: null; shipped: null}

export type Ranking = {
  ranked: RankedGap[]
  unmodelled: UnmodelledGap[]
}

function gapNumber(id: string): number | null {
  const match = /(\d+)$/.exec(id)
  return match ? Number(match[1]) : null
}

function compareGapIds(left: string, right: string): number {
  const a = gapNumber(left)
  const b = gapNumber(right)
  if (a !== null && b !== null && a !== b) return a - b
  return left.localeCompare(right)
}

// F11 holds the saved revision fixed. For each gap, every explicit admissible
// outcome is simulated independently; the baseline is never added as an
// outcome. A unit counts once when it has more than one state across outcomes.
// A single-outcome gap therefore has impact 0 by definition. Gaps with no
// admissible outcome stay separate with null impact and null shipped values.
// Outcomes are processed one at a time: only per-unit state sets and changed
// IDs are retained, never every complete after-classification.
export function rankGapsPrepared(
  prepared: PreparedDataset,
  query: Lot,
  options: ClassifyOptions = {}
): Ranking {
  const baseline = classifyPrepared(prepared, query, options)
  const ranked: RankedGap[] = []
  const unmodelled: UnmodelledGap[] = []

  for (const gap of baseline.gaps) {
    if (gap.options.length === 0) {
      unmodelled.push({...gap, impact: null, shipped: null})
      continue
    }
    const states = new Map<UnitId, Set<State>>()
    for (const id of baseline.units.keys()) states.set(id, new Set<State>())
    const outcomeSummaries: {outcomeId: string; changedIds: readonly UnitId[]}[] = []
    for (const outcomeId of gap.options) {
      const {diff, after} = simulateOutcome(prepared, baseline, gap, outcomeId, options)
      for (const [id, set] of states) {
        const state = after.units.get(id)?.state
        if (state) set.add(state)
      }
      outcomeSummaries.push({outcomeId, changedIds: diff.changedIds})
    }
    const impacted = [...states.entries()]
      .filter(([, set]) => set.size > 1)
      .map(([id]) => id)
    ranked.push({
      ...gap,
      impact: impacted.length,
      shipped: impacted.filter((id) => baseline.units.get(id)?.location === 'shipped').length,
      outcomes: outcomeSummaries,
    })
  }

  ranked.sort(
    (left, right) =>
      right.impact - left.impact ||
      right.shipped - left.shipped ||
      compareGapIds(left.gapId, right.gapId)
  )
  unmodelled.sort((left, right) => compareGapIds(left.gapId, right.gapId))
  return {ranked, unmodelled}
}

export function rankGaps(
  dataset: Dataset,
  query: Lot,
  options: ClassifyOptions = {}
): Ranking {
  return rankGapsPrepared(prepare(dataset), query, options)
}
