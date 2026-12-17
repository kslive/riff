// Prepended to a single agent-supplied script in a disposable dedicated worker.
// There are no application objects, credentials or WebView bindings in this scope.
'use strict'
const Cove = (() => {
  let state, action
  const post = self.postMessage.bind(self)
  self.onmessage = ({ data }) => {
    if (data.op === 'state') state?.(data.value, data.theme, data.language)
    if (data.op === 'action') action?.(data.name, data.fields)
    post({ op: 'ok', seq: data.seq })
  }
  return Object.freeze({
    render: (html) => post({ op: 'render', html: String(html) }),
    onState: (fn) => {
      state = fn
    },
    onAction: (fn) => {
      action = fn
    },
    save: (value) => post({ op: 'save', value: JSON.parse(JSON.stringify(value)) }),
    escape: (v) => String(v ?? '').replace(/[<>"'&]/g, (c) => '&#' + c.charCodeAt(0) + ';'),
  })
})()

// Keep diagrams and plugins that were saved before the rename working.
const Riff = Cove
