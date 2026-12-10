import { tick } from 'svelte'

function captureCaret(field) {
  if (typeof field.selectionStart === 'number') {
    const { selectionStart, selectionEnd, selectionDirection } = field
    return () => field.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
  }
  if (field.isContentEditable) {
    const selection = field.ownerDocument.getSelection()
    if (!selection || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) return
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
    return () => {
      // Tiptap can replace part of the document when adopting a saved value.
      if (!field.contains(anchorNode) || !field.contains(focusNode)) return
      const limit = node => node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length
      selection.setBaseAndExtent(anchorNode, Math.min(anchorOffset, limit(anchorNode)),
        focusNode, Math.min(focusOffset, limit(focusNode)))
    }
  }
}

export function preserveEditorFocus(container) {
  const doc = container?.ownerDocument
  const field = doc?.activeElement
  if (!field || !container.contains(field)) return async () => {}
  const restoreCaret = captureCaret(field)
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  // A disabled field can leave focus on the body. A deliberate click or Tab
  // during the request takes precedence, including a click on blank space.
  doc.addEventListener('pointerdown', () => listeners.abort(), options)
  doc.addEventListener('keydown', event => { if (event.key === 'Tab') listeners.abort() }, options)
  doc.addEventListener('focusin', event => {
    if (event.target !== doc.body && event.target !== field) listeners.abort()
  }, options)

  return async () => {
    await tick()
    const moved = listeners.signal.aborted
    listeners.abort()
    if (moved || !field.isConnected || field.matches(':disabled')) return
    if (doc.activeElement !== doc.body && doc.activeElement !== field) return
    field.focus({ preventScroll: true })
    if (doc.activeElement === field) restoreCaret?.()
  }
}
