import type {ReactNode} from 'react'
import type {Status} from '../../../../src/shared/contracts'
import type {View} from '../types'
import logo from '../assets/brand/iris-bevel-horizontal.svg'
import mark from '../assets/brand/iris-bevel-mark.svg'
import {Chip} from './common'

const NAV: {view: View; label: string; icon: ReactNode}[] = [
  {view: 'overview', label: 'Investigation', icon: <GridIcon />},
  {view: 'trace', label: 'Trace & evidence', icon: <TraceIcon />},
  {view: 'scope', label: 'ScopeLab', icon: <ScopeIcon />},
  {view: 'history', label: 'Decision history', icon: <HistoryIcon />},
]

export function Shell({
  view,
  onView,
  status,
  breadcrumb,
  onAskRovo,
  onSetup,
  children,
  actionsDisabled,
}: {
  view: View
  onView: (view: View) => void
  status: Status | null
  breadcrumb: string
  onAskRovo: () => void
  onSetup: () => void
  children: ReactNode
  actionsDisabled: boolean
}) {
  const nav = (mobile: boolean) =>
    NAV.map((item) => (
      <button
        key={item.view}
        type="button"
        className={`tr-nav-button${view === item.view ? ' is-active' : ''}`}
        aria-current={view === item.view ? 'page' : undefined}
        onClick={() => onView(item.view)}
        disabled={!mobile && actionsDisabled && item.view !== 'overview'}
      >
        {item.icon}
        <span>{item.label}</span>
      </button>
    ))

  return (
    <div className="tr-shell">
      <aside className="tr-sidebar" aria-label="TraceRivet navigation">
        <div className="tr-brand">
          <img src={logo} alt="TraceRivet" width={188} height={31} />
        </div>
        <div className="tr-workspace">
          <span className="tr-workspace__avatar" aria-hidden="true">
            <FactoryIcon />
          </span>
          <div>
            <strong>Recall workspace</strong>
            <small>Plant P1 · Synthetic</small>
          </div>
        </div>
        <div>
          <div className="tr-nav-label">Investigation</div>
          <nav className="tr-nav">{nav(false)}</nav>
        </div>
        <div className="tr-sidebar__bottom">
          <div className="tr-nav-label">Assistant</div>
          <button type="button" className="tr-nav-button" onClick={onAskRovo}>
            <img src={mark} alt="" className="tr-agent-mark" width={29} height={29} />
            <span>TraceRivet Analyst</span>
          </button>
          <div className="tr-sidebar__rule" />
          <button type="button" className="tr-sidebar__state" onClick={onSetup}>
            <span className="tr-dot" aria-hidden="true" />
            {status?.ready ? `Dataset ${status.datasetVersion}` : 'Setup required'}
          </button>
        </div>
      </aside>

      <div className="tr-column">
        <header className="tr-topbar">
          <div className="tr-crumb" aria-label="Breadcrumb">
            Recall workspace <span aria-hidden="true">/</span> <b>{breadcrumb}</b>
          </div>
          <div className="tr-topbar__right">
            <Chip tone="brand">{status?.ready ? 'Synthetic demo' : 'Not configured'}</Chip>
            <button type="button" className="tr-button tr-button--secondary" onClick={onAskRovo}>
              <SparkIcon /> Ask Rovo
            </button>
          </div>
        </header>
        <nav className="tr-mobile-nav" aria-label="TraceRivet navigation">
          {nav(true)}
        </nav>
        {children}
      </div>
    </div>
  )
}

function FactoryIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 21V9l7 4V7l7 4V3h4v18H3Z" />
      <path d="M7 17h2m3 0h2m3 0h2" />
    </svg>
  )
}

function GridIcon() {
  return (
    <svg viewBox="0 0 24 24" className="tr-icon" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  )
}

function TraceIcon() {
  return (
    <svg viewBox="0 0 24 24" className="tr-icon" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="5" cy="6" r="2" />
      <circle cx="19" cy="6" r="2" />
      <circle cx="19" cy="18" r="2" />
      <path d="M7 6h10M5 8v5a5 5 0 0 0 5 5h7" />
    </svg>
  )
}

function ScopeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="tr-icon" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M5 4v16M5 12h6l5-6h5M11 12l5 6h5" />
      <circle cx="20" cy="6" r="1" />
      <circle cx="20" cy="18" r="1" />
    </svg>
  )
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" className="tr-icon" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2" />
    </svg>
  )
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 24 24" className="tr-icon" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z" />
    </svg>
  )
}
