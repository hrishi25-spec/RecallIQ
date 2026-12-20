import test from 'node:test'
import {createElement} from 'react'
import assert from 'node:assert/strict'
import {RovoDialog} from '../src/components/RovoDialog.tsx'
import {AGENT_KEY, AGENT_NAME, contextPrompt, createRovoLauncher} from '../src/rovo.ts'
import {act, button, click, render} from './support.mjs'

function dialog(props) {
  return createElement(RovoDialog, {busy: false, onBusyChange: () => {}, ...props})
}

function launcher(overrides = {}) {
  const calls = []
  return {
    calls,
    async isEnabled() {
      return overrides.enabled ?? true
    },
    async open(payload) {
      if (overrides.reject) throw new Error('bridge rejected')
      calls.push(payload)
    },
  }
}

test('the launcher forwards the documented Forge agent payload', async () => {
  const calls = []
  const launcher = createRovoLauncher({
    async isEnabled() {
      return true
    },
    async open(payload) {
      calls.push(payload)
    },
  })
  assert.equal(await launcher.isEnabled(), true)
  await launcher.open({agentName: AGENT_NAME, agentKey: AGENT_KEY, prompt: 'Investigation: INV-0123456789abcdef.'})
  assert.deepEqual(calls, [
    {
      type: 'forge',
      agentName: 'TraceRivet Analyst',
      agentKey: 'tracerivet-analyst',
      prompt: 'Investigation: INV-0123456789abcdef.',
    },
  ])
})

test('context prompts carry minimal identifiers only', () => {
  const prompt = contextPrompt({
    intent: 'explain this evidence gap',
    investigationId: 'INV-0123456789abcdef',
    revision: 2,
    batchId: 'B-202',
    gapId: 'EC-001',
    outcomeId: 'REC-103-B',
    simulation: true,
  })
  for (const value of ['INV-0123456789abcdef', 'Saved revision: 2', 'B-202', 'EC-001', 'REC-103-B', 'hypothetical simulation']) {
    assert.ok(prompt.includes(value), value)
  }
  const general = contextPrompt({intent: 'assist', investigationId: 'bad id with spaces', revision: 9})
  assert.ok(!general.includes('bad id with spaces'))
  assert.ok(!general.includes('Saved revision'))
  assert.match(general, /No investigation is selected/)
})

test('the dialog launches the native agent once and dismisses itself', async () => {
  const fake = launcher()
  let closed = 0
  const {container, unmount} = await render(
    dialog({launcher: fake, prompt: 'Investigation: INV-0123456789abcdef.', onClose: () => {closed++}})
  )
  assert.ok(container.textContent.includes('Open TraceRivet Analyst'))
  await click(button(container, 'Open TraceRivet Analyst'))
  assert.deepEqual(fake.calls, [
    {
      agentName: 'TraceRivet Analyst',
      agentKey: 'tracerivet-analyst',
      prompt: 'Investigation: INV-0123456789abcdef.',
    },
  ])
  // The native panel is open, so the launcher closes itself...
  assert.equal(closed, 1)
  // ...and cannot launch a second time even if the parent keeps it mounted.
  assert.equal(button(container, 'Open TraceRivet Analyst'), null)
  await unmount()
})

test('the dialog reports disabled and unsupported Rovo states', async () => {
  const disabled = launcher({enabled: false})
  const first = await render(dialog({launcher: disabled, prompt: 'x', onClose: () => {}}))
  assert.ok(first.container.textContent.includes('Rovo is not enabled for this site'))
  await first.unmount()

  const second = await render(dialog({prompt: 'x', onClose: () => {}}))
  assert.ok(second.container.textContent.includes('unavailable in this local preview'))
  assert.ok(!second.container.textContent.includes('Rovo chat was requested'))
  await second.unmount()
})

test('a rejected launch is shown as an error, never as an answer', async () => {
  const fake = launcher({reject: true})
  const {container, unmount} = await render(
    dialog({launcher: fake, prompt: 'Investigation: INV-0123456789abcdef.', onClose: () => {}})
  )
  await click(button(container, 'Open TraceRivet Analyst'))
  assert.ok(container.textContent.includes('Rovo could not be opened'))
  assert.equal(document.activeElement, button(container, 'Retry'))
  await click(button(container, 'Retry'))
  assert.equal(document.activeElement, button(container, 'Open TraceRivet Analyst'))
  assert.ok(!container.textContent.includes('Rovo chat was requested'))
  await unmount()
})

test('retry rechecks Rovo availability instead of assuming it is ready', async () => {
  let checks = 0
  const flaky = {
    async isEnabled() {
      checks++
      if (checks === 1) throw new Error('availability unavailable')
      return true
    },
    async open() {},
  }
  const {container, unmount} = await render(
    dialog({launcher: flaky, prompt: 'x', onClose: () => {}})
  )
  assert.ok(container.textContent.includes('Rovo availability could not be checked'))
  assert.equal(button(container, 'Open TraceRivet Analyst'), null)
  await click(button(container, 'Retry'))
  await act(async () => {})
  assert.equal(checks, 2)
  assert.ok(button(container, 'Open TraceRivet Analyst'))
  await unmount()
})
