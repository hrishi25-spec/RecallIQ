import {JSDOM} from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'https://example.atlassian.net/',
  pretendToBeVisual: true,
})

const expose = (name, value) => {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true})
}

expose('window', dom.window)
expose('document', dom.window.document)
expose('navigator', dom.window.navigator)
expose('localStorage', dom.window.localStorage)
for (const name of [
  'HTMLElement',
  'HTMLInputElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'SVGElement',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'CustomEvent',
  'getComputedStyle',
]) {
  expose(name, dom.window[name])
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

export {dom}
