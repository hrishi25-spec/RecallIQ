import test, {afterEach} from 'node:test'
import {createElement} from 'react'
import assert from 'node:assert/strict'
import {InvestigationRef} from '../src/components/common.tsx'
import {act, button, click, render} from './support.mjs'

const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
  else delete navigator.clipboard
})

test('investigation reference distinguishes an archived revision and copies the id', async () => {
  let copied = null
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      async writeText(value) {
        copied = value
      },
    },
  })
  const {container, unmount} = await render(
    createElement(InvestigationRef, {investigationId: 'INV-0123456789abcdef', revision: 1, headRevision: 2})
  )
  assert.ok(container.textContent.includes('INV-0123456789abcdef'))
  assert.ok(container.textContent.includes('Revision 1'))
  assert.ok(container.textContent.includes('Archived'))
  assert.ok(container.textContent.includes('head 2'))
  await click(button(container, 'Copy'))
  await act(async () => {})
  assert.equal(copied, 'INV-0123456789abcdef')
  assert.ok(container.textContent.includes('Copied'))
  await unmount()
})

test('investigation reference does not mark the head as archived', async () => {
  const {container, unmount} = await render(
    createElement(InvestigationRef, {investigationId: 'INV-0123456789abcdef', revision: 2, headRevision: 2})
  )
  assert.ok(container.textContent.includes('Revision 2'))
  assert.ok(!container.textContent.includes('Archived'))
  await unmount()
})

test('denied clipboard access reports failure and leaves the ID available for manual copy', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {async writeText() {throw new Error('denied')}},
  })
  const {container, unmount} = await render(
    createElement(InvestigationRef, {investigationId: 'INV-0123456789abcdef', revision: 2})
  )
  const trigger = button(container, 'Copy')
  trigger.focus()
  await click(trigger)
  assert.equal(container.querySelector('[role="status"]').textContent, 'Copy failed')
  assert.equal(document.activeElement, trigger)
  assert.equal(document.querySelector('textarea'), null)
  assert.ok(container.textContent.includes('INV-0123456789abcdef'))
  await unmount()
})
