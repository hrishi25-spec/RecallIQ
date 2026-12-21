import {useState, type FormEvent} from 'react'
import type {Config, Status} from '../../../../src/shared/contracts'
import {failureNotice, Chip, Field, NoticeBox} from './common'
import type {Client, Notice, SetupFormValue} from '../types'

const EMPTY: SetupFormValue = {
  projectKey: '',
  issueTypeId: '',
  defectKey: '',
  datasetVersion: '',
  pageRefs: {sop: '', deviation: '', change: ''},
}

export function SetupView({
  client,
  status,
  warnings,
  eligibilityKnown,
  onConfigured,
  onCancel,
  onRetryStatus,
}: {
  client: Client
  status: Status | null
  warnings: string[]
  eligibilityKnown: boolean
  onConfigured: (status: Status, projectKey: string, warnings: string[]) => void
  onCancel?: () => void
  onRetryStatus?: () => void
}) {
  const [form, setForm] = useState<SetupFormValue>({
    ...EMPTY,
    datasetVersion: status?.datasetVersion ?? 'v1',
  })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)

  const set = (field: keyof Omit<SetupFormValue, 'pageRefs'>, value: string) =>
    setForm((current) => ({...current, [field]: value}))
  const setPage = (field: keyof SetupFormValue['pageRefs'], value: string) =>
    setForm((current) => ({...current, pageRefs: {...current.pageRefs, [field]: value}}))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const payload: Config = {
      projectKey: form.projectKey.trim(),
      issueTypeId: form.issueTypeId.trim(),
      defectKey: form.defectKey.trim(),
      datasetVersion: form.datasetVersion.trim(),
      pageRefs: Object.fromEntries(
        Object.entries(form.pageRefs).filter(([, value]) => value.trim().length > 0)
      ) as Config['pageRefs'],
    }
    setBusy(true)
    setNotice(null)
    try {
      const reply = await client.call('setupDemo', payload)
      if (reply.ok) {
        onConfigured(reply.data, payload.projectKey, reply.warnings)
      } else {
        setNotice(failureNotice(reply.code, reply.recovery, reply.requestId))
      }
    } catch {
      setNotice({
        kind: 'error',
        text: 'TraceRivet could not reach the backend.',
        recovery: 'Check that the app is running inside Forge, then try again.',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="tr-main">
      <div className="tr-page-heading">
        <div>
          <div className="tr-eyebrow">TraceRivet / Setup</div>
          <h1>Connect the recall workspace</h1>
          <p>Map the Jira project and evidence sources this installation may read. Setup is idempotent.</p>
        </div>
        {onCancel ? (
          <button type="button" className="tr-button tr-button--secondary" onClick={onCancel}>
            Back to investigation
          </button>
        ) : null}
      </div>

      <div className="tr-setup-grid">
        <section className="tr-card tr-card--pad" aria-labelledby="setup-status">
          <h2 id="setup-status">Installation status</h2>
          {status ? (
            <>
              <div className="tr-chip-row">
                <Chip tone={status.ready ? 'good' : 'warn'}>{status.ready ? 'Ready' : 'Not ready'}</Chip>
                <Chip tone={status.reviewer ? 'good' : 'neutral'}>{status.reviewer ? 'Reviewer' : 'Not a reviewer'}</Chip>
                <Chip tone={status.canCreate ? 'good' : 'warn'}>{status.canCreate ? 'Can create Jira issues' : 'Cannot create Jira issues'}</Chip>
                <Chip tone={status.jira === 'live' ? 'good' : 'warn'}>Jira: {status.jira}</Chip>
                <Chip tone={status.confluence === 'live' ? 'good' : status.confluence === 'partial' ? 'warn' : 'neutral'}>
                  Confluence: {status.confluence}
                </Chip>
                <Chip tone="brand">{status.datasetVersion}</Chip>
              </div>
              <p className="tr-muted">
                Reviewer and create eligibility are enforced by the backend. Installing the app as a
                site administrator and holding global Administer Jira are separate checks; this
                panel only reflects the backend reply.
              </p>
              {warnings.length > 0 ? (
                <ul className="tr-health__warnings">
                  {warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <p className="tr-muted">Status has not loaded yet.</p>
          )}
        </section>

        <form className="tr-card tr-card--pad" onSubmit={submit} aria-labelledby="setup-form">
          <h2 id="setup-form">Workspace configuration</h2>
          {notice ? <NoticeBox notice={notice} onDismiss={() => setNotice(null)} /> : null}
          <div className="tr-form-grid">
            <Field label="Jira project key" htmlFor="setup-project" hint="Example: RIQ">
              <input id="setup-project" value={form.projectKey} onChange={(event) => set('projectKey', event.target.value)} required autoComplete="off" />
            </Field>
            <Field label="Issue type ID" htmlFor="setup-issue-type" hint="A standard issue type in that project">
              <input id="setup-issue-type" value={form.issueTypeId} onChange={(event) => set('issueTypeId', event.target.value)} required autoComplete="off" />
            </Field>
            <Field label="Jira defect key" htmlFor="setup-defect" hint="Example: RIQ-1">
              <input id="setup-defect" value={form.defectKey} onChange={(event) => set('defectKey', event.target.value)} required autoComplete="off" />
            </Field>
            <Field label="Dataset version" htmlFor="setup-dataset">
              <input id="setup-dataset" value={form.datasetVersion} onChange={(event) => set('datasetVersion', event.target.value)} required autoComplete="off" />
            </Field>
            <Field label="SOP page ID (optional)" htmlFor="setup-sop">
              <input id="setup-sop" inputMode="numeric" value={form.pageRefs.sop} onChange={(event) => setPage('sop', event.target.value)} autoComplete="off" />
            </Field>
            <Field label="Deviation page ID (optional)" htmlFor="setup-deviation">
              <input id="setup-deviation" inputMode="numeric" value={form.pageRefs.deviation} onChange={(event) => setPage('deviation', event.target.value)} autoComplete="off" />
            </Field>
            <Field label="Change order page ID (optional)" htmlFor="setup-change">
              <input id="setup-change" inputMode="numeric" value={form.pageRefs.change} onChange={(event) => setPage('change', event.target.value)} autoComplete="off" />
            </Field>
          </div>
          <div className="tr-form-actions">
            <button
              type="submit"
              className="tr-button tr-button--primary"
              disabled={busy || !eligibilityKnown || status?.reviewer === false}
            >
              {busy ? 'Saving…' : 'Save configuration'}
            </button>
            {(!eligibilityKnown || status?.reviewerCheck === 'unavailable') && onRetryStatus ? (
              <button type="button" className="tr-button" onClick={onRetryStatus}>
                Retry permission check
              </button>
            ) : null}
            <small>{setupHint(status, eligibilityKnown)}</small>
          </div>
        </form>
      </div>
    </main>
  )
}

function setupHint(status: Status | null, eligibilityKnown: boolean): string {
  if (!eligibilityKnown) return 'Installation eligibility is not verified. Retry status before configuring.'
  switch (status?.reviewerCheck) {
    case 'unavailable':
      return 'Jira administrator permission could not be checked. Retry the permission check.'
    case 'denied':
      return 'Your account does not hold the global Jira Administer permission. Ask a Jira administrator to grant it.'
    case 'legacy':
      return 'This installation uses the legacy allowlist reviewer policy. Administrator-led setup cannot take it over.'
    case 'disabled':
      return 'Administrator-led setup is disabled for this deployment. Ask the TraceRivet team to add your account to the reviewer allowlist.'
    default:
      return status?.reviewer
        ? 'Your account is eligible to configure this installation.'
        : 'Setup requires a TraceRivet reviewer or a verified Jira administrator.'
  }
}
