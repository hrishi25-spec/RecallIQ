import './dom.mjs'
import {act} from 'react-dom/test-utils'
import {createRoot} from 'react-dom/client'

export function ok(data, warnings = [], requestId = 'req-test') {
  return {requestId, warnings, ok: true, data}
}

export function failure(code, recovery = 'Try again.', requestId = 'req-test') {
  return {requestId, warnings: [], ok: false, code, recovery}
}

// Handlers may be a value or (input, calls) => reply. Every resolver call is
// recorded so tests can assert exactly which backend operations happened.
export function fakeClient(handlers = {}) {
  const calls = []
  return {
    calls,
    async call(name, input) {
      calls.push({name, input})
      const handler = handlers[name]
      if (handler === undefined) throw new Error(`unexpected resolver call: ${name}`)
      return typeof handler === 'function' ? handler(input, calls) : handler
    },
  }
}

export function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return {promise, resolve, reject}
}

export async function render(ui) {
  const container = document.getElementById('root')
  container.innerHTML = ''
  const root = createRoot(container)
  await act(async () => {
    root.render(ui)
  })
  return {
    container,
    root,
    async rerender(next) {
      await act(async () => root.render(next))
    },
    async unmount() {
      await act(async () => root.unmount())
    },
  }
}

export function all(container, selector) {
  return [...container.querySelectorAll(selector)]
}

export function text(container, selector, value) {
  return all(container, selector).find((element) => element.textContent?.includes(value)) ?? null
}

export function button(container, label) {
  return all(container, 'button').find((element) => element.textContent?.trim().includes(label)) ?? null
}

export async function click(element) {
  if (!element) throw new Error('click target not found')
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent('click', {bubbles: true, cancelable: true}))
  })
}

export async function setValue(element, value) {
  if (!element) throw new Error('input not found')
  const prototype =
    element instanceof window.HTMLSelectElement
      ? window.HTMLSelectElement.prototype
      : element instanceof window.HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(
      new window.Event(element instanceof window.HTMLSelectElement ? 'change' : 'input', {bubbles: true})
    )
  })
}

export async function submit(form) {
  if (!form) throw new Error('form not found')
  await act(async () => {
    form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}))
  })
}

export async function resolveDeferred(handle, value) {
  await act(async () => {
    handle.resolve(value)
    await handle.promise
  })
}

export {act}
