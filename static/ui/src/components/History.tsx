import {useMemo, useState, type FormEvent} from 'react'
import type {Counts, Gap, Snapshot} from '../../../../src/shared/contracts'
import {
  countDeltas,
  formatDelta,
  formatNumber,
  LOCATION_LABEL,
  LOCATIONS,
  STATE_LABEL,
  STATES,
  stateTotal,
} from '../model'
import type {Notice} from '../types'
import {EmptyState, InvestigationRef, Loading, NoticeBox, StateBadge} from './common'

export function HistoryView({
  revisions,
  headRevision,
  current,
  onSelect,
  reviewer,
  busy,
  notice,
  onCommit,
  onReload,
  loading,
  simulationActive,
  authorityReady,
  onResetSimulation,
}: {
  revisions: Snapshot[]
  headRevision: number | null
  current: Snapshot | null
  onSelect: (revision: number) => void
  reviewer: boolean
  busy: boolean
  notice: Notice | null
  onCommit: (input: {recordId: string; reason: string; expectedRevision: number}) => void
  onReload: () => void
  loading: boolean
  simulationActive: boolean
  authorityReady: boolean
  onResetSimulation: () => void
}) {
  const previous = current
    ? revisions.find((revision) => revision.revision === current.revision - 1) ?? null
    : null
  // The saved list is authoritative even when the in-memory snapshot is stale.
  const head = revisions.length > 0 ? Math.max(...revisions.map((revision) => revision.revision)) : headRevision
  const isHead = current !== null && head !== null && current.revision === head

  return (
    <div className="tr-stack tr-stack--wide">
      <section className="tr-card tr-card--pad">
        <div className="tr-section-head">
          <div>
            <div className="tr-eyebrow">Immutable record</div>
            <h1>Decision history</h1>
            <p>Saved revisions are read-only. Only the current head can accept verified evidence.</p>
          </div>
          <button type="button" className="tr-button tr-button--secondary" onClick={onReload} disabled={busy}>
            Reload history
          </button>
        </div>
      </section>

      {notice ? <NoticeBox notice={notice} /> : null}
      {simulationActive ? (
        <div className="tr-callout tr-callout--sim" role="status">
          <b>Simulation active</b>
          <span>Return to the saved snapshot before committing evidence or creating Jira issues.</span>
          <button type="button" className="tr-button tr-button--small" onClick={onResetSimulation}>
            Reset simulation
          </button>
        </div>
      ) : null}
      {loading ? (
        <div className="tr-card tr-card--pad">
          <Loading label="Loading saved revisions…" />
        </div>
      ) : null}
      {!loading && revisions.length === 0 ? (
        <section className="tr-card tr-card--pad">
          <EmptyState title="No saved revisions.">Run an investigation first.</EmptyState>
        </section>
      ) : null}

      {revisions.length > 0 ? (
        <div className="tr-layout">
          <div className="tr-stack">
            <section className="tr-card" aria-labelledby="revision-list-title">
              <div className="tr-table-top">
                <div>
                  <h2 id="revision-list-title">Saved revisions</h2>
                  <small>Newest first. Archived revisions are read-only.</small>
                </div>
              </div>
              <ol className="tr-revision-list">
                {revisions.map((revision) => (
                  <li key={revision.revision}>
                    <button
                      type="button"
                      className={`tr-revision-item${current?.revision === revision.revision ? ' is-active' : ''}`}
                      aria-pressed={current?.revision === revision.revision}
                      onClick={() => onSelect(revision.revision)}
                    >
                      <span className="tr-row tr-row--between">
                        <span className="tr-badge tr-badge--brand">Revision {revision.revision}</span>
                        {revision.revision === head ? <span className="tr-badge tr-badge--good">Head</span> : null}
                      </span>
                      <strong>{revision.reason}</strong>
                      <small>
                        {revision.at} · {revision.reviewerId ? 'Reviewer' : 'Baseline'}
                      </small>
                      <span className="tr-muted">
                        Scope {formatNumber(stateTotal(revision.counts, 'C') + stateTotal(revision.counts, 'U'))} · Confirmed{' '}
                        {formatNumber(stateTotal(revision.counts, 'C'))} · Potential {formatNumber(stateTotal(revision.counts, 'U'))}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <div className="tr-stack">
            {current ? (
              <>
                <section className="tr-card tr-card--pad" aria-labelledby="revision-detail-title">
                  <div className="tr-row tr-row--between">
                    <h2 id="revision-detail-title">Revision {current.revision}</h2>
                    {!isHead ? <span className="tr-badge tr-badge--u">Archived · read-only</span> : <span className="tr-badge tr-badge--good">Current head</span>}
                  </div>
                  <InvestigationRef
                    investigationId={current.investigationId}
                    revision={current.revision}
                    headRevision={head ?? undefined}
                  />
                  <dl className="tr-gap-meta">
                    <div>
                      <dt>Actor</dt>
                      <dd>{current.reviewerId ? 'Configured reviewer' : 'System baseline'}</dd>
                    </div>
                    <div>
                      <dt>Recorded reason</dt>
                      <dd>{current.reason}</dd>
                    </div>
                    <div>
                      <dt>Recorded at</dt>
                      <dd>{current.at}</dd>
                    </div>
                    <div>
                      <dt>Rule version</dt>
                      <dd className="tr-mono">{current.ruleVersion}</dd>
                    </div>
                  </dl>
                  <CountsTable counts={current.counts} />
                  <h3 className="tr-mt">Recorded source versions</h3>
                  {Object.keys(current.sourceVersions).length === 0 ? (
                    <p className="tr-muted">No contextual source versions are visible to this caller.</p>
                  ) : (
                    <ul className="tr-tag-list">
                      {Object.entries(current.sourceVersions).map(([id, version]) => (
                        <li key={id} className="tr-mono">
                          {id}: {version}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {previous ? (
                  <section className="tr-card tr-card--pad" aria-labelledby="revision-compare-title">
                    <h2 id="revision-compare-title">Compared with revision {previous.revision}</h2>
                    <div className="tr-table-scroll" tabIndex={0} role="region" aria-label="Revision comparison">
                      <table>
                        <caption className="tr-visually-hidden">Counts compared with the prior revision</caption>
                        <thead>
                          <tr>
                            <th scope="col">Classification</th>
                            <th scope="col">Location</th>
                            <th scope="col" className="tr-num">Before</th>
                            <th scope="col" className="tr-num">After</th>
                            <th scope="col" className="tr-num">Change</th>
                          </tr>
                        </thead>
                        <tbody>
                          {countDeltas({before: previous.counts, after: current.counts, changedIds: []}).map((row) => (
                            <tr key={`${row.state}-${row.location}`}>
                              <td>{STATE_LABEL[row.state]}</td>
                              <td>{LOCATION_LABEL[row.location]}</td>
                              <td className="tr-num">{formatNumber(row.before)}</td>
                              <td className="tr-num">{formatNumber(row.after)}</td>
                              <td className="tr-num">{formatDelta(row.delta)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ) : null}

                {isHead && reviewer && authorityReady && !simulationActive ? (
                  <CommitForm
                    key={current.revision}
                    revision={current.revision}
                    gaps={current.gaps}
                    busy={busy}
                    onCommit={onCommit}
                  />
                ) : (
                  <section className="tr-card tr-card--pad">
                    <h2>Verified evidence commit</h2>
                    <p className="tr-muted">
                      {simulationActive
                        ? 'Simulation active. Reset to the saved snapshot before committing evidence.'
                        : !authorityReady
                          ? 'Revision authority is not verified. Reload history before committing evidence.'
                          : reviewer
                            ? 'Select the current head to commit verified evidence.'
                            : 'Only a configured TraceRivet reviewer can publish a new revision.'}
                    </p>
                  </section>
                )}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function CountsTable({counts}: {counts: Counts}) {
  return (
    <ul className="tr-count-lines tr-mt">
      {STATES.map((state) => (
        <li key={state}>
          <div className="tr-row tr-row--between">
            <StateBadge state={state} />
            <b>{formatNumber(stateTotal(counts, state))}</b>
          </div>
          <small>
            {LOCATIONS.map((location) => `${LOCATION_LABEL[location]} ${formatNumber(counts[state][location])}`).join(
              ' · '
            )}
          </small>
        </li>
      ))}
    </ul>
  )
}

function CommitForm({
  gaps,
  busy,
  revision,
  onCommit,
}: {
  gaps: Gap[]
  busy: boolean
  revision: number
  onCommit: (input: {recordId: string; reason: string; expectedRevision: number}) => void
}) {
  const options = useMemo(
    () =>
      gaps.flatMap((gap) =>
        gap.options.map((option) => ({option, gapId: gap.gapId, batchId: gap.batchId, question: gap.question}))
      ),
    [gaps]
  )
  const [recordId, setRecordId] = useState(options[0]?.option ?? '')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!recordId) return setError('Choose a verified evidence record.')
    if (!reason.trim()) return setError('Record a reason for the reviewer audit trail.')
    if (!confirmed) return setError('Confirm that the evidence is verified.')
    setError(null)
    onCommit({recordId, reason: reason.trim(), expectedRevision: revision})
  }

  if (options.length === 0) {
    return (
      <section className="tr-card tr-card--pad">
        <h2>Verified evidence commit</h2>
        <EmptyState title="No admissible evidence record.">
          Every gap is either resolved or has no modelled outcome. The backend will not accept an arbitrary record.
        </EmptyState>
      </section>
    )
  }

  return (
    <form className="tr-card tr-card--pad" onSubmit={submit} aria-labelledby="commit-title">
      <h2 id="commit-title">Commit verified evidence</h2>
      <p className="tr-muted">This creates a new head revision. Earlier revisions stay unchanged.</p>
      {error ? <NoticeBox notice={{kind: 'error', text: error}} onDismiss={() => setError(null)} /> : null}
      <label className="tr-field">
        <span>Verified record</span>
        <select value={recordId} onChange={(event) => setRecordId(event.target.value)}>
          {options.map((item) => (
            <option key={item.option} value={item.option}>
              {item.option} · {item.gapId} · {item.batchId}
            </option>
          ))}
        </select>
      </label>
      <label className="tr-field">
        <span>Reviewer reason</span>
        <textarea value={reason} maxLength={500} rows={3} onChange={(event) => setReason(event.target.value)} />
        <small>{reason.length}/500</small>
      </label>
      <label className="tr-check">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        I verified this record against the physical evidence and understand it creates a new revision.
      </label>
      <button type="submit" className="tr-button tr-button--primary" disabled={busy}>
        {busy ? 'Committing…' : 'Commit verified evidence'}
      </button>
    </form>
  )
}
