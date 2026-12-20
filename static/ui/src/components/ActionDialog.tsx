import {useEffect, useState} from 'react'
import type {Action, Reply} from '../../../../src/shared/contracts'
import {failureNotice, Loading, Modal, NoticeBox} from './common'
import {safeUrl} from '../model'
import type {Client, Notice} from '../types'

type CreateResult =
  | {status: 'created' | 'existing'; issueKey: string; url: string}
  | {status: 'pending' | 'unknown'; correlationId: string}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,31}$/

export function ActionDialog({
  client,
  base,
  initialProjectKey,
  writesBlocked,
  onProjectKey,
  onClose,
}: {
  client: Client
  base: Omit<Action, 'projectKey'>
  initialProjectKey: string
  writesBlocked: boolean
  onProjectKey: (key: string) => void
  onClose: () => void
}) {
  const [projectKey, setProjectKey] = useState(initialProjectKey)
  const [action, setAction] = useState<Action | null>(null)
  const [preview, setPreview] = useState<{summary: string; body: string; previewId: string} | null>(null)
  const [result, setResult] = useState<CreateResult | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState<'preview' | 'create' | null>(null)
  const [previewNonce, setPreviewNonce] = useState(0)

  useEffect(() => {
    if (!action) return
    let cancelled = false
    setBusy('preview')
    setPreview(null)
    setNotice(null)
    client
      .call('previewAction', action)
      .then((reply) => {
        if (cancelled) return
        if (reply.ok) {
          setPreview(reply.data)
          setWarnings(reply.warnings)
          onProjectKey(action.projectKey)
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
        if (!cancelled) setBusy(null)
      })
    return () => {
      cancelled = true
    }
    // onProjectKey is a stable state setter wrapper in the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, action, previewNonce])

  const startPreview = () => {
    const key = projectKey.trim()
    if (!PROJECT_KEY.test(key)) {
      setNotice({kind: 'error', text: 'Enter the configured Jira project key.', code: 'INVALID_INPUT'})
      return
    }
    setNotice(null)
    setResult(null)
    setWarnings([])
    setAction({...base, projectKey: key})
  }

  const confirm = async () => {
    if (!action || !preview || busy) return
    if (writesBlocked) {
      setNotice({
        kind: 'error',
        text: 'Writes are blocked until the simulation is reset and installation status is verified.',
        code: 'INVALID_INPUT',
      })
      return
    }
    setBusy('create')
    try {
      const reply: Reply<CreateResult> = await client.call('createAction', {
        ...action,
        previewId: preview.previewId,
        confirmed: true,
      })
      if (reply.ok) {
        setResult(reply.data)
        setWarnings(reply.warnings)
        setNotice(null)
      } else {
        setNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
        // A rejected token is never submitted again. The action identity stays
        // intact so an explicit Refresh preview can reconcile the reservation.
        if (reply.code === 'INVALID_INPUT') setPreview(null)
      }
    } catch {
      setNotice({
        kind: 'error',
        text: 'The Jira action outcome is unknown.',
        recovery: 'Re-open the action to reconcile. TraceRivet never retries a create automatically.',
        code: 'WRITE_UNKNOWN',
      })
    } finally {
      setBusy(null)
    }
  }

  // A create in flight may already have reached Jira; dismissing the dialog
  // would discard its correlation id. Escape/backdrop/close are all routed here.
  const close = () => {
    if (busy === 'create') return
    onClose()
  }

  return (
    <Modal title="Jira action" onClose={close} wide>
      {notice ? <NoticeBox notice={notice} onDismiss={() => setNotice(null)} /> : null}
      {writesBlocked ? (
        <div className="tr-callout tr-callout--sim" role="status">
          <b>Writes blocked</b>
          <span>Reset any simulation and retry installation status before creating a Jira issue.</span>
        </div>
      ) : null}
      {warnings.length > 0 ? <NoticeBox notice={{kind: 'info', text: warnings.join(' ')}} /> : null}
      {busy === 'preview' ? <Loading label="Requesting a server-generated preview…" /> : null}

      {action ? (
        <div className="tr-chip-row">
          <span className="tr-badge tr-badge--brand">Preview · no Jira write yet</span>
          <span className="tr-badge tr-badge--neutral">{action.type}</span>
          <span className="tr-mono">
            {action.subject.kind} {action.subject.id}
          </span>
          <span className="tr-mono">revision {action.ref.revision}</span>
          <span className="tr-mono">{action.projectKey}</span>
        </div>
      ) : (
        <div className="tr-field-row">
          <label className="tr-field">
            <span>Configured Jira project key</span>
            <input
              value={projectKey}
              onChange={(event) => setProjectKey(event.target.value)}
              placeholder="RIQ"
              autoComplete="off"
            />
          </label>
          <button type="button" className="tr-button tr-button--primary" onClick={startPreview}>
            Generate preview
          </button>
        </div>
      )}

      {preview ? (
        <>
          <h3 className="tr-mt">{preview.summary}</h3>
          <pre className="tr-preview-body">{preview.body}</pre>
          <p className="tr-muted">
            The preview token is bound to this caller, installation, action and saved revision. It
            expires after five minutes.
          </p>
          {!result ? (
            <div className="tr-modal-actions">
              <button type="button" className="tr-button" onClick={onClose} disabled={busy !== null}>
                Cancel
              </button>
              <button
                type="button"
                className="tr-button tr-button--primary"
                onClick={confirm}
                disabled={busy !== null || writesBlocked}
              >
                {busy === 'create' ? 'Confirming…' : 'Confirm and create Jira issue'}
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {result ? (
        <div
          className={`tr-result tr-result--${result.status === 'created' || result.status === 'existing' ? 'good' : 'warn'}`}
          role="status"
        >
          <strong>
            {result.status === 'created'
              ? 'Jira issue created'
              : result.status === 'existing'
                ? 'Existing Jira issue verified'
                : result.status === 'pending'
                  ? 'Creation is pending reconciliation'
                  : 'Creation outcome is unknown'}
          </strong>
          {'issueKey' in result ? (
            <p>
              {(() => {
                const href = safeUrl(result.url)
                return href ? (
                  <a href={href} target="_blank" rel="noreferrer noopener" className="tr-link">
                    {result.issueKey} ↗
                  </a>
                ) : (
                  <span className="tr-mono">{result.issueKey}</span>
                )
              })()}
            </p>
          ) : (
            <>
              <p>
                Correlation ID: <span className="tr-mono">{result.correlationId}</span>
              </p>
              <p>
                No issue key is claimed. Reconcile against Jira before trying anything else;
                TraceRivet will not post a second issue automatically.
              </p>
            </>
          )}
          <div className="tr-modal-actions">
            <button
              type="button"
              className="tr-button"
              onClick={() => setPreviewNonce((value) => value + 1)}
              disabled={busy !== null || action === null}
            >
              Refresh preview
            </button>
            <button
              type="button"
              className="tr-button tr-button--secondary"
              onClick={confirm}
              disabled={busy !== null || !preview || writesBlocked}
            >
              {busy ? 'Reconciling…' : 'Reconcile now'}
            </button>
          </div>
        </div>
      ) : null}

      {action && !preview && busy === null ? (
        <div className="tr-modal-actions">
          <button type="button" className="tr-button" onClick={() => setPreviewNonce((value) => value + 1)}>
            Refresh preview
          </button>
          <button type="button" className="tr-button" onClick={() => setAction(null)}>
            Change project key
          </button>
        </div>
      ) : null}
    </Modal>
  )
}
