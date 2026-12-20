import type {Batch, Counts, Diff, Edge, Gap, RecordRow, Snapshot, Source} from '../../shared/contracts'

// Bounded, allowlisted projections for the Rovo agent. Only fields explicitly
// listed here ever leave the backend, so stored internals and private document
// bodies cannot reach the model.

export type SourceCoverage = {
  jira: 'live' | 'unavailable' | 'unknown'
  confluence: 'live' | 'partial' | 'unavailable' | 'unknown'
  asOf: 'current'
  note?: string
}

export function stateSummary(counts: Counts) {
  const state = (value: Counts['C']) => ({
    total: value.shipped + value.warehouse + value.unknown,
    shipped: value.shipped,
    warehouse: value.warehouse,
    unknown: value.unknown,
  })
  return {
    confirmed: state(counts.C),
    potential: state(counts.U),
    excluded: state(counts.X),
    precautionary: {
      total: total(counts.C) + total(counts.U),
      shipped: counts.C.shipped + counts.U.shipped,
      warehouse: counts.C.warehouse + counts.U.warehouse,
      unknown: counts.C.unknown + counts.U.unknown,
    },
    registered: total(counts.C) + total(counts.U) + total(counts.X),
  }
}

export function projectScope(snapshot: Snapshot, headRevision: number, coverage: SourceCoverage) {
  const versions = Object.entries(snapshot.sourceVersions)
  const batches = snapshot.batches
  const gaps = snapshot.gaps
  return {
    investigation: {
      investigationId: snapshot.investigationId,
      revision: snapshot.revision,
      parent: snapshot.parent,
      isCurrent: snapshot.revision === headRevision,
      headRevision,
      lot: {
        supplierId: snapshot.lot.supplierId,
        partId: snapshot.lot.partId,
        lotId: snapshot.lot.lotId,
        datasetVersion: snapshot.lot.datasetVersion,
      },
      datasetVersion: snapshot.lot.datasetVersion,
      ruleVersion: snapshot.ruleVersion,
      at: snapshot.at,
      reviewerRecorded: snapshot.reviewerId !== null,
      reason: snapshot.reason,
    },
    exposure: stateSummary(snapshot.counts),
    // Only batches with confirmed or potential exposure are "affected"; a
    // fully excluded batch is listed separately by identity.
    affectedBatches: batches
      .filter((batch) => total(batch.counts.C) + total(batch.counts.U) > 0)
      .slice(0, 25)
      .map(batchSummary),
    affectedBatchesTruncated:
      batches.filter((batch) => total(batch.counts.C) + total(batch.counts.U) > 0).length > 25,
    excludedBatchIds: batches
      .filter((batch) => total(batch.counts.C) + total(batch.counts.U) === 0)
      .map((batch) => batch.batchId)
      .slice(0, 25),
    rankedGaps: gaps.slice(0, 10).map(gapSummary),
    rankedGapsTruncated: gaps.length > 10,
    recordedSourceVersions: versions.slice(0, 50).map(([id, version]) => ({id, version})),
    recordedSourceVersionsTruncated: versions.length > 50,
    sourceCoverage: coverage,
  }
}

export function projectBatchTrace(
  batchId: string,
  batch: Batch | undefined,
  evidence: {edges: Edge[]; sources: Source[]; reasons: string[]; candidates: RecordRow[]}
) {
  const edges = summarizeEdges(evidence.edges)
  const sources = evidence.sources
  const candidates = evidence.candidates
  return {
    batchId,
    batch: batch
      ? {
          exposure: stateSummary(batch.counts),
          destinations: batch.destinations.slice(0, 20).map((item) => ({
            eventId: item.id,
            destinationId: item.destinationId,
            state: item.state,
            location: item.location,
            units: item.units,
          })),
          destinationsTruncated: batch.destinations.length > 20,
        }
      : null,
    physicalProvenance: edges.slice(0, 20),
    physicalProvenanceTruncated: edges.length > 20,
    sources: sources.slice(0, 20).map(sourceSummary),
    sourcesTruncated: sources.length > 20,
    reasonCodes: evidence.reasons.slice(0, 30),
    reasonCodesTruncated: evidence.reasons.length > 30,
    candidates: candidates.slice(0, 10).map(candidateSummary),
    candidatesTruncated: candidates.length > 10,
    distinctions: {
      liveSources: sources.filter((source) => source.mode === 'live').length,
      fixtureSources: sources.filter((source) => source.mode === 'fixture').length,
      verifiedSources: sources.filter((source) => source.status === 'verified').length,
      provisionalSources: sources.filter((source) => source.status === 'provisional').length,
      disputedEdges: evidence.edges.filter((edge) => edge.disputed).length,
    },
    approvalNote:
      'An approved deviation or change order may permit a substitute lot. It is contextual evidence and does not verify that the substitute lot was installed.',
  }
}

export function projectOutcomes(
  snapshot: Snapshot,
  gap: Gap,
  results: readonly {outcomeId: string; diff: Diff}[]
) {
  return {
    investigation: {
      investigationId: snapshot.investigationId,
      revision: snapshot.revision,
      datasetVersion: snapshot.lot.datasetVersion,
    },
    gap: gapSummary(gap),
    baseline: {counts: snapshot.counts, summary: stateSummary(snapshot.counts)},
    outcomes: results.slice(0, 3).map(({outcomeId, diff}) => ({
      outcomeId,
      simulation: true,
      before: diff.before,
      after: diff.after,
      beforeSummary: stateSummary(diff.before),
      afterSummary: stateSummary(diff.after),
      changedUnits: diff.changedIds.length,
      changedUnitRange:
        diff.changedIds.length > 0
          ? [diff.changedIds[0], diff.changedIds[diff.changedIds.length - 1]]
          : [],
      precautionaryScopeDelta: precautionary(diff.after) - precautionary(diff.before),
      shippedDelta: inScopeLocation(diff.after, 'shipped') - inScopeLocation(diff.before, 'shipped'),
      warehouseDelta:
        inScopeLocation(diff.after, 'warehouse') - inScopeLocation(diff.before, 'warehouse'),
    })),
    outcomesTruncated: results.length > 3,
    disclaimer:
      'Hypothetical simulation only. Nothing is saved and no exposure classification, revision or Jira record is changed. A simulation is not evidence.',
  }
}

function batchSummary(batch: Batch) {
  return {
    batchId: batch.batchId,
    confirmed: total(batch.counts.C),
    potential: total(batch.counts.U),
    excluded: total(batch.counts.X),
    shipped: batch.counts.C.shipped + batch.counts.U.shipped + batch.counts.X.shipped,
    warehouse: batch.counts.C.warehouse + batch.counts.U.warehouse + batch.counts.X.warehouse,
    unknown: batch.counts.C.unknown + batch.counts.U.unknown + batch.counts.X.unknown,
    units: total(batch.counts.C) + total(batch.counts.U) + total(batch.counts.X),
  }
}

function gapSummary(gap: Gap) {
  return {
    gapId: gap.gapId,
    batchId: gap.batchId,
    question: gap.question,
    team: gap.team,
    required: gap.required,
    impact: gap.impact,
    shipped: gap.shipped,
    options: gap.options.slice(0, 8),
    optionsTruncated: gap.options.length > 8,
  }
}

function sourceSummary(source: Source) {
  return {
    id: source.id,
    sourceId: source.sourceId,
    kind: source.kind,
    mode: source.mode,
    version: source.version,
    status: source.status,
    partId: source.partId,
    lotId: source.lotId ?? null,
    // Account identifiers are not needed by the agent; only that an approval
    // was recorded, and when, is projected.
    approval: source.approval ? {recorded: true, at: source.approval.at} : null,
    effective: source.effective ?? null,
    claim: source.claim.slice(0, 500),
    url: safeHttpUrl(source.url),
  }
}

function candidateSummary(row: RecordRow) {
  return {
    id: row.id,
    assemblyId: row.assemblyId,
    supplierId: row.supplierId,
    partId: row.partId,
    lotId: row.lotId,
    position: row.position,
    verification: row.verification,
    range: [row.first, row.last],
    supersedesId: row.supersedesId ?? null,
  }
}

function summarizeEdges(edges: readonly Edge[]) {
  const groups = new Map<
    string,
    {from: string; recordId: string; disputed: boolean; units: string[]}
  >()
  for (const edge of edges) {
    const key = [edge.from, edge.sourceId, edge.disputed].join('\u0000')
    const group = groups.get(key) ?? {
      from: edge.from,
      recordId: edge.sourceId,
      disputed: edge.disputed,
      units: [],
    }
    const unit = parseNode(edge.to).values[0]
    if (unit && /^U\d+$/.test(unit)) group.units.push(unit)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => {
      const units = [...new Set(group.units)].sort(
        (left, right) => Number(left.slice(1)) - Number(right.slice(1))
      )
      return {
        from: nodeLabel(group.from),
        recordId: group.recordId,
        disputed: group.disputed,
        unitCount: units.length,
        unitRange: units.length > 0 ? [units[0], units[units.length - 1]] : [],
      }
    })
    .sort(
      (left, right) =>
        left.from.localeCompare(right.from) || left.recordId.localeCompare(right.recordId)
    )
}

function parseNode(node: string): {kind: string; values: string[]} {
  const separator = node.indexOf(':')
  if (separator < 0) return {kind: node, values: []}
  const kind = node.slice(0, separator)
  try {
    const parsed = JSON.parse(node.slice(separator + 1))
    return {kind, values: Array.isArray(parsed) ? parsed.map(String) : [String(parsed)]}
  } catch {
    return {kind, values: []}
  }
}

function nodeLabel(node: string): string {
  const {kind, values} = parseNode(node)
  return `${kind}: ${values.join(' / ')}`
}

function total(counts: Counts['C']): number {
  return counts.shipped + counts.warehouse + counts.unknown
}

function precautionary(counts: Counts): number {
  return total(counts.C) + total(counts.U)
}

function inScopeLocation(counts: Counts, location: keyof Counts['C']): number {
  return counts.C[location] + counts.U[location]
}

function safeHttpUrl(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.username || url.password) return null
    return url.toString()
  } catch {
    return null
  }
}
