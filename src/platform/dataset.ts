import type {Dataset, Source} from '../shared/contracts'
import {EngineError} from '../engine/errors'
import {fixture} from '../engine/fixture'
import {expandPopulation} from '../engine/population'
import {validateDataset} from '../engine/validate'
import type {DataRecord} from './schemas'
import {datasetDigestOf, StoreError} from './store'

// Rebuilds the full synthetic physical dataset from its durable compact record.
// The stored record carries ranges and source versions only; source definitions
// (claims, status, approval metadata) come from the pinned fixture v1 and are
// accepted only where the stored identity and version agree exactly. Nothing is
// ever substituted for a missing or mismatched stored value.
export function hydrateDataset(
  data: DataRecord,
  pinnedSources: readonly Source[] = fixture().sources
): Dataset {
  if (data.fixtureVersion !== data.datasetVersion) throw new StoreError('INTEGRITY')
  if (datasetDigestOf(data) !== data.datasetDigest) throw new StoreError('INTEGRITY')
  const pinned = fixture()
  if (pinned.version !== data.datasetVersion || pinned.expected !== data.expectedUnits) {
    throw new StoreError('INTEGRITY')
  }

  const dataset: Dataset = {
    version: data.datasetVersion,
    expected: data.expectedUnits,
    register: structuredClone(data.ranges.register),
    events: structuredClone(data.ranges.events),
    records: structuredClone(data.ranges.records),
    candidates: structuredClone(data.ranges.candidates),
    sources: hydrateSources(pinnedSources, data.sourceVersions),
  }

  try {
    validateDataset(dataset, expandPopulation(dataset))
  } catch (error) {
    if (error instanceof EngineError) throw new StoreError('INTEGRITY')
    throw error
  }
  assertPhysicalIdentities(dataset)
  return dataset
}

function hydrateSources(
  pinned: readonly Source[],
  versions: Readonly<Record<string, string>>
): Source[] {
  const byId = new Map<string, Source>()
  for (const source of pinned) {
    if (byId.has(source.id)) throw new StoreError('INTEGRITY')
    byId.set(source.id, source)
  }
  const stored = Object.keys(versions)
  if (stored.length !== byId.size) throw new StoreError('INTEGRITY')
  for (const id of stored) if (!byId.has(id)) throw new StoreError('INTEGRITY')
  return pinned.map((source) => {
    if (versions[source.id] !== source.version) throw new StoreError('INTEGRITY')
    return structuredClone(source)
  })
}

// One physical subject cannot carry two different part/lot identities, and a
// consumption row without any physical source would silently downgrade to
// unverified, so both directions are checked.
function assertPhysicalIdentities(dataset: Dataset): void {
  const rows = new Map(
    [...dataset.records, ...dataset.candidates].map((row) => [row.id, row] as const)
  )
  const bySubject = new Map<string, {partId: string; lotId: string}>()
  for (const source of dataset.sources) {
    if (source.kind !== 'physical') continue
    const row = rows.get(source.sourceId) ?? rows.get(source.id)
    if (!row || row.partId !== source.partId || row.lotId.trim() !== (source.lotId ?? '').trim()) {
      throw new StoreError('INTEGRITY')
    }
    const identity = {partId: source.partId, lotId: source.lotId ?? ''}
    const existing = bySubject.get(source.sourceId)
    if (existing && (existing.partId !== identity.partId || existing.lotId !== identity.lotId)) {
      throw new StoreError('INTEGRITY')
    }
    bySubject.set(source.sourceId, identity)
  }
  for (const row of rows.values()) {
    if (
      !dataset.sources.some(
        (source) => source.kind === 'physical' && (source.sourceId === row.id || source.id === row.id)
      )
    ) {
      throw new StoreError('INTEGRITY')
    }
  }
}
