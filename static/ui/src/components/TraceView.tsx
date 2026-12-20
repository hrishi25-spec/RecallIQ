import {useEffect, useState} from 'react'
import type {Snapshot} from '../../../../src/shared/contracts'
import {failureNotice, EmptyState, Loading, ModeBadge, NoticeBox, SourceBadge} from './common'
import {groupSources, parseTraceNode, safeUrl, traceNodeLabel} from '../model'
import type {Client, Notice, TraceResult} from '../types'

export function TraceView({
  client,
  snapshot,
  batchId,
  onSelectBatch,
  onExplainBatch,
}: {
  client: Client
  snapshot: Snapshot
  batchId: string | null
  onSelectBatch: (id: string) => void
  onExplainBatch: (batchId: string) => void
}) {
  const [result, setResult] = useState<TraceResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  useEffect(() => {
    if (!batchId) return
    let cancelled = false
    setLoading(true)
    setNotice(null)
    setResult(null)
    setWarnings([])
    client
      .call('explain', {ref: {investigationId: snapshot.investigationId, revision: snapshot.revision}, batchId})
      .then((reply) => {
        if (cancelled) return
        if (reply.ok) {
          setResult(reply.data)
          setWarnings(reply.warnings)
        } else {
          setNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotice({
            kind: 'error',
            text: 'TraceRivet could not reach the backend.',
            recovery: 'Check the Forge connection and try again.',
          })
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [client, snapshot.investigationId, snapshot.revision, batchId])

  const batch = snapshot.batches.find((item) => item.batchId === batchId) ?? null
  const summarized = result ? summarizeEdges(result.edges) : []
  return (
    <div className="tr-stack tr-stack--wide">
      <section className="tr-card tr-card--pad">
        <div className="tr-section-head">
          <div>
            <div className="tr-eyebrow">Physical provenance</div>
            <h1>Trace &amp; evidence</h1>
            <p>Follow the records the backend returned for this exact revision and batch.</p>
            <div className="tr-chip-row">
              <span className="tr-badge tr-badge--brand">Saved revision {snapshot.revision}</span>
              <span className="tr-badge tr-badge--fixture">Synthetic dataset {snapshot.lot.datasetVersion}</span>
              <span className="tr-badge tr-badge--neutral">Canonical snapshot</span>
            </div>
          </div>
          <div className="tr-row">
            <label className="tr-field tr-field--inline">
              <span>Finished batch</span>
              <select value={batchId ?? ''} onChange={(event) => onSelectBatch(event.target.value)}>
                {snapshot.batches.map((item) => (
                  <option key={item.batchId} value={item.batchId}>
                    {item.batchId}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="tr-button tr-button--secondary"
              onClick={() => batchId && onExplainBatch(batchId)}
              disabled={!batchId}
            >
              Explain with Rovo
            </button>
          </div>
        </div>
      </section>

      {notice ? <NoticeBox notice={notice} /> : null}
      {warnings.length > 0 ? <NoticeBox notice={{kind: 'info', text: warnings.join(' ')}} /> : null}
      {loading ? (
        <div className="tr-card tr-card--pad">
          <Loading label="Loading trace and permitted evidence…" />
        </div>
      ) : null}

      {result ? (
        <>
          <section className="tr-card tr-card--pad" aria-labelledby="trace-title">
            <h2 id="trace-title">Manufacturing trace</h2>
            <p className="tr-muted">Backend-provided physical edges. Disputed edges are marked in text as well as style.</p>
            {result.edges.length === 0 ? (
              <EmptyState title="No active physical edges for this batch." />
            ) : (
              <>
                <ol className="tr-trace-diagram" aria-label="Trace diagram">
                  {summarized.map((group) => (
                    <li key={`${group.from}-${group.sourceId}-${group.disputed}`} className={group.disputed ? 'is-disputed' : undefined}>
                      <span className="tr-trace-node">{traceNodeLabel(group.from)}</span>
                      <span className="tr-trace-arrow" aria-hidden="true">
                        →
                      </span>
                      <span className="tr-trace-node">{group.sourceId}</span>
                      <span className="tr-mono tr-trace-source">{group.unitLabel}</span>
                      {group.disputed ? <span className="tr-badge tr-badge--u">Disputed</span> : null}
                    </li>
                  ))}
                </ol>
                <div className="tr-table-scroll">
                  <table>
                    <caption className="tr-visually-hidden">Trace edges as a keyboard-readable list</caption>
                    <thead>
                      <tr>
                        <th scope="col">From</th>
                        <th scope="col">Source record</th>
                        <th scope="col" className="tr-num">Units</th>
                        <th scope="col">Unit range</th>
                        <th scope="col">State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summarized.map((group) => (
                        <tr key={`row-${group.from}-${group.sourceId}-${group.disputed}`}>
                          <td>{traceNodeLabel(group.from)}</td>
                          <td className="tr-mono">{group.sourceId}</td>
                          <td className="tr-num">{group.units.length}</td>
                          <td className="tr-mono">{group.unitLabel}</td>
                          <td>{group.disputed ? 'Disputed' : 'Supported'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {batch ? (
              <div className="tr-detail-grid">
                <div>
                  <small>Batch units</small>
                  <strong>{batch.counts.C.shipped + batch.counts.C.warehouse + batch.counts.C.unknown + batch.counts.U.shipped + batch.counts.U.warehouse + batch.counts.U.unknown + batch.counts.X.shipped + batch.counts.X.warehouse + batch.counts.X.unknown}</strong>
                </div>
                <div>
                  <small>Confirmed</small>
                  <strong>{batch.counts.C.shipped + batch.counts.C.warehouse + batch.counts.C.unknown}</strong>
                </div>
                <div>
                  <small>Potential</small>
                  <strong>{batch.counts.U.shipped + batch.counts.U.warehouse + batch.counts.U.unknown}</strong>
                </div>
              </div>
            ) : null}
          </section>

          <section className="tr-card tr-card--pad" aria-labelledby="sources-title">
            <h2 id="sources-title">Evidence references</h2>
            <p className="tr-muted">
              Only sources the backend returned for this caller are shown. Missing fields are marked.
            </p>
            <SourceGroups sources={result.sources} />
          </section>

          <div className="tr-two-column">
            <section className="tr-card tr-card--pad" aria-labelledby="reasons-title">
              <h2 id="reasons-title">Reason codes</h2>
              {result.reasons.length === 0 ? (
                <p className="tr-muted">No reason codes were returned.</p>
              ) : (
                <ul className="tr-tag-list">
                  {result.reasons.map((reason) => (
                    <li key={reason} className="tr-mono">
                      {reason}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="tr-card tr-card--pad" aria-labelledby="candidates-title">
              <h2 id="candidates-title">Candidate records</h2>
              {result.candidates.length === 0 ? (
                <p className="tr-muted">No candidate consumption records apply.</p>
              ) : (
                <ul className="tr-plain-list">
                  {result.candidates.map((candidate) => (
                    <li key={candidate.id}>
                      <span className="tr-mono">{candidate.id}</span>
                      <b>
                        {candidate.lotId} · {candidate.verification}
                      </b>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  )
}

// A 160-unit batch produces 160 parallel edges. Group them by source record so
// the diagram stays readable while the unit range preserves every edge.
function summarizeEdges(edges: TraceResult['edges']) {
  const groups = new Map<string, {from: string; sourceId: string; disputed: boolean; units: string[]}>()
  for (const edge of edges) {
    const key = [edge.from, edge.sourceId, edge.disputed].join('\u0000')
    const group = groups.get(key) ?? {
      from: edge.from,
      sourceId: edge.sourceId,
      disputed: edge.disputed,
      units: [],
    }
    const unit = parseTraceNode(edge.to).values[0]
    if (unit) group.units.push(unit)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => {
      const units = [...new Set(group.units)].sort(
        (left, right) => Number(left.slice(1)) - Number(right.slice(1))
      )
      const unitLabel =
        units.length === 0
          ? 'no unit'
          : units.length === 1
            ? units[0]
            : `${units[0]}–${units[units.length - 1]} (${units.length})`
      return {...group, units, unitLabel}
    })
    .sort((left, right) => left.from.localeCompare(right.from) || left.sourceId.localeCompare(right.sourceId))
}

function SourceGroups({sources}: {sources: TraceResult['sources']}) {
  const groups = groupSources(sources)
  if (groups.length === 0) return <EmptyState title="No evidence sources returned." />
  return (
    <div className="tr-source-groups">
      {groups.map((group) => (
        <section key={group.kind} aria-labelledby={`source-${group.kind}`}>
          <h3 id={`source-${group.kind}`}>
            {group.label} <span className="tr-muted">({group.sources.length})</span>
          </h3>
          {group.sources.map((source) => {
            const url = safeUrl(source.url)
            return (
              <article key={`${source.id}-${source.sourceId}`} className="tr-source-card">
                <div className="tr-row tr-row--between">
                  <strong className="tr-mono">{source.id}</strong>
                  <div className="tr-badge-stack">
                    <ModeBadge mode={source.mode} />
                    <SourceBadge status={source.status} />
                  </div>
                </div>
                <dl className="tr-source-meta">
                  <div>
                    <dt>Type</dt>
                    <dd>{source.kind}</dd>
                  </div>
                  <div>
                    <dt>Version</dt>
                    <dd className="tr-mono">{source.version}</dd>
                  </div>
                  <div>
                    <dt>Part</dt>
                    <dd className="tr-mono">{source.partId}</dd>
                  </div>
                  <div>
                    <dt>Lot</dt>
                    <dd className="tr-mono">{source.lotId ?? 'Not provided'}</dd>
                  </div>
                  <div>
                    <dt>Approval</dt>
                    <dd>
                      {source.approval
                        ? `${source.approval.by} · ${source.approval.at}`
                        : 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt>Effective</dt>
                    <dd>{source.effective ? source.effective.join(' → ') : 'Not provided'}</dd>
                  </div>
                </dl>
                <p>{source.claim}</p>
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer noopener" className="tr-link">
                    Open source ↗
                  </a>
                ) : (
                  <small>No validated link was provided by the backend.</small>
                )}
              </article>
            )
          })}
        </section>
      ))}
    </div>
  )
}
