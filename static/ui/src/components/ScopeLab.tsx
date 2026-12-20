import type {Counts, Snapshot} from '../../../../src/shared/contracts'
import {countDeltas, findGap, formatDelta, formatNumber, scopeDelta, scopeTotal, STATE_LABEL, STATES, LOCATION_LABEL, LOCATIONS} from '../model'
import type {Simulation} from '../types'
import {EmptyState, ScopeHero, StateBadge} from './common'

export function ScopeLabView({
  snapshot,
  selectedGap,
  onSelectGap,
  simulation,
  onSimulate,
  onReset,
  onPreviewEvidence,
  onAskRovo,
  busy,
  canCreate,
  registered,
}: {
  snapshot: Snapshot
  selectedGap: string | null
  onSelectGap: (id: string) => void
  simulation: Simulation | null
  onSimulate: (gapId: string, outcomeId: string) => void
  onReset: () => void
  onPreviewEvidence: (gapId: string) => void
  onAskRovo: (input: {gapId: string; outcomeId?: string; simulation: boolean}) => void
  busy: boolean
  canCreate: boolean
  registered: number
}) {
  const gap = findGap(snapshot, selectedGap) ?? snapshot.gaps[0] ?? null
  const active = simulation && gap && simulation.gapId === gap.gapId ? simulation : null
  const after = active ? active.diff.after : snapshot.counts
  const delta = active ? scopeDelta(active.diff) : 0

  return (
    <div className="tr-stack tr-stack--wide">
      <section className="tr-card tr-card--pad">
        <div className="tr-section-head">
          <div>
            <div className="tr-eyebrow">Simulation workspace</div>
            <h1>ScopeLab</h1>
            <p>Compare a permitted finding with the saved revision. Nothing here is written back.</p>
          </div>
          <span className="tr-badge tr-badge--sim">Read-only simulation</span>
        </div>
      </section>

      {snapshot.gaps.length === 0 ? (
        <section className="tr-card tr-card--pad">
          <EmptyState title="No unresolved gaps to simulate.">
            This revision is fully resolved. Simulation changes nothing in the saved snapshot.
          </EmptyState>
        </section>
      ) : (
        <div className="tr-layout">
          <div className="tr-stack">
            <section className="tr-card tr-card--pad" aria-labelledby="scope-gap-title">
              <div className="tr-row tr-row--between">
                <h2 id="scope-gap-title">Choose a gap</h2>
                <span className="tr-mono">{gap?.gapId ?? '—'}</span>
              </div>
              <div className="tr-gap-tabs">
                {snapshot.gaps.map((item) => (
                  <button
                    key={item.gapId}
                    type="button"
                    className={`tr-gap-tab${gap?.gapId === item.gapId ? ' is-active' : ''}`}
                    aria-pressed={gap?.gapId === item.gapId}
                    onClick={() => onSelectGap(item.gapId)}
                  >
                    <span className="tr-mono">{item.gapId}</span>
                    <span>{item.batchId}</span>
                    <span className="tr-muted">{item.impact === null ? 'impact unknown' : `${formatNumber(item.impact)} units`}</span>
                  </button>
                ))}
              </div>
              {gap ? (
                <>
                  <h3 className="tr-mt">{gap.question}</h3>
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
                      <dt>Potentially impacted</dt>
                      <dd>{gap.impact === null ? 'Not modelled' : `${formatNumber(gap.impact)} units`}</dd>
                    </div>
                    <div>
                      <dt>Shipped impact</dt>
                      <dd>{gap.shipped === null ? 'Unknown' : formatNumber(gap.shipped)}</dd>
                    </div>
                  </dl>
                  <h3 className="tr-mt">Permitted findings</h3>
                  {gap.options.length === 0 ? (
                    <EmptyState title="No admissible outcome is modelled.">
                      The backend cannot simulate this gap yet. The impact stays unknown rather than zero.
                    </EmptyState>
                  ) : (
                    <div className="tr-choice-grid">
                      {gap.options.map((option) => (
                        <div key={option} className={`tr-choice${active?.outcomeId === option ? ' is-active' : ''}`}>
                          <div className="tr-row tr-row--between">
                            <strong className="tr-mono">{option}</strong>
                            {active?.outcomeId === option ? <span className="tr-badge tr-badge--sim">Previewing</span> : null}
                          </div>
                          <button
                            type="button"
                            className="tr-button tr-button--secondary tr-button--wide"
                            onClick={() => onSimulate(gap.gapId, option)}
                            disabled={busy}
                          >
                            {active?.outcomeId === option ? 'Re-run preview' : 'Simulate outcome'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </section>

            <section className="tr-card tr-card--pad" aria-labelledby="scope-diff-title">
              <h2 id="scope-diff-title">{active ? 'Simulation result' : 'Saved baseline'}</h2>
              {active ? (
                <>
                  <div className="tr-callout tr-callout--sim">
                    <b>Simulation · {active.outcomeId}</b>
                    <span>No changes saved. Actions are disabled until you reset.</span>
                    <button type="button" className="tr-button tr-button--small" onClick={onReset}>
                      Reset
                    </button>
                  </div>
                  <div className="tr-two-column">
                    <CountTable title="Before" counts={active.diff.before} />
                    <CountTable title="After" counts={active.diff.after} />
                  </div>
                  <h3>Classification changes</h3>
                  <div className="tr-table-scroll" tabIndex={0} role="region" aria-label="Classification changes">
                    <table>
                      <caption className="tr-visually-hidden">Before and after counts by classification and location</caption>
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
                        {countDeltas(active.diff).map((row) => (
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
                  <div className="tr-detail-grid">
                    <div>
                      <small>Changed units</small>
                      <strong>{formatNumber(active.diff.changedIds.length)}</strong>
                    </div>
                    <div>
                      <small>Scope delta</small>
                      <strong>{formatDelta(delta)}</strong>
                    </div>
                    <div>
                      <small>Scope after</small>
                      <strong>{formatNumber(scopeTotal(active.diff.after))}</strong>
                    </div>
                  </div>
                  <details>
                    <summary>Changed unit IDs ({active.diff.changedIds.length})</summary>
                    <p className="tr-mono tr-wrap">{active.diff.changedIds.join(', ')}</p>
                  </details>
                </>
              ) : (
                <p className="tr-muted">Select a permitted finding above to preview its effect against revision {snapshot.revision}.</p>
              )}
            </section>
          </div>

          <div className="tr-stack">
            <ScopeHero counts={after} registered={registered} revision={snapshot.revision} simulation={active !== null} label={active ? 'Simulated scope' : 'Precautionary scope'} />
            <section className="tr-card tr-card--pad">
              <h2>Actions</h2>
              <p className="tr-muted">
                {simulation !== null
                  ? 'Actions are disabled during simulation. Reset to the saved snapshot first.'
                  : 'Evidence requests and containment reviews use the saved revision only.'}
              </p>
              <button
                type="button"
                className="tr-button tr-button--primary tr-button--wide"
                disabled={simulation !== null || busy || !gap || !canCreate}
                onClick={() => gap && onPreviewEvidence(gap.gapId)}
              >
                Preview Jira evidence request
              </button>
              {!canCreate ? (
                <small>You need Create issues permission in the configured Jira project.</small>
              ) : null}
              <button
                type="button"
                className="tr-button tr-button--wide"
                onClick={() =>
                  gap &&
                  onAskRovo({
                    gapId: gap.gapId,
                    ...(active ? {outcomeId: active.outcomeId} : {}),
                    simulation: active !== null,
                  })
                }
                disabled={!gap}
              >
                Explain with Rovo
              </button>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}

function CountTable({title, counts}: {title: string; counts: Counts}) {
  return (
    <div className="tr-table-scroll">
    <table>
      <caption>{title}</caption>
      <thead>
        <tr>
          <th scope="col">State</th>
          {LOCATIONS.map((location) => (
            <th key={location} scope="col" className="tr-num">
              {LOCATION_LABEL[location]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {STATES.map((state) => (
          <tr key={state}>
            <th scope="row">
              <StateBadge state={state} />
            </th>
            {LOCATIONS.map((location) => (
              <td key={location} className="tr-num">
                {formatNumber(counts[state][location])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  )
}
