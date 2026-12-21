import {useEffect, useRef, useState, type FormEvent} from 'react'
import type {Action, Lot, Snapshot, Status} from '../../../src/shared/contracts'
import {actionWritesBlocked, clearsResult, createLatest, populationTotal} from './model'
import type {BatchFilter, Client, Notice, Simulation, View} from './types'
import {Shell} from './components/Shell'
import {SetupView} from './components/SetupView'
import {OverviewView} from './components/Overview'
import {TraceView} from './components/TraceView'
import {ScopeLabView} from './components/ScopeLab'
import {HistoryView} from './components/History'
import {ActionDialog} from './components/ActionDialog'
import {RovoDialog} from './components/RovoDialog'
import {contextPrompt, type RovoLauncher} from './rovo'
import {EmptyState, InvestigationRef, Loading, NoticeBox, StatusFailure, StatusHealth, failureNotice} from './components/common'

export type AppProps = {
  client: Client
  rovo?: RovoLauncher
  initialStatus?: Status
  initialLot?: Partial<Lot>
  initialProjectKey?: string
}

const EMPTY_LOT: Lot = {supplierId: '', partId: '', lotId: '', datasetVersion: ''}

export function App({client, rovo, initialStatus, initialLot, initialProjectKey = ''}: AppProps) {
  const [status, setStatus] = useState<Status | null>(initialStatus ?? null)
  const [statusPhase, setStatusPhase] = useState<'loading' | 'ready' | 'failed'>(
    initialStatus ? 'ready' : 'loading'
  )
  const [statusWarnings, setStatusWarnings] = useState<string[]>([])
  const [statusNotice, setStatusNotice] = useState<Notice | null>(null)
  const [setupVisible, setSetupVisible] = useState(false)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [view, setView] = useState<View>('overview')
  const [selectedBatch, setSelectedBatch] = useState<string | null>(null)
  const [selectedGap, setSelectedGap] = useState<string | null>(null)
  const [filter, setFilter] = useState<BatchFilter>({exposure: 'all', location: 'all', query: ''})
  const [simulation, setSimulation] = useState<Simulation | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [actionBase, setActionBase] = useState<Omit<Action, 'projectKey'> | null>(null)
  const [rovoOpening, setRovoOpening] = useState(false)
  const [rovoPrompt, setRovoPrompt] = useState<string | null>(null)
  const [historyRevisions, setHistoryRevisions] = useState<Snapshot[]>([])
  const [historySelected, setHistorySelected] = useState<number | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyNotice, setHistoryNotice] = useState<Notice | null>(null)
  const [projectKey, setProjectKey] = useState(() => {
    try {
      return initialProjectKey || localStorage.getItem('tracerivet.projectKey') || ''
    } catch {
      return initialProjectKey
    }
  })
  const [lotForm, setLotForm] = useState<Lot>({
    supplierId: initialLot?.supplierId ?? EMPTY_LOT.supplierId,
    partId: initialLot?.partId ?? EMPTY_LOT.partId,
    lotId: initialLot?.lotId ?? EMPTY_LOT.lotId,
    datasetVersion: initialLot?.datasetVersion ?? initialStatus?.datasetVersion ?? '',
  })

  const investigationSeq = useRef(createLatest())
  const simulationSeq = useRef(createLatest())
  const historySeq = useRef(createLatest())
  const statusSeq = useRef(createLatest())
  const snapshotRef = useRef<Snapshot | null>(null)
  snapshotRef.current = snapshot

  // Discarding a simulation must also invalidate any in-flight simulate
  // reply, or the hypothesis the user just dismissed would reappear.
  const clearSimulation = () => {
    simulationSeq.current.begin()
    setSimulation(null)
    setBusy((current) => (current === 'simulate' ? null : current))
  }

  const rememberProject = (key: string) => {
    setProjectKey(key)
    try {
      localStorage.setItem('tracerivet.projectKey', key)
    } catch {
      // A blocked storage API only loses the convenience default.
    }
  }

  const refreshStatus = async () => {
    const ticket = statusSeq.current.begin()
    setStatusPhase('loading')
    try {
      const reply = await client.call('status', null)
      if (!statusSeq.current.isCurrent(ticket)) return
      if (reply.ok) {
        setStatus(reply.data)
        setStatusWarnings(reply.warnings)
        setStatusNotice(null)
        setStatusPhase('ready')
        setLotForm((current) => ({
          ...current,
          datasetVersion: current.datasetVersion || reply.data.datasetVersion,
        }))
      } else {
        setStatusNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
        setStatusPhase('failed')
      }
    } catch {
      if (statusSeq.current.isCurrent(ticket)) {
        setStatusNotice({
          kind: 'error',
          text: 'TraceRivet could not read the installation status.',
          recovery: 'Check that the app is running inside Forge, then retry.',
        })
        setStatusPhase('failed')
      }
    }
  }

  useEffect(() => {
    if (!initialStatus) void refreshStatus()
    // Status is a one-time boot read; later reads are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const investigate = async (event?: FormEvent) => {
    event?.preventDefault()
    if (busy === 'commit') return
    const ticket = investigationSeq.current.begin()
    const request: Lot = {...lotForm, lotId: lotForm.lotId.trim()}
    const same =
      snapshot !== null &&
      snapshot.lot.supplierId === request.supplierId &&
      snapshot.lot.partId === request.partId &&
      snapshot.lot.lotId === request.lotId &&
      snapshot.lot.datasetVersion === request.datasetVersion
    if (!same) {
      setSnapshot(null)
      clearSimulation()
      setSelectedBatch(null)
      setSelectedGap(null)
      // A pending history reply for the previous investigation must not
      // repopulate the list after this one starts.
      historySeq.current.begin()
      setHistoryRevisions([])
      setHistorySelected(null)
    }
    setBusy('investigate')
    setNotice(null)
    try {
      const reply = await client.call('investigate', request)
      if (!investigationSeq.current.isCurrent(ticket)) return
      if (reply.ok) {
        setSnapshot(reply.data)
        setSelectedBatch(reply.data.batches[0]?.batchId ?? null)
        setSelectedGap(reply.data.gaps[0]?.gapId ?? null)
        clearSimulation()
        setHistoryRevisions([])
        setHistorySelected(reply.data.revision)
        setView('overview')
        if (reply.warnings.length > 0) {
          setNotice({kind: 'info', text: reply.warnings.join(' ')})
        }
      } else {
        if (clearsResult(reply.code)) {
          setSnapshot(null)
          historySeq.current.begin()
          setHistoryRevisions([])
          setHistorySelected(null)
        }
        setNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
      }
    } catch {
      if (investigationSeq.current.isCurrent(ticket)) {
        setNotice({
          kind: 'error',
          text: 'TraceRivet could not reach the backend.',
          recovery: 'Check the Forge connection and try again.',
        })
      }
    } finally {
      if (investigationSeq.current.isCurrent(ticket)) setBusy(null)
    }
  }

  // History is the verified revision authority. A reply older than the current
  // snapshot is discarded, and a newer verified head replaces the in-memory one
  // so displayed revision, candidate list and expectedRevision cannot diverge.
  const loadHistory = async (requested: Snapshot = snapshot as Snapshot) => {
    if (!requested) return
    const ticket = historySeq.current.begin()
    setHistoryLoading(true)
    setHistoryNotice(null)
    try {
      const reply = await client.call('history', {investigationId: requested.investigationId})
      if (!historySeq.current.isCurrent(ticket)) return
      const current = snapshotRef.current
      if (!current || current.investigationId !== requested.investigationId) return
      if (!reply.ok) {
        setHistoryRevisions([])
        setHistoryNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
        return
      }
      const list = reply.data.revisions
      const newest = list[0]?.revision ?? 0
      if (newest === 0) {
        setHistoryRevisions([])
        setHistoryNotice({kind: 'info', text: 'No saved revisions were returned.'})
        return
      }
      if (newest < current.revision) {
        // A reply that started before a successful commit must not erase the
        // revision the canonical snapshot already holds.
        setHistoryRevisions((existing) =>
          existing.some((item) => item.revision === current.revision) ? existing : []
        )
        setHistoryNotice({
          kind: 'info',
          text: `Saved history is older than the current revision ${current.revision}. Reload history before writing.`,
        })
        return
      }
      setHistoryRevisions(list)
      setHistorySelected((selection) =>
        selection !== null && list.some((item) => item.revision === selection) ? selection : newest
      )
      setHistoryNotice(reply.warnings.length > 0 ? {kind: 'info', text: reply.warnings.join(' ')} : null)
      if (newest > current.revision) {
        const serverHead = list.find((item) => item.revision === newest)
        if (serverHead) {
          setSnapshot(serverHead)
          setSelectedBatch((selected) =>
            selected && serverHead.batches.some((batch) => batch.batchId === selected)
              ? selected
              : (serverHead.batches[0]?.batchId ?? null)
          )
          setSelectedGap((selected) =>
            selected && serverHead.gaps.some((gap) => gap.gapId === selected)
              ? selected
              : (serverHead.gaps[0]?.gapId ?? null)
          )
          clearSimulation()
          setNotice({
            kind: 'info',
            text: `The saved head advanced to revision ${newest}. The workspace was refreshed from server history.`,
          })
        }
      }
    } catch {
      if (historySeq.current.isCurrent(ticket)) {
        setHistoryRevisions([])
        setHistoryNotice({
          kind: 'error',
          text: 'TraceRivet could not load the saved history.',
          recovery: 'Try again from the Decision history view.',
        })
      }
    } finally {
      if (historySeq.current.isCurrent(ticket)) setHistoryLoading(false)
    }
  }

  const openView = (next: View) => {
    if (busy === 'simulate') clearSimulation()
    setView(next)
    if (next === 'history' && snapshot) void loadHistory(snapshot)
    if (next === 'scope' && !selectedGap && snapshot?.gaps[0]) setSelectedGap(snapshot.gaps[0].gapId)
    if (next === 'trace' && !selectedBatch && snapshot?.batches[0]) setSelectedBatch(snapshot.batches[0].batchId)
  }

  const simulate = async (gapId: string, outcomeId: string) => {
    if (!snapshot) return
    const ticket = simulationSeq.current.begin()
    setBusy('simulate')
    setNotice(null)
    try {
      const reply = await client.call('simulate', {
        ref: {investigationId: snapshot.investigationId, revision: snapshot.revision},
        gapId,
        outcomeId,
      })
      if (!simulationSeq.current.isCurrent(ticket)) return
      if (reply.ok) {
        setSimulation({
          gapId,
          outcomeId,
          diff: reply.data,
          ref: {investigationId: snapshot.investigationId, revision: snapshot.revision},
        })
        if (reply.warnings.length > 0) setNotice({kind: 'info', text: reply.warnings.join(' ')})
      } else {
        setNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
        if (reply.code === 'STALE_REVISION') void loadHistory(snapshot)
      }
    } catch {
      if (simulationSeq.current.isCurrent(ticket)) {
        setNotice({kind: 'error', text: 'The simulation could not be completed.'})
      }
    } finally {
      if (simulationSeq.current.isCurrent(ticket)) setBusy(null)
    }
  }

  const commit = async (input: {recordId: string; reason: string; expectedRevision: number}) => {
    if (!snapshot || busy) return
    if (simulation) {
      setNotice({
        kind: 'error',
        text: 'Reset the simulation before committing evidence.',
        code: 'INVALID_INPUT',
      })
      return
    }
    if (statusPhase !== 'ready') {
      setNotice({
        kind: 'error',
        text: 'Installation status is not currently verified.',
        recovery: 'Retry status before committing evidence.',
        code: 'SOURCE_UNAVAILABLE',
      })
      return
    }
    if (input.expectedRevision !== snapshot.revision) {
      setNotice({
        kind: 'error',
        text: 'The displayed revision is not the saved head.',
        recovery: 'Reload history before retrying.',
        code: 'STALE_REVISION',
      })
      return
    }
    setBusy('commit')
    setNotice(null)
    try {
      const reply = await client.call('commitEvidence', {
        investigationId: snapshot.investigationId,
        expectedRevision: input.expectedRevision,
        recordId: input.recordId,
        reason: input.reason,
        confirmed: true,
      })
      if (reply.ok) {
        const next = reply.data.snapshot
        setSnapshot(next)
        clearSimulation()
        setSelectedGap(next.gaps[0]?.gapId ?? null)
        setHistoryRevisions((current) => [next, ...current.filter((item) => item.revision !== next.revision)])
        setHistorySelected(next.revision)
        setNotice({
          kind: 'success',
          text: `Revision ${next.revision} saved.`,
          recovery: [
            ...reply.warnings,
            `${reply.data.diff.changedIds.length} unit classifications changed.`,
          ].join(' '),
        })
      } else {
        setNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
        if (reply.code === 'STALE_REVISION') {
          // The saved head moved on. Refresh authority from the server instead
          // of continuing to present the old revision as the head.
          try {
            const refreshed = await client.call('investigate', snapshot.lot)
            if (refreshed.ok) {
              setSnapshot(refreshed.data)
              setSelectedBatch(refreshed.data.batches[0]?.batchId ?? null)
              setSelectedGap(refreshed.data.gaps[0]?.gapId ?? null)
              setHistorySelected(refreshed.data.revision)
              await loadHistory(refreshed.data)
            }
          } catch {
            // The stale notice remains the safe fallback.
          }
        }
      }
    } catch {
      setNotice({kind: 'error', text: 'The evidence commit outcome is unknown.', code: 'WRITE_UNKNOWN'})
    } finally {
      setBusy(null)
    }
  }

  const historyDetail = historyRevisions.find((item) => item.revision === historySelected) ?? historyRevisions[0] ?? null
  const launchRovo = (input: {
    intent: string
    batchId?: string
    gapId?: string
    outcomeId?: string
    simulation?: boolean
  }) => {
    const target = view === 'history' ? historyDetail ?? snapshot : snapshot
    setRovoPrompt(
      contextPrompt({
        ...input,
        ...(target
          ? {investigationId: target.investigationId, revision: target.revision}
          : {}),
      })
    )
  }

  const openAction = (kind: 'gap' | 'batch', id: string, type: 'evidence' | 'containment') => {
    if (
      !snapshot ||
      actionWritesBlocked({simulation: simulation !== null, busy, statusPhase})
    ) {
      return
    }
    setActionBase({
      ref: {investigationId: snapshot.investigationId, revision: snapshot.revision},
      subject: {kind, id},
      type,
    })
  }

  if (!status) {
    if (statusPhase === 'failed') {
      return (
        <StatusFailure
          notice={statusNotice}
          onRetry={() => void refreshStatus()}
          onDismiss={() => setStatusNotice(null)}
          loading={false}
        />
      )
    }
    return (
      <main className="tr-boot" aria-busy="true">
        <Loading label="Connecting to TraceRivet…" />
      </main>
    )
  }

  if (setupVisible || (statusPhase === 'ready' && !status.ready && snapshot === null)) {
    return (
      <SetupView
        client={client}
        status={status}
        warnings={statusWarnings}
        eligibilityKnown={statusPhase === 'ready'}
        onConfigured={(configured, key, warnings) => {
          setStatus(configured)
          setStatusPhase('ready')
          setSetupVisible(false)
          rememberProject(key)
          if (warnings.length > 0) setNotice({kind: 'info', text: warnings.join(' ')})
          void refreshStatus()
        }}
        onCancel={status.ready ? () => setSetupVisible(false) : undefined}
        onRetryStatus={() => void refreshStatus()}
      />
    )
  }

  if (statusPhase === 'failed' && !status.ready) {
    return (
      <StatusFailure
        notice={statusNotice}
        onRetry={() => void refreshStatus()}
        onDismiss={() => setStatusNotice(null)}
        loading={false}
      />
    )
  }

  const registered = snapshot ? populationTotal(snapshot.counts) : 0
  const historyHead = historyRevisions.reduce((max, item) => Math.max(max, item.revision), 0)
  const authorityReady =
    statusPhase === 'ready' &&
    !historyLoading &&
    historyRevisions.length > 0 &&
    snapshot !== null &&
    historyHead === snapshot.revision
  return (
    <>
      <Shell
        view={view}
        onView={openView}
        status={status}
        breadcrumb={view === 'overview' ? 'Investigation' : view === 'trace' ? 'Trace & evidence' : view === 'scope' ? 'ScopeLab' : 'Decision history'}
        onAskRovo={() => launchRovo({intent: 'help me interpret the selected investigation revision'})}
        onSetup={() => setSetupVisible(true)}
        actionsDisabled={snapshot === null}
      >
        <main className="tr-main">
          <StatusHealth
            status={status}
            warnings={statusWarnings}
            phase={statusPhase}
            notice={statusNotice}
            onDismissNotice={() => setStatusNotice(null)}
            onRetry={() => void refreshStatus()}
          />
          <div className="tr-page-heading">
            <div>
              <div className="tr-eyebrow">
                {snapshot ? `${snapshot.lot.partId} / SUPPLIER ${snapshot.lot.supplierId}` : 'Investigation workspace'}
              </div>
              <h1>{snapshot ? `Supplier lot ${snapshot.lot.lotId}` : 'Recall investigation'}</h1>
              {snapshot && view !== 'history' ? (
                <InvestigationRef key={snapshot.investigationId} investigationId={snapshot.investigationId} revision={snapshot.revision} />
              ) : null}
              <p>Exposure applies only to the investigated lot. Absence of exposure does not certify product safety.</p>
            </div>
            <div className="tr-lot-form-wrap">
              <form className="tr-lot-form" onSubmit={investigate} aria-label="Investigate a supplier lot">
                <label className="tr-field tr-field--compact">
                  <span>Supplier</span>
                  <input value={lotForm.supplierId} onChange={(event) => setLotForm({...lotForm, supplierId: event.target.value})} required autoComplete="off" />
                </label>
                <label className="tr-field tr-field--compact">
                  <span>Part</span>
                  <input value={lotForm.partId} onChange={(event) => setLotForm({...lotForm, partId: event.target.value})} required autoComplete="off" />
                </label>
                <label className="tr-field tr-field--compact">
                  <span>Supplier lot</span>
                  <input value={lotForm.lotId} onChange={(event) => setLotForm({...lotForm, lotId: event.target.value})} required autoComplete="off" inputMode="text" />
                </label>
                <label className="tr-field tr-field--compact">
                  <span>Dataset</span>
                  <input value={lotForm.datasetVersion} onChange={(event) => setLotForm({...lotForm, datasetVersion: event.target.value})} required autoComplete="off" />
                </label>
                <button type="submit" className="tr-button tr-button--primary" disabled={busy === 'commit'}>
                  {busy === 'investigate' ? 'Investigating…' : 'Investigate'}
                </button>
              </form>
            </div>
          </div>

          {simulation ? (
            <div className="tr-callout tr-callout--sim" role="status">
              <b>Simulation · {simulation.outcomeId}</b>
              <span>
                No changes saved. Overview, trace and history show saved revision {snapshot?.revision ?? '—'}.
                Writes are disabled until you reset.
              </span>
              <button type="button" className="tr-button tr-button--small" onClick={clearSimulation}>
                Reset
              </button>
            </div>
          ) : null}
          {notice ? <NoticeBox notice={notice} onDismiss={() => setNotice(null)} /> : null}

          {snapshot === null ? (
            <section className="tr-card tr-card--pad">
              <EmptyState title="No investigation loaded.">
                Enter a supplier, part, lot and dataset version, then choose Investigate.
              </EmptyState>
            </section>
          ) : view === 'overview' ? (
            <OverviewView
              snapshot={snapshot}
              selectedBatch={selectedBatch}
              onSelectBatch={(id) => {
                setSelectedBatch(id)
                clearSimulation()
              }}
              selectedGap={selectedGap}
              onSelectGap={(id) => {
                setSelectedGap(id)
                clearSimulation()
              }}
              filter={filter}
              onFilter={setFilter}
              onOpenScope={(gapId) => {
                clearSimulation()
                setSelectedGap(gapId)
                setView('scope')
              }}
              onPreviewEvidence={(gapId) => openAction('gap', gapId, 'evidence')}
              onPreviewContainment={(batchId) => openAction('batch', batchId, 'containment')}
              onExploreTrace={(batchId) => {
                setSelectedBatch(batchId)
                setView('trace')
              }}
              onAskRovo={() => launchRovo({intent: 'help me interpret the selected investigation revision'})}
              onExplainGap={(gapId, batchId) =>
                launchRovo({intent: 'explain this evidence gap', gapId, batchId})
              }
              writesDisabled={busy !== null || simulation !== null || statusPhase !== 'ready'}
              canCreate={status?.canCreate === true && statusPhase === 'ready'}
              registered={registered}
            />
          ) : view === 'trace' ? (
            <TraceView
              client={client}
              snapshot={snapshot}
              batchId={selectedBatch}
              onSelectBatch={setSelectedBatch}
              onExplainBatch={(batchId) =>
                launchRovo({intent: 'explain the physical trace and evidence for this batch', batchId})
              }
            />
          ) : view === 'scope' ? (
            <ScopeLabView
              snapshot={snapshot}
              selectedGap={selectedGap}
              onSelectGap={(gapId) => {
                setSelectedGap(gapId)
                clearSimulation()
              }}
              simulation={simulation}
              onSimulate={simulate}
              onReset={clearSimulation}
              onPreviewEvidence={(gapId) => openAction('gap', gapId, 'evidence')}
              onAskRovo={(input) =>
                launchRovo({
                  intent: input.simulation
                    ? 'compare this hypothetical simulated outcome'
                    : 'compare permitted outcomes for this gap',
                  gapId: input.gapId,
                  outcomeId: input.outcomeId,
                  simulation: input.simulation,
                })
              }
              busy={busy !== null}
              canCreate={status?.canCreate === true && statusPhase === 'ready'}
              registered={registered}
            />
          ) : (
            <HistoryView
              revisions={historyRevisions}
              headRevision={snapshot.revision}
              current={historyDetail}
              onSelect={setHistorySelected}
              reviewer={status?.reviewer === true}
              busy={busy !== null}
              notice={historyNotice}
              onCommit={commit}
              onReload={() => void loadHistory(snapshot)}
              loading={historyLoading}
              simulationActive={simulation !== null}
              authorityReady={authorityReady}
              onResetSimulation={clearSimulation}
            />
          )}

          <footer className="tr-footer">
            <span>Dataset {snapshot?.lot.datasetVersion ?? status?.datasetVersion ?? 'unknown'} · Exposure applies only to the investigated lot.</span>
          </footer>
        </main>
      </Shell>

      {actionBase ? (
        <ActionDialog
          client={client}
          base={actionBase}
          initialProjectKey={projectKey}
          writesBlocked={actionWritesBlocked({simulation: simulation !== null, busy, statusPhase})}
          onProjectKey={rememberProject}
          onClose={() => setActionBase(null)}
        />
      ) : null}
      {rovoPrompt !== null ? (
        <RovoDialog
          launcher={rovo}
          prompt={rovoPrompt}
          busy={rovoOpening}
          onBusyChange={setRovoOpening}
          onClose={() => setRovoPrompt(null)}
        />
      ) : null}
    </>
  )
}
