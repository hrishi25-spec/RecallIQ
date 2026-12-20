import type {Batch, Counts, Gap, Snapshot} from '../../../../src/shared/contracts'
import {filterBatches, formatNumber, STATE_LABEL, stateTotal, STATES} from '../model'
import type {BatchFilter, ExposureFilter, LocationFilter} from '../types'
import {DistributionBar, EmptyState, ScopeHero, StateBadge} from './common'

export function OverviewView({
  snapshot,
  selectedBatch,
  onSelectBatch,
  selectedGap,
  onSelectGap,
  filter,
  onFilter,
  onOpenScope,
  onPreviewEvidence,
  onPreviewContainment,
  onExploreTrace,
  onAskRovo,
  onExplainGap,
  writesDisabled,
  canCreate,
  registered,
}: {
  snapshot: Snapshot
  selectedBatch: string | null
  onSelectBatch: (id: string) => void
  selectedGap: string | null
  onSelectGap: (id: string) => void
  filter: BatchFilter
  onFilter: (filter: BatchFilter) => void
  onOpenScope: (gapId: string) => void
  onPreviewEvidence: (gapId: string) => void
  onPreviewContainment: (batchId: string) => void
  onExploreTrace: (batchId: string) => void
  onAskRovo: () => void
  onExplainGap: (gapId: string, batchId: string) => void
  writesDisabled: boolean
  canCreate: boolean
  registered: number
}) {
  // The Snapshot contract carries canonical batch projections only. A
  // simulated aggregate is never combined with canonical batch rows here;
  // hypothetical results live in ScopeLab.
  const shown = snapshot.counts
  const batch = snapshot.batches.find((item) => item.batchId === selectedBatch) ?? null
  return (
    <div className="tr-layout">
      <div className="tr-stack">
        <ScopeHero
          label="Precautionary scope"
          counts={shown}
          registered={registered}
          revision={snapshot.revision}
          simulation={false}
        />
        <div className="tr-card">
          <DistributionBar counts={shown} registered={registered} />
        </div>
        <BatchTable
          batches={snapshot.batches}
          counts={shown}
          selected={selectedBatch}
          onSelect={onSelectBatch}
          filter={filter}
          onFilter={onFilter}
        />
      </div>
      <div className="tr-stack">
        <BatchDetail
          batch={batch}
          onExploreTrace={onExploreTrace}
          onPreviewContainment={onPreviewContainment}
          writesDisabled={writesDisabled}
          canCreate={canCreate}
        />
        <EvidenceNavigator
          gaps={snapshot.gaps}
          selectedGap={selectedGap}
          onSelectGap={onSelectGap}
          onOpenScope={onOpenScope}
          onPreviewEvidence={onPreviewEvidence}
          onAskRovo={onAskRovo}
          onExplainGap={onExplainGap}
          writesDisabled={writesDisabled}
          canCreate={canCreate}
        />
      </div>
    </div>
  )
}

function BatchTable({
  batches,
  counts,
  selected,
  onSelect,
  filter,
  onFilter,
}: {
  batches: Batch[]
  counts: Counts
  selected: string | null
  onSelect: (id: string) => void
  filter: BatchFilter
  onFilter: (filter: BatchFilter) => void
}) {
  const rows = filterBatches(batches, filter)
  const filteredUnits = rows.reduce((sum, batch) => sum + total(batch.counts), 0)
  return (
    <section className="tr-card" aria-labelledby="batch-table-title">
      <div className="tr-table-top">
        <div>
          <h2 id="batch-table-title">Finished batches</h2>
          <small>
            {rows.length} of {batches.length} batches · {formatNumber(filteredUnits)} units shown ·{' '}
            {formatNumber(total(counts))} registered in this result
          </small>
        </div>
        <div className="tr-filter-row">
          <label className="tr-visually-hidden" htmlFor="batch-query">
            Filter batches by identifier
          </label>
          <input
            id="batch-query"
            placeholder="Batch or assembly"
            value={filter.query}
            onChange={(event) => onFilter({...filter, query: event.target.value})}
          />
          <label className="tr-visually-hidden" htmlFor="exposure-filter">
            Filter exposure
          </label>
          <select
            id="exposure-filter"
            value={filter.exposure}
            onChange={(event) => onFilter({...filter, exposure: event.target.value as ExposureFilter})}
          >
            <option value="all">All exposure</option>
            <option value="C">Confirmed</option>
            <option value="U">Potential</option>
            <option value="X">Excluded</option>
          </select>
          <label className="tr-visually-hidden" htmlFor="location-filter">
            Filter location
          </label>
          <select
            id="location-filter"
            value={filter.location}
            onChange={(event) => onFilter({...filter, location: event.target.value as LocationFilter})}
          >
            <option value="all">All locations</option>
            <option value="shipped">Shipped</option>
            <option value="warehouse">Warehouse</option>
            <option value="unknown">Unknown</option>
          </select>
        </div>
      </div>
      <div className="tr-table-scroll">
        <table>
          <caption className="tr-visually-hidden">Finished batches with exposure and location totals</caption>
          <thead>
            <tr>
              <th scope="col">Batch / assembly</th>
              <th scope="col">Exposure</th>
              <th scope="col" className="tr-num">Shipped</th>
              <th scope="col" className="tr-num">Warehouse</th>
              <th scope="col" className="tr-num">Unknown</th>
              <th scope="col" className="tr-num">Units</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((batch) => (
              <tr key={batch.batchId} className={batch.batchId === selected ? 'is-active' : undefined}>
                <td>
                  <button type="button" onClick={() => onSelect(batch.batchId)} aria-pressed={batch.batchId === selected}>
                    {batch.batchId}
                  </button>
                  <small>{formatNumber(stateTotal(batch.counts, 'C') + stateTotal(batch.counts, 'U'))} in precautionary scope</small>
                </td>
                <td>
                  <div className="tr-badge-stack">
                    {STATES.filter((state) => stateTotal(batch.counts, state) > 0).map((state) => (
                      <StateBadge key={state} state={state} />
                    ))}
                  </div>
                </td>
                <td className="tr-num">{formatNumber(batch.counts.C.shipped + batch.counts.U.shipped + batch.counts.X.shipped)}</td>
                <td className="tr-num">{formatNumber(batch.counts.C.warehouse + batch.counts.U.warehouse + batch.counts.X.warehouse)}</td>
                <td className="tr-num">{formatNumber(batch.counts.C.unknown + batch.counts.U.unknown + batch.counts.X.unknown)}</td>
                <td className="tr-num">
                  <b>{formatNumber(total(batch.counts))}</b>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <EmptyState title="No batches match these filters.">Clear a filter to see the full distribution.</EmptyState>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <div className="tr-table-foot">
        <span>Selected {selected ?? 'none'}</span>
        <span className="tr-muted">Exposure applies only to the investigated lot.</span>
      </div>
    </section>
  )
}

function BatchDetail({
  batch,
  onExploreTrace,
  onPreviewContainment,
  writesDisabled,
  canCreate,
}: {
  batch: Batch | null
  onExploreTrace: (id: string) => void
  onPreviewContainment: (id: string) => void
  writesDisabled: boolean
  canCreate: boolean
}) {
  if (!batch) {
    return (
      <section className="tr-card tr-card--pad">
        <EmptyState title="No batch selected.">Select a finished batch to inspect its destinations.</EmptyState>
      </section>
    )
  }
  const confirmed = stateTotal(batch.counts, 'C')
  const potential = stateTotal(batch.counts, 'U')
  return (
    <section className="tr-card tr-card--pad tr-side" aria-labelledby="batch-detail-title">
      <div className="tr-row tr-row--between">
        <div className="tr-gap-title">Selected batch</div>
        <span className="tr-mono">{batch.batchId}</span>
      </div>
      <h2 id="batch-detail-title">Batch {batch.batchId}</h2>
      <div className="tr-badge-stack tr-mt">
        {STATES.filter((state) => stateTotal(batch.counts, state) > 0).map((state) => (
          <StateBadge key={state} state={state} />
        ))}
      </div>
      <div className="tr-split">
        <div>
          <small>Confirmed</small>
          <strong>{formatNumber(confirmed)}</strong>
        </div>
        <div>
          <small>Potential</small>
          <strong>{formatNumber(potential)}</strong>
        </div>
      </div>
      <h3>Destinations</h3>
      <ul className="tr-plain-list">
        {batch.destinations.map((destination) => (
          <li key={`${destination.id}-${destination.destinationId}-${destination.state}-${destination.location}`}>
            <span>
              {destination.destinationId} · <span className="tr-mono">{destination.id}</span>
            </span>
            <b>
              {formatNumber(destination.units)} · {STATE_LABEL[destination.state]}/{destination.location}
            </b>
          </li>
        ))}
      </ul>
      <button type="button" className="tr-button tr-button--primary tr-button--wide" onClick={() => onExploreTrace(batch.batchId)}>
        Explore trace →
      </button>
      <button
        type="button"
        className="tr-button tr-button--wide"
        onClick={() => onPreviewContainment(batch.batchId)}
        disabled={writesDisabled || !canCreate || confirmed + potential === 0}
      >
        Preview containment review
      </button>
      {!canCreate ? (
        <small>You need Create issues permission in the configured Jira project.</small>
      ) : null}
    </section>
  )
}

function EvidenceNavigator({
  gaps,
  selectedGap,
  onSelectGap,
  onOpenScope,
  onPreviewEvidence,
  onAskRovo,
  onExplainGap,
  writesDisabled,
  canCreate,
}: {
  gaps: Gap[]
  selectedGap: string | null
  onSelectGap: (id: string) => void
  onOpenScope: (id: string) => void
  onPreviewEvidence: (id: string) => void
  onAskRovo: () => void
  onExplainGap: (gapId: string, batchId: string) => void
  writesDisabled: boolean
  canCreate: boolean
}) {
  if (gaps.length === 0) {
    return (
      <section className="tr-card tr-card--pad tr-side">
        <div className="tr-gap-title">Evidence Navigator</div>
        <EmptyState title="No unresolved evidence gaps.">
          Every unit in this revision has a resolved classification. Absence of exposure to this lot does not certify
          overall product safety.
        </EmptyState>
      </section>
    )
  }
  return (
    <section className="tr-card tr-card--pad tr-side" aria-labelledby="navigator-title">
      <div className="tr-row tr-row--between">
        <div className="tr-gap-title" id="navigator-title">
          Evidence Navigator
        </div>
        <span className="tr-rank">{gaps.length} ranked</span>
      </div>
      <div className="tr-gap-list">
        {gaps.map((gap, index) => {
          const selected = gap.gapId === selectedGap
          return (
            <article key={gap.gapId} className={`tr-gap${selected ? ' is-selected' : ''}`}>
              <div className="tr-row tr-row--between">
                <span className="tr-rank">{gap.gapId}</span>
                <span className="tr-mono">{gap.batchId}</span>
              </div>
              <h3>{gap.question}</h3>
              <div className="tr-attention">
                <div className="tr-row tr-row--between">
                  <b>{gap.impact === null ? 'Impact not modelled' : `${formatNumber(gap.impact)} units`}</b>
                  <span className="tr-badge tr-badge--u">Rank {index + 1}</span>
                </div>
                <small>
                  {gap.shipped === null ? 'Shipped impact unknown' : `${formatNumber(gap.shipped)} shipped could change`}
                </small>
              </div>
              <dl className="tr-gap-meta">
                <div>
                  <dt>Required record</dt>
                  <dd>{gap.required}</dd>
                </div>
                <div>
                  <dt>Responsible team</dt>
                  <dd>{gap.team}</dd>
                </div>
                <div>
                  <dt>Possible outcomes</dt>
                  <dd>{gap.options.length > 0 ? gap.options.join(', ') : 'None modelled'}</dd>
                </div>
              </dl>
              <div className="tr-gap-actions">
                <button type="button" className="tr-button tr-button--primary" onClick={() => onOpenScope(gap.gapId)}>
                  Compare outcomes
                </button>
                <button
                  type="button"
                  className="tr-button"
                  onClick={() => onPreviewEvidence(gap.gapId)}
                  disabled={writesDisabled || !canCreate}
                >
                  Preview Jira evidence request
                </button>
                <button
                  type="button"
                  className="tr-button tr-button--ghost"
                  onClick={() => onExplainGap(gap.gapId, gap.batchId)}
                >
                  Explain with Rovo
                </button>
              </div>
              {!canCreate ? (
                <small>You need Create issues permission in the configured Jira project.</small>
              ) : null}
              {!selected ? (
                <button type="button" className="tr-link-button" onClick={() => onSelectGap(gap.gapId)}>
                  Focus this gap
                </button>
              ) : null}
            </article>
          )
        })}
      </div>
    </section>
  )
}

function total(counts: Counts): number {
  return STATES.reduce((sum, state) => sum + stateTotal(counts, state), 0)
}


