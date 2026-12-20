import {useEffect, useRef, useState} from 'react'
import mark from '../assets/brand/iris-bevel-mark.svg'
import {AGENT_KEY, AGENT_NAME, type RovoLauncher} from '../rovo'
import {Loading, Modal, NoticeBox} from './common'

type Phase = 'checking' | 'ready' | 'disabled' | 'unsupported' | 'launched' | 'error'

export function RovoDialog({
  launcher,
  prompt,
  busy,
  onBusyChange,
  onClose,
}: {
  launcher?: RovoLauncher
  prompt: string
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onClose: () => void
}) {
  const [phase, setPhase] = useState<Phase>('checking')
  const [message, setMessage] = useState<string | null>(null)
  const closed = useRef(false)
  const close = () => {
    if (closed.current) return
    closed.current = true
    onClose()
  }
  const [retryNonce, setRetryNonce] = useState(0)

  useEffect(() => {
    let cancelled = false
    if (!launcher) {
      setPhase('unsupported')
      return
    }
    launcher
      .isEnabled()
      .then((enabled) => {
        if (!cancelled) setPhase(enabled ? 'ready' : 'disabled')
      })
      .catch(() => {
        if (!cancelled) {
          setPhase('error')
          setMessage('Rovo availability could not be checked. Try again from the Forge app.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [launcher, retryNonce])

  const launch = async () => {
    if (!launcher || busy) return
    onBusyChange(true)
    setMessage(null)
    try {
      await launcher.open({agentName: AGENT_NAME, agentKey: AGENT_KEY, prompt})
      // The native Rovo panel is open; the launcher must not keep covering the
      // dashboard. The launched phase remains as a no-button fallback if the
      // parent does not unmount this dialog.
      setPhase('launched')
      close()
    } catch {
      setPhase('error')
      setMessage('Rovo could not be opened for this request. Check that the agent is available on this site.')
    } finally {
      onBusyChange(false)
    }
  }

  return (
    <Modal title={AGENT_NAME} onClose={close}>
      <div className="tr-rovo">
        <img src={mark} alt="" width={44} height={44} />
        <div className="tr-rovo__body">
          <p className="tr-muted">Evidence-grounded automotive recall investigation assistant.</p>

          {phase === 'checking' ? <Loading label="Checking Rovo availability…" /> : null}

          {phase === 'unsupported' ? (
            <NoticeBox
              notice={{
                kind: 'info',
                text: 'Rovo integration is unavailable in this local preview.',
                recovery:
                  'Open TraceRivet inside Forge to launch the native TraceRivet Analyst agent. No AI answer is generated locally.',
              }}
            />
          ) : null}

          {phase === 'disabled' ? (
            <NoticeBox
              notice={{
                kind: 'info',
                text: 'Rovo is not enabled for this site.',
                recovery: 'Ask a site administrator to enable Rovo, then reopen this dialog.',
              }}
            />
          ) : null}

          {phase === 'ready' ? (
            <>
              <p>The agent will open with this bounded context:</p>
              <pre className="tr-rovo-prompt">{prompt}</pre>
              <button type="button" autoFocus={retryNonce > 0} className="tr-button tr-button--primary" onClick={launch} disabled={busy}>
                {busy ? 'Opening Rovo…' : `Open ${AGENT_NAME}`}
              </button>
            </>
          ) : null}

          {phase === 'launched' ? (
            <NoticeBox
              notice={{
                kind: 'success',
                text: 'Rovo chat was requested.',
                recovery: 'Continue the conversation in the Rovo sidebar. TraceRivet never fabricates an agent answer.',
              }}
            />
          ) : null}

          {phase === 'error' ? (
            <>
              <NoticeBox
                notice={{
                  kind: 'error',
                  text: message ?? 'Rovo could not be opened.',
                  recovery: 'Retry, or use the TraceRivet dashboard controls if the problem persists.',
                }}
              />
              {launcher ? (
                <button
                  type="button"
                  autoFocus
                  className="tr-button"
                  onClick={() => {
                    setPhase('checking')
                    setMessage(null)
                    setRetryNonce((value) => value + 1)
                  }}
                >
                  Retry
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
