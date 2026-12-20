import {Component, useEffect, useId, useRef, useState, type ReactNode} from 'react'
import type {Counts, Failure, Status} from '../../../../src/shared/contracts'
import {FAILURE_TEXT, LOCATION_LABEL, LOCATIONS, STATE_LABEL, STATE_MARK, STATES, formatNumber, locationTotal, stateTotal} from '../model'
import type {Notice} from '../types'

export function StateBadge({state}: {state: 'C' | 'U' | 'X'}) {
  return (
    <span className={`tr-badge tr-badge--${state.toLowerCase()}`}>
      <span aria-hidden="true">{STATE_MARK[state]}</span>
      {STATE_LABEL[state]}
    </span>
  )
}

export function ModeBadge({mode}: {mode: 'live' | 'fixture'}) {
  return <span className={`tr-badge tr-badge--${mode}`}>{mode === 'live' ? 'Live' : 'Fixture'}</span>
}

export function SourceBadge({status}: {status: string}) {
  const tone =
    status === 'verified' ? 'good' : status === 'provisional' ? 'warn' : status === 'approved' ? 'brand' : 'neutral'
  return <span className={`tr-badge tr-badge--${tone}`}>{status || 'Unknown'}</span>
}

export function Chip({children, tone = 'neutral'}: {children: ReactNode; tone?: 'neutral' | 'brand' | 'good' | 'warn' | 'danger' | 'sim'}) {
  return <span className={`tr-chip tr-chip--${tone}`}>{children}</span>
}

// Compact investigation reference. The identifier always comes from the
// backend snapshot; nothing is hardcoded. An archived selection is explicitly
// distinguished from the current head.
export function InvestigationRef({
  investigationId,
  revision,
  headRevision,
}: {
  investigationId: string
  revision: number
  headRevision?: number
}) {
  const [feedback, setFeedback] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  const archived = headRevision !== undefined && revision !== headRevision
  const copy = async (trigger: HTMLButtonElement) => {
    let copied = false
    try {
      await navigator.clipboard.writeText(investigationId)
      copied = true
    } catch {
      // Embedded views may not grant the async clipboard API.
      const area = document.createElement('textarea')
      area.value = investigationId
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      }
      const restoreFocus = document.activeElement === area
      area.remove()
      if (restoreFocus) trigger.focus()
    }
    setFeedback(copied ? 'copied' : 'failed')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setFeedback('idle'), 2500)
  }
  return (
    <div className="tr-inv-ref">
      <span className="tr-mono tr-inv-ref__id">{investigationId}</span>
      <span aria-hidden="true">·</span>
      <span>Revision {revision}</span>
      {archived ? <span className="tr-badge tr-badge--u">Archived · head {headRevision}</span> : null}
      <button
        type="button"
        className="tr-button tr-button--small tr-copy-button"
        onClick={(event) => void copy(event.currentTarget)}
        aria-label="Copy investigation ID"
      >
        Copy
      </button>
      <span className={feedback === 'failed' ? 'tr-copy-feedback is-error' : 'tr-copy-feedback'} role="status" aria-live="polite">
        {feedback === 'copied' ? 'Copied' : feedback === 'failed' ? 'Copy failed' : ''}
      </span>
    </div>
  )
}

export function Loading({label = 'Loading…'}: {label?: string}) {
  return (
    <div className="tr-loading" role="status" aria-live="polite">
      <span className="tr-spinner" aria-hidden="true" />
      {label}
    </div>
  )
}

export function EmptyState({title, children}: {title: string; children?: ReactNode}) {
  return (
    <div className="tr-empty">
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
    </div>
  )
}

export function NoticeBox({notice, onDismiss}: {notice: Notice; onDismiss?: () => void}) {
  return (
    <div
      className={`tr-notice tr-notice--${notice.kind}`}
      role={notice.kind === 'error' ? 'alert' : 'status'}
    >
      <div className="tr-notice__body">
        <strong>{notice.text}</strong>
        {notice.recovery ? <p>{notice.recovery}</p> : null}
        <div className="tr-notice__meta">
          {notice.code ? <span className="tr-mono">Code: {notice.code}</span> : null}
          {notice.requestId ? <span className="tr-mono">Request: {notice.requestId}</span> : null}
        </div>
      </div>
      {onDismiss ? (
        <button type="button" className="tr-icon-button" aria-label="Dismiss message" onClick={onDismiss}>
          ×
        </button>
      ) : null}
    </div>
  )
}

export function failureNotice(code: Failure, recovery: string, requestId?: string): Notice {
  return {
    kind: 'error',
    text: FAILURE_TEXT[code] ?? 'TraceRivet could not complete the request.',
    code,
    recovery,
    requestId,
  }
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string
  hint?: string
  children: ReactNode
  htmlFor?: string
}) {
  return (
    <div className="tr-field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint ? <small>{hint}</small> : null}
    </div>
  )
}

export function DistributionBar({counts, registered}: {counts: Counts; registered: number | null}) {
  const total = STATES.reduce((sum, state) => sum + stateTotal(counts, state), 0)
  return (
    <div className="tr-distribution">
      <div className="tr-distribution__head">
        <h3>Exposure distribution</h3>
        <small>{registered === null ? 'Registered population unavailable' : `${formatNumber(registered)} registered units`}</small>
      </div>
      <div className="tr-bar" aria-hidden="true">
        {STATES.map((state) => {
          const value = stateTotal(counts, state)
          if (value === 0) return null
          return (
            <div
              key={state}
              className={`tr-seg tr-seg--${state.toLowerCase()}`}
              style={{flexGrow: total > 0 ? value : 1}}
              title={`${STATE_LABEL[state]}: ${value}`}
            />
          )
        })}
      </div>
      <div className="tr-counts">
        {STATES.map((state) => (
          <div key={state} className={`tr-count tr-count--${state.toLowerCase()}`}>
            <div className="tr-count__head">
              <span className={`tr-key tr-key--${state.toLowerCase()}`} aria-hidden="true" />
              {STATE_LABEL[state]}
            </div>
            <div className="tr-count__value">{formatNumber(stateTotal(counts, state))}</div>
            <small>{formatNumber(counts[state].shipped)} shipped</small>
          </div>
        ))}
      </div>
      <dl className="tr-location-summary">
        {LOCATIONS.map((location) => (
          <div key={location}>
            <dt>{LOCATION_LABEL[location]}</dt>
            <dd>{formatNumber(locationTotal(counts, location))}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

// Accessible modal with an explicit focus trap and focus restoration. It is a
// plain element rather than <dialog> so it behaves the same in every embedded
// Forge viewport and in the jsdom regression tests.
export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const restore = useRef<HTMLElement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const node = ref.current
    const first = node?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? node)?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab' || !node) return
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (items.length === 0) {
        event.preventDefault()
        node.focus()
        return
      }
      const firstItem = items[0]
      const lastItem = items[items.length - 1]
      if (!items.some((item) => item === document.activeElement)) {
        event.preventDefault()
        ;(event.shiftKey ? lastItem : firstItem).focus()
      } else if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault()
        lastItem.focus()
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault()
        firstItem.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      restore.current?.focus()
    }
    // Mount once: a parent re-render must not move focus inside the dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="tr-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className={`tr-modal${wide ? ' tr-modal--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        tabIndex={-1}
      >
        <div className="tr-modal__head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="tr-icon-button" aria-label="Close dialog" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="tr-modal__body">{children}</div>
      </div>
    </div>
  )
}

// Last-resort boundary for a malformed resolver payload. It deliberately shows
// no error details, only a safe recovery path.
export class ErrorBoundary extends Component<{children: ReactNode}, {hasError: boolean}> {
  state = {hasError: false}

  static getDerivedStateFromError(): {hasError: boolean} {
    return {hasError: true}
  }

  componentDidCatch(): void {
    // No payload, stack or user data is logged.
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="tr-boot">
          <div className="tr-card tr-card--pad" role="alert">
            <h1>TraceRivet could not render this response.</h1>
            <p>Reload the page. If the problem persists, contact the TraceRivet administrator.</p>
            <button type="button" className="tr-button tr-button--primary" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </main>
      )
    }
    return this.props.children
  }
}

export function StatusFailure({
  notice,
  onRetry,
  onDismiss,
  loading,
}: {
  notice: Notice | null
  onRetry: () => void
  onDismiss: () => void
  loading: boolean
}) {
  return (
    <main className="tr-boot">
      <div className="tr-card tr-card--pad tr-status-failure" role="alert">
        <div className="tr-eyebrow">TraceRivet / Installation</div>
        <h1>Installation status could not be read.</h1>
        <p>
          TraceRivet does not assume that setup is required when the status request fails. Retry
          before configuring or using privileged actions.
        </p>
        {notice ? <NoticeBox notice={notice} onDismiss={onDismiss} /> : null}
        <button type="button" className="tr-button tr-button--primary" onClick={onRetry} disabled={loading}>
          {loading ? 'Retrying…' : 'Retry status'}
        </button>
      </div>
    </main>
  )
}

export function StatusHealth({
  status,
  warnings,
  phase,
  notice,
  onDismissNotice,
  onRetry,
}: {
  status: Status
  warnings: string[]
  phase: 'loading' | 'ready' | 'failed'
  notice: Notice | null
  onDismissNotice: () => void
  onRetry: () => void
}) {
  const noteworthy =
    phase !== 'ready' ||
    warnings.length > 0 ||
    status.jira !== 'live' ||
    status.confluence !== 'live' ||
    !status.ready
  if (!noteworthy) return null
  return (
    <section className="tr-health" aria-label="Installation health">
      <div className="tr-health__row">
        <strong>Installation health</strong>
        <div className="tr-chip-row">
          <Chip tone={status.jira === 'live' ? 'good' : 'warn'}>Jira: {status.jira}</Chip>
          <Chip tone={status.confluence === 'live' ? 'good' : status.confluence === 'partial' ? 'warn' : 'neutral'}>
            Confluence: {status.confluence}
          </Chip>
          <Chip tone={status.ready ? 'good' : 'warn'}>
            Dataset readiness: {status.ready ? 'ready' : 'not ready'}
          </Chip>
          <Chip tone="brand">Dataset {status.datasetVersion}</Chip>
          {phase !== 'ready' ? (
            <Chip tone="danger">{phase === 'loading' ? 'Status refreshing' : 'Status unverified'}</Chip>
          ) : null}
        </div>
        {phase !== 'ready' ? (
          <button type="button" className="tr-button tr-button--small" onClick={onRetry}>
            Retry status
          </button>
        ) : null}
      </div>
      {warnings.length > 0 ? (
        <ul className="tr-health__warnings">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      {notice ? <NoticeBox notice={notice} onDismiss={onDismissNotice} /> : null}
    </section>
  )
}

export function ScopeHero({
  label,
  counts,
  registered,
  revision,
  simulation,
}: {
  label: string
  counts: Counts
  registered: number
  revision: number | string
  simulation: boolean
}) {
  const scope = stateTotal(counts, 'C') + stateTotal(counts, 'U')
  return (
    <section className={`tr-hero${simulation ? ' tr-hero--simulation' : ''}`} aria-label={label}>
      <div className="tr-hero__top">
        <div>
          <h2>{label}</h2>
          <div className="tr-scope-number">
            {formatNumber(scope)} <span>/ {formatNumber(registered)} units</span>
          </div>
          <div className="tr-hero__sub">
            {registered > 0 ? `${((scope / registered) * 100).toFixed(1)}%` : '—'} of registered population ·{' '}
            {simulation ? 'Preview only' : `Revision ${revision}`}
          </div>
        </div>
        <div className="tr-hero__side">
          <div>
            <small>Shipped</small>
            <strong>{formatNumber(counts.C.shipped + counts.U.shipped)}</strong>
          </div>
          <div>
            <small>Warehouse</small>
            <strong>{formatNumber(counts.C.warehouse + counts.U.warehouse)}</strong>
          </div>
        </div>
      </div>
    </section>
  )
}
