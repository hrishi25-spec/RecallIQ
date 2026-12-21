import test from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {App} from '../src/App.tsx'
import {ErrorBoundary, Modal} from '../src/components/common.tsx'
import {SetupView} from '../src/components/SetupView.tsx'
import {ActionDialog} from '../src/components/ActionDialog.tsx'
import {
  act,
  all,
  button,
  click,
  deferred,
  fakeClient,
  failure,
  ok,
  render,
  resolveDeferred,
  setValue,
  submit,
  text,
} from './support.mjs'
import {
  baseline4471,
  baseline4472,
  createdReply,
  diffA,
  diffB,
  explainB202,
  historyReplies,
  lot4471,
  notReadyStatus,
  pendingReply,
  previewReply,
  readyStatus,
  snapshot2,
} from './fixtures.mjs'

const app = (props) => createElement(App, props)

test('overview renders the real engine snapshot without recomputing counts', async () => {
  const client = fakeClient({investigate: ok(baseline4471)})
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))

  assert.deepEqual(
    all(container, '.tr-count__value').map((element) => element.textContent),
    ['840', '160', '1,400']
  )
  assert.ok(container.textContent.includes('1,000'))
  assert.ok(container.textContent.includes('41.7%'))
  assert.ok(container.textContent.includes('EC-001'))
  assert.ok(container.textContent.includes('160 units'))
  assert.equal(client.calls.filter((call) => call.name === 'investigate').length, 1)
  await unmount()
})

test('first-run setup validates through the real setup form', async () => {
  const client = fakeClient({
    setupDemo: ok(readyStatus),
    status: ok(readyStatus),
  })
  const {container, unmount} = await render(app({client, initialStatus: notReadyStatus}))
  assert.ok(container.textContent.includes('Connect the recall workspace'))

  await setValue(container.querySelector('#setup-project'), 'RIQ')
  await setValue(container.querySelector('#setup-issue-type'), '10000')
  await setValue(container.querySelector('#setup-defect'), 'RIQ-1')
  await submit(container.querySelector('form'))

  assert.equal(client.calls[0].name, 'setupDemo')
  assert.deepEqual(client.calls[0].input, {
    projectKey: 'RIQ',
    issueTypeId: '10000',
    defectKey: 'RIQ-1',
    datasetVersion: 'v1',
    pageRefs: {},
  })
  assert.ok(container.textContent.includes('No investigation loaded'))
  await unmount()
})

test('a slow older investigation can never overwrite a newer result', async () => {
  const first = deferred()
  const second = deferred()
  const client = fakeClient({
    investigate: (input) => (input.lotId === '4471' ? first.promise : second.promise),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  const lotInput = all(container, '.tr-lot-form input')[2]
  const submitButton = container.querySelector('.tr-lot-form button[type="submit"]')
  await click(submitButton)
  await setValue(lotInput, '4472')
  await click(submitButton)

  await resolveDeferred(second, ok(baseline4472))
  await resolveDeferred(first, ok(baseline4471))
  assert.deepEqual(
    all(container, '.tr-count__value').map((element) => element.textContent),
    ['1,400', '160', '840']
  )
  await unmount()
})

test('forbidden results clear the previous investigation', async () => {
  const client = fakeClient({
    investigate: (input) =>
      input.lotId === '4471' ? ok(baseline4471) : failure('FORBIDDEN', 'You cannot see this project.', 'req-denied'),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  assert.ok(container.textContent.includes('840'))
  await setValue(all(container, '.tr-lot-form input')[2], '9999')
  await click(button(container, 'Investigate'))
  assert.ok(container.textContent.includes('No investigation loaded.'))
  assert.ok(container.textContent.includes('FORBIDDEN'))
  assert.ok(container.textContent.includes('req-denied'))
  await unmount()
})

test('ScopeLab keeps the saved snapshot and resets the hypothetical result', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    simulate: ok(diffA),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Compare outcomes'))
  assert.ok(container.textContent.includes('ScopeLab'))
  await click(button(container, 'Simulate outcome'))

  assert.ok(container.textContent.includes('Simulation · REC-103-A'))
  assert.ok(container.textContent.includes('Simulation result'))
  assert.ok(container.textContent.includes('Preview only'))
  assert.equal(button(container, 'Preview Jira evidence request').disabled, true)

  await click(button(container, 'Reset'))
  assert.ok(!container.textContent.includes('Simulation · REC-103-A'))
  assert.ok(container.textContent.includes('Saved baseline'))
  assert.equal(button(container, 'Preview Jira evidence request').disabled, false)
  await unmount()
})

test('history renders immutable revisions and gates the reviewer commit form', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    history: ok({revisions: [baseline4471]}),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  assert.ok(container.textContent.includes('Revision 1'))
  assert.ok(container.textContent.includes('Current head'))
  assert.ok(container.textContent.includes('Commit verified evidence'))
  await unmount()
})

test('a non-reviewer never receives the evidence commit form', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    history: ok({revisions: [baseline4471]}),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: {...readyStatus, reviewer: false}, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  assert.ok(!container.textContent.includes('Commit verified evidence'))
  assert.ok(container.textContent.includes('Only a configured TraceRivet reviewer'))
  await unmount()
})

test('Jira preview can be cancelled with zero create calls, then confirmed once', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: ok(previewReply),
    createAction: ok(createdReply),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))

  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  assert.ok(container.textContent.includes(previewReply.summary))
  assert.ok(container.textContent.includes('Gap population: 160 units'))
  await click(button(container, 'Cancel'))
  assert.equal(client.calls.filter((call) => call.name === 'createAction').length, 0)

  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Confirm and create Jira issue'))
  const creates = client.calls.filter((call) => call.name === 'createAction')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].input.confirmed, true)
  assert.equal(creates[0].input.previewId, previewReply.previewId)
  assert.equal(creates[0].input.subject.id, 'EC-001')
  assert.ok(container.textContent.includes('RIQ-101'))
  await unmount()
})

test('pending Jira outcomes show the correlation id and reconcile only on request', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: ok(previewReply),
    createAction: ok(pendingReply),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Confirm and create Jira issue'))
  assert.ok(container.textContent.includes(pendingReply.correlationId))
  assert.equal(client.calls.filter((call) => call.name === 'createAction').length, 1)
  await click(button(container, 'Reconcile now'))
  assert.equal(client.calls.filter((call) => call.name === 'createAction').length, 2)
  await unmount()
})

test('trace view renders backend edges and groups permitted sources', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    explain: ok(explainB202),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  const batchButton = all(container, 'tbody button').find((element) => element.textContent === 'B-202')
  await click(batchButton)
  await click(button(container, 'Trace & evidence'))

  assert.equal(client.calls.find((call) => call.name === 'explain').input.batchId, 'B-202')
  assert.ok(container.textContent.includes('Manufacturing trace'))
  assert.ok(container.textContent.includes('Evidence references'))
  assert.ok(container.textContent.includes('Jira defects'))
  assert.ok(container.textContent.includes('Physical records'))
  assert.ok(container.textContent.includes('Not provided'))
  assert.ok(!container.textContent.includes('NEG-01'))
  assert.ok(!container.textContent.includes('BC-BOLT-2'))
  await unmount()
})

test('Rovo dialog reports its unavailable state, closes with Escape and restores focus', async () => {
  const client = fakeClient({})
  const {container, unmount} = await render(app({client, initialStatus: readyStatus}))
  const trigger = button(container, 'Ask Rovo')
  trigger.focus()
  await click(trigger)
  assert.ok(container.textContent.includes('unavailable in this local preview'))
  assert.ok(!container.textContent.includes('Why is B-202 uncertain?'))

  await actEscape()
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.equal(document.activeElement, trigger)
  await unmount()
})

test('stale evidence commits are reported, refreshed and never silently resubmitted', async () => {
  let investigations = 0
  let histories = 0
  const client = fakeClient({
    investigate: () => ok(++investigations === 1 ? baseline4471 : snapshot2),
    history: () => ok({revisions: ++histories === 1 ? [baseline4471] : [snapshot2, baseline4471]}),
    commitEvidence: failure('STALE_REVISION', 'Reload the latest revision before retrying.', 'req-stale'),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  await setValue(container.querySelector('textarea'), 'Reviewed the verified consumption record')
  await click(container.querySelector('input[type="checkbox"]'))
  await click(button(container, 'Commit verified evidence'))

  assert.equal(client.calls.filter((call) => call.name === 'commitEvidence').length, 1)
  assert.ok(container.textContent.includes('STALE_REVISION'))
  assert.ok(container.textContent.includes('req-stale'))
  // The authoritative head was refreshed rather than left stale.
  assert.equal(client.calls.filter((call) => call.name === 'investigate').length, 2)
  assert.ok(container.textContent.includes('Revision 2'))
  const archived = all(container, '.tr-revision-item').find((item) => item.textContent.includes('Revision 1'))
  await click(archived)
  assert.ok(container.textContent.includes('Archived · read-only'))
  await unmount()
})

test('a discarded in-flight simulation cannot reappear', async () => {
  let simulations = 0
  const second = deferred()
  const client = fakeClient({
    investigate: ok(baseline4471),
    simulate: () => {
      simulations++
      return simulations === 1 ? ok(diffA) : second.promise
    },
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Compare outcomes'))
  await click(button(container, 'Simulate outcome'))
  assert.ok(container.textContent.includes('Simulation · REC-103-A'))

  await click(button(container, 'Simulate outcome'))
  await click(button(container, 'Reset'))
  await resolveDeferred(second, ok(diffB))

  assert.ok(!container.textContent.includes('Simulation · REC-103-B'))
  assert.ok(container.textContent.includes('Saved baseline'))
  await unmount()
})

test('a successful evidence commit installs the new head', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    history: ok({revisions: [baseline4471]}),
    commitEvidence: ok({snapshot: snapshot2, diff: diffB}),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  await setValue(container.querySelector('textarea'), 'Reviewed the verified consumption record')
  await click(container.querySelector('input[type="checkbox"]'))
  await click(button(container, 'Commit verified evidence'))

  assert.ok(container.textContent.includes('Revision 2 saved'))
  assert.ok(container.textContent.includes('Revision 2'))
  await unmount()
})

test('trace warnings from the resolver are shown, never dropped', async () => {
  const warning = 'One or more configured Confluence records are unavailable.'
  const client = fakeClient({
    investigate: ok(baseline4471),
    explain: ok(explainB202, [warning]),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Trace & evidence'))
  assert.ok(container.textContent.includes(warning))
  await unmount()
})

test('modal focus is trapped and restored', async () => {
  let closed = false
  const {container, unmount} = await render(
    createElement(
      Modal,
      {title: 'Focus test', onClose: () => (closed = true)},
      createElement('button', null, 'One'),
      createElement('button', null, 'Two')
    )
  )
  const buttons = all(container, 'button')
  const dialog = container.querySelector('[role="dialog"]')
  dialog.focus()
  await pressKey('Tab')
  assert.equal(document.activeElement, buttons[0])
  dialog.focus()
  await pressKey('Tab', true)
  assert.equal(document.activeElement, buttons.at(-1))
  buttons[buttons.length - 1].focus()
  await pressKey('Tab')
  assert.equal(document.activeElement, buttons[0])
  await pressKey('Tab', true)
  assert.equal(document.activeElement, buttons[buttons.length - 1])
  await pressKey('Escape')
  assert.equal(closed, true)
  await unmount()
})

test('confirmation is single-flight while a create is pending', async () => {
  const pending = deferred()
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: ok(previewReply),
    createAction: () => pending.promise,
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Confirm and create Jira issue'))
  await click(button(container, 'Confirming…'))
  assert.equal(client.calls.filter((call) => call.name === 'createAction').length, 1)
  await resolveDeferred(pending, ok(createdReply))
  assert.ok(container.textContent.includes('RIQ-101'))
  await unmount()
})

test('an unknown create outcome exposes the correlation id and manual reconcile', async () => {
  const unknown = {status: 'unknown', correlationId: 'recalliq-0123456789abcdef'}
  let creates = 0
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: ok(previewReply),
    createAction: () => ok(++creates === 1 ? unknown : createdReply),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Confirm and create Jira issue'))
  assert.ok(container.textContent.includes(unknown.correlationId))
  await click(button(container, 'Reconcile now'))
  assert.equal(client.calls.filter((call) => call.name === 'createAction').length, 2)
  assert.ok(container.textContent.includes('RIQ-101'))
  await unmount()
})

test('an expired preview can be refreshed for the same action', async () => {
  let previews = 0
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: () =>
      ++previews === 1
        ? failure('INVALID_INPUT', 'This action preview expired. Generate a new preview.')
        : ok(previewReply),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Refresh preview'))
  assert.equal(client.calls.filter((call) => call.name === 'previewAction').length, 2)
  assert.ok(container.textContent.includes(previewReply.summary))
  await unmount()
})

async function pressKey(key, shiftKey = false) {
  await act(async () => {
    document.dispatchEvent(new window.KeyboardEvent('keydown', {key, shiftKey, bubbles: true}))
  })
}

async function actEscape() {
  const {act} = await import('./support.mjs')
  await act(async () => {
    document.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
  })
}

test('the error boundary hides a malformed response behind a safe recovery state', async () => {
  const original = console.error
  console.error = () => {}
  function Boom() {
    throw new Error('private payload detail')
  }
  const {container, unmount} = await render(
    createElement(ErrorBoundary, null, createElement(Boom))
  )
  console.error = original
  assert.ok(container.textContent.includes('could not render this response'))
  assert.ok(!container.textContent.includes('private payload'))
  await unmount()
})

test('F-01 a completed simulation blocks evidence commits from history', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    simulate: ok(diffA),
    history: ok({revisions: [baseline4471]}),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Compare outcomes'))
  await click(button(container, 'Simulate outcome'))
  assert.ok(container.textContent.includes('Simulation · REC-103-A'))

  await click(button(container, 'Decision history'))
  assert.ok(container.textContent.includes('Simulation active'))
  assert.equal(button(container, 'Commit verified evidence'), null)
  assert.equal(client.calls.filter((call) => call.name === 'commitEvidence').length, 0)
  await unmount()
})

test('F-06 overview never mixes a simulated aggregate with canonical batches', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    simulate: ok(diffA),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Compare outcomes'))
  await click(button(container, 'Simulate outcome'))
  await click(button(container, 'Investigation'))

  assert.match(container.querySelector('.tr-scope-number').textContent, /^1,000/)
  const row = all(container, 'tbody tr').find((item) => item.textContent.includes('B-202'))
  assert.ok(row.textContent.includes('60'))
  assert.ok(row.textContent.includes('100'))
  assert.ok(container.textContent.includes('Simulation · REC-103-A'))
  await unmount()
})

test('F-02 verified history advances the authoritative head before a commit', async () => {
  const advanced = {
    ...baseline4471,
    revision: 2,
    parent: 1,
    reviewerId: 'user-1',
    reason: 'Externally advanced head',
  }
  const client = fakeClient({
    investigate: ok(baseline4471),
    history: ok({revisions: [advanced, baseline4471]}),
    commitEvidence: ok({snapshot: advanced, diff: {before: baseline4471.counts, after: advanced.counts, changedIds: []}}),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  const revisionTwo = all(container, '.tr-revision-item').find((item) => item.textContent.includes('Revision 2'))
  await click(revisionTwo)
  assert.ok(container.textContent.includes('Current head'))

  await setValue(container.querySelector('textarea'), 'Reviewed the advanced head')
  await click(container.querySelector('input[type="checkbox"]'))
  await click(button(container, 'Commit verified evidence'))
  const commit = client.calls.find((call) => call.name === 'commitEvidence')
  assert.equal(commit.input.expectedRevision, 2)
  assert.equal(commit.input.investigationId, baseline4471.investigationId)
  await unmount()
})

test('F-02 an older history response cannot overwrite a newer revision', async () => {
  const pendingHistory = deferred()
  let investigations = 0
  const client = fakeClient({
    investigate: () => ok(++investigations === 1 ? baseline4471 : snapshot2),
    history: () => pendingHistory.promise,
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  await click(container.querySelector('.tr-lot-form button[type="submit"]'))
  await resolveDeferred(pendingHistory, ok({revisions: [baseline4471]}))

  await click(button(container, 'Decision history'))
  assert.ok(container.textContent.includes('Saved history is older than the current revision 2'))
  await click(button(container, 'Investigation'))
  assert.match(container.querySelector('.tr-scope-number').textContent, /^840/)
  await unmount()
})

test('F-03 an expired create token is invalidated and recovered by a fresh preview', async () => {
  let previews = 0
  let phase = 'unknown'
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: () =>
      ok({...previewReply, previewId: (++previews === 1 ? 'a' : 'b').repeat(48)}),
    createAction: () => {
      if (phase === 'expired') {
        return failure('INVALID_INPUT', 'This action preview expired. Generate a new preview.')
      }
      if (phase === 'reconcile') {
        return ok({status: 'existing', issueKey: 'RIQ-101', url: 'https://example.atlassian.net/browse/RIQ-101'})
      }
      return ok({status: 'unknown', correlationId: 'recalliq-0123456789abcdef'})
    },
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Confirm and create Jira issue'))
  assert.ok(container.textContent.includes('recalliq-0123456789abcdef'))

  phase = 'expired'
  await click(button(container, 'Reconcile now'))
  assert.ok(container.textContent.includes('recalliq-0123456789abcdef'))
  assert.equal(button(container, 'Confirm and create Jira issue'), null)
  assert.ok(button(container, 'Refresh preview'))

  await click(button(container, 'Refresh preview'))
  assert.equal(previews, 2)
  phase = 'reconcile'
  await click(button(container, 'Reconcile now'))
  const creates = client.calls.filter((call) => call.name === 'createAction')
  assert.equal(creates.length, 3)
  assert.equal(creates[0].input.previewId, 'a'.repeat(48))
  assert.equal(creates[1].input.previewId, 'a'.repeat(48))
  assert.equal(creates[2].input.previewId, 'b'.repeat(48))
  for (const call of creates) {
    assert.deepEqual(call.input.ref, creates[0].input.ref)
    assert.deepEqual(call.input.subject, creates[0].input.subject)
    assert.equal(call.input.projectKey, creates[0].input.projectKey)
    assert.equal(call.input.type, creates[0].input.type)
  }
  assert.ok(container.textContent.includes('RIQ-101'))
  await unmount()
})

test('F-04 a failed status request offers retry and never implies setup', async () => {
  let attempts = 0
  const warning = 'Stored TraceRivet configuration is unavailable. Contact the TraceRivet administrator.'
  const client = fakeClient({
    status: () => {
      attempts++
      return attempts === 1
        ? failure('SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable.', 'req-status')
        : ok({...readyStatus, confluence: 'partial'}, [warning])
    },
  })
  const {container, unmount} = await render(app({client}))
  assert.ok(container.textContent.includes('Installation status could not be read.'))
  assert.ok(container.textContent.includes('req-status'))
  assert.ok(!container.textContent.includes('Workspace configuration'))

  await click(container.querySelector('[aria-label="Dismiss message"]'))
  assert.ok(container.textContent.includes('Installation status could not be read.'))
  assert.ok(button(container, 'Retry status'))
  assert.ok(!container.textContent.includes('Connecting to TraceRivet…'))

  await click(button(container, 'Retry status'))
  assert.equal(attempts, 2)
  assert.ok(container.textContent.includes('Recall investigation'))
  assert.ok(container.textContent.includes(warning))
  assert.ok(container.textContent.includes('Confluence: partial'))
  assert.ok(container.textContent.includes('Dataset readiness: ready'))
  await unmount()
})

test('F-05 setup disables privileged submission when eligibility is unknown', async () => {
  const client = fakeClient({})
  const {container, unmount} = await render(
    createElement(SetupView, {
      client,
      status: {...notReadyStatus, reviewer: true},
      warnings: ['Installation health could not be verified.'],
      eligibilityKnown: false,
      onConfigured: () => {},
    })
  )
  assert.equal(button(container, 'Save configuration').disabled, true)
  assert.ok(container.textContent.includes('Installation eligibility is not verified.'))
  assert.ok(container.textContent.includes('Installation health could not be verified.'))
  await unmount()
})

test('F-05 setup retries an unavailable Jira administrator check through the real status path', async () => {
  let calls = 0
  const client = fakeClient({
    status: () => {
      calls++
      return ok({...notReadyStatus, reviewer: true, reviewerCheck: 'verified'})
    },
  })
  const {container, unmount} = await render(
    app({
      client,
      initialStatus: {...notReadyStatus, reviewer: false, reviewerCheck: 'unavailable'},
    })
  )
  assert.ok(container.textContent.includes('Jira administrator permission could not be checked.'))
  assert.equal(button(container, 'Save configuration').disabled, true)
  await click(button(container, 'Retry permission check'))
  assert.equal(calls, 1)
  assert.ok(container.textContent.includes('eligible to configure this installation'))
  assert.equal(button(container, 'Save configuration').disabled, false)
  await unmount()
})

test('F-05 setup distinguishes a denied administrator from an unavailable check', async () => {
  const {container, unmount} = await render(
    createElement(SetupView, {
      client: fakeClient({}),
      status: {...notReadyStatus, reviewer: false, reviewerCheck: 'denied'},
      warnings: [],
      eligibilityKnown: true,
      onConfigured: () => {},
    })
  )
  assert.ok(container.textContent.includes('does not hold the global Jira Administer permission'))
  assert.ok(!container.textContent.includes('could not be checked'))
  assert.equal(button(container, 'Retry permission check'), null)
  await unmount()
})

test('F-01 Jira actions stay disabled while a simulation is in flight', async () => {
  const pending = deferred()
  const client = fakeClient({
    investigate: ok(baseline4471),
    simulate: () => pending.promise,
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Compare outcomes'))
  await click(button(container, 'Simulate outcome'))
  assert.equal(button(container, 'Preview Jira evidence request').disabled, true)
  await resolveDeferred(pending, ok(diffA))
  assert.equal(button(container, 'Preview Jira evidence request').disabled, true)
  await click(button(container, 'Reset'))
  assert.equal(button(container, 'Preview Jira evidence request').disabled, false)
  await unmount()
})

test('F-01 the action dialog refuses creation when writes are blocked', async () => {
  const client = fakeClient({previewAction: ok(previewReply)})
  const {container, unmount} = await render(
    createElement(ActionDialog, {
      client,
      base: {
        ref: {investigationId: baseline4471.investigationId, revision: 1},
        subject: {kind: 'gap', id: 'EC-001'},
        type: 'evidence',
      },
      initialProjectKey: 'RIQ',
      writesBlocked: true,
      onProjectKey: () => {},
      onClose: () => {},
    })
  )
  await click(button(container, 'Generate preview'))
  assert.equal(button(container, 'Confirm and create Jira issue').disabled, true)
  assert.equal(client.calls.filter((call) => call.name === 'createAction').length, 0)
  await unmount()
})

test('F-02 a late history reply cannot erase a freshly committed revision', async () => {
  const lateHistory = deferred()
  const pendingCommit = deferred()
  let historyCalls = 0
  const client = fakeClient({
    investigate: ok(baseline4471),
    history: () => {
      historyCalls++
      return historyCalls === 1 ? ok({revisions: [baseline4471]}) : lateHistory.promise
    },
    commitEvidence: () => pendingCommit.promise,
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  await setValue(container.querySelector('textarea'), 'Reviewed the verified consumption record')
  await click(container.querySelector('input[type="checkbox"]'))
  await click(button(container, 'Commit verified evidence'))

  await click(button(container, 'Investigation'))
  await click(button(container, 'Decision history'))
  await resolveDeferred(pendingCommit, ok({snapshot: snapshot2, diff: diffB}))
  await resolveDeferred(lateHistory, ok({revisions: [baseline4471]}))

  const items = all(container, '.tr-revision-item').map((item) => item.textContent)
  assert.ok(items.some((item) => item.includes('Revision 2')), items.join(' | '))
  await unmount()
})

test('F-04 a failed status refresh keeps its diagnostics on the main screen', async () => {
  let statusCalls = 0
  const client = fakeClient({
    status: () => {
      statusCalls++
      return statusCalls === 1
        ? ok(notReadyStatus)
        : failure('SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable.', 'req-refresh')
    },
    setupDemo: ok(readyStatus),
  })
  const {container, unmount} = await render(app({client}))
  await setValue(container.querySelector('#setup-project'), 'RIQ')
  await setValue(container.querySelector('#setup-issue-type'), '10000')
  await setValue(container.querySelector('#setup-defect'), 'RIQ-1')
  await submit(container.querySelector('form'))

  assert.equal(statusCalls, 2)
  assert.ok(container.textContent.includes('Jira is temporarily unavailable.'))
  assert.ok(container.textContent.includes('req-refresh'))
  assert.ok(container.textContent.includes('Status unverified'))
  await unmount()
})

test('F-06 Compare outcomes returns to the canonical snapshot first', async () => {
  const client = fakeClient({
    investigate: ok(baseline4471),
    simulate: ok(diffA),
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Compare outcomes'))
  await click(button(container, 'Simulate outcome'))
  assert.ok(container.textContent.includes('Simulation · REC-103-A'))
  await click(button(container, 'Investigation'))
  await click(button(container, 'Compare outcomes'))
  assert.ok(!container.textContent.includes('Simulation · REC-103-A'))
  assert.match(container.querySelector('.tr-scope-number').textContent, /^1,000/)
  await unmount()
})

test('F-03 changing the project key keeps correlation but disables refresh', async () => {
  let phase = 'unknown'
  const client = fakeClient({
    investigate: ok(baseline4471),
    previewAction: ok(previewReply),
    createAction: () => {
      if (phase === 'expired') {
        return failure('INVALID_INPUT', 'This action preview expired. Generate a new preview.')
      }
      return ok({status: 'unknown', correlationId: 'recalliq-0123456789abcdef'})
    },
  })
  const {container, unmount} = await render(
    app({client, initialStatus: readyStatus, initialLot: lot4471, initialProjectKey: 'RIQ'})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Preview Jira evidence request'))
  await click(button(container, 'Generate preview'))
  await click(button(container, 'Confirm and create Jira issue'))

  phase = 'expired'
  await click(button(container, 'Reconcile now'))
  await click(button(container, 'Change project key'))
  assert.ok(container.textContent.includes('recalliq-0123456789abcdef'))
  assert.equal(button(container, 'Refresh preview').disabled, true)
  await unmount()
})

test('Ask Rovo launches the native agent with the current investigation context', async () => {
  const launches = []
  const launcher = {
    async isEnabled() {
      return true
    },
    async open(payload) {
      launches.push(payload)
    },
  }
  const client = fakeClient({investigate: ok(baseline4471)})
  const {container, unmount} = await render(
    app({client, rovo: launcher, initialStatus: readyStatus, initialLot: lot4471})
  )
  await click(button(container, 'Investigate'))
  await click(button(container, 'Ask Rovo'))
  await act(async () => {})
  const prompt = container.querySelector('.tr-rovo-prompt').textContent
  assert.ok(prompt.includes(baseline4471.investigationId))
  assert.ok(prompt.includes('Saved revision: 1'))
  await click(button(container, 'Open TraceRivet Analyst'))
  assert.equal(launches.length, 1)
  assert.equal(launches[0].agentName, 'TraceRivet Analyst')
  assert.equal(launches[0].agentKey, 'tracerivet-analyst')
  assert.ok(launches[0].prompt.includes(baseline4471.investigationId))
  await unmount()
})

test('both shell launchers target the selected archive only in history and restore focus', async () => {
  const prompts = []
  const rovo = {async isEnabled() {return true}, async open({prompt}) {prompts.push(prompt)}}
  const client = fakeClient({investigate: ok(snapshot2), history: ok({revisions: historyReplies})})
  const {container, unmount} = await render(app({client, rovo, initialStatus: readyStatus, initialLot: lot4471}))
  await click(button(container, 'Investigate'))
  await click(button(container, 'Decision history'))
  assert.ok(!container.textContent.includes(snapshot2.reviewerId))
  await click(button(container, 'Revision 1'))
  assert.match(container.textContent, /Archived · head 2/)
  for (const label of ['Ask Rovo', 'TraceRivet Analyst']) {
    const trigger = button(container, label)
    trigger.focus()
    await click(trigger)
    await click(button(container, 'Open TraceRivet Analyst'))
    assert.equal(container.querySelector('[role="dialog"]'), null)
    assert.equal(document.activeElement, trigger)
    assert.match(prompts.at(-1), /Saved revision: 1\./)
  }
  await click(button(container, 'Investigation'))
  await click(button(container, 'Ask Rovo'))
  await click(button(container, 'Open TraceRivet Analyst'))
  assert.match(prompts.at(-1), /Saved revision: 2\./)
  await unmount()
})

test('gap, trace and ScopeLab launchers send bounded context and dismiss after success', async () => {
  const prompts = []
  const rovo = {async isEnabled() {return true}, async open({prompt}) {prompts.push(prompt)}}
  const client = fakeClient({investigate: ok(baseline4471), explain: ok(explainB202), simulate: ok(diffA)})
  const {container, unmount} = await render(app({client, rovo, initialStatus: readyStatus, initialLot: lot4471}))
  const explain = async () => {
    await click(button(container, 'Explain with Rovo'))
    await click(button(container, 'Open TraceRivet Analyst'))
    assert.equal(container.querySelector('[role="dialog"]'), null)
    assert.ok(prompts.at(-1).includes(baseline4471.investigationId))
    assert.match(prompts.at(-1), /Saved revision: 1\./)
  }
  await click(button(container, 'Investigate'))
  await explain()
  assert.match(prompts.at(-1), /B-202.*EC-001/)
  await click(button(container, 'B-202'))
  await click(button(container, 'Trace & evidence'))
  await explain()
  assert.match(prompts.at(-1), /Finished batch: B-202/)
  await click(button(container, 'ScopeLab'))
  await explain()
  assert.match(prompts.at(-1), /EC-001/)
  await click(button(container, 'Simulate outcome'))
  await explain()
  assert.match(prompts.at(-1), /REC-103-A.*hypothetical simulation/)
  assert.equal(prompts.length, 4)
  await unmount()
})

test('a pending Rovo launch remains single-flight after Escape and reopening from another trigger', async () => {
  const pending = deferred()
  let calls = 0
  const rovo = {async isEnabled() {return true}, open() {calls++; return pending.promise}}
  const {container, unmount} = await render(app({client: fakeClient(), rovo, initialStatus: readyStatus}))
  await click(button(container, 'Ask Rovo'))
  await click(button(container, 'Open TraceRivet Analyst'))
  await click(button(container, 'Opening Rovo'))
  await actEscape()
  await click(button(container, 'TraceRivet Analyst'))
  assert.equal(button(container, 'Opening Rovo').disabled, true)
  await click(button(container, 'Opening Rovo'))
  assert.equal(calls, 1)
  await resolveDeferred(pending)
  assert.ok(container.querySelector('[role="dialog"]'))
  assert.equal(button(container, 'Open TraceRivet Analyst').disabled, false)
  await unmount()
})
