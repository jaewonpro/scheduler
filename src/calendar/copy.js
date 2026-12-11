import { encodeCalendarClipboard } from './clipboard.js'

export const preparingCopyPrefix = 'Calendar copy in progress: '

function sameTime(a, b) {
  return a === b || (a != null && b != null && Date.parse(a) === Date.parse(b))
}

async function snapshot(selection, loadDetails, signal) {
  const items = await loadDetails(selection.map(item => item.id), signal)
  signal.throwIfAborted()
  if (!Array.isArray(items) || items.length !== selection.length) throw new Error('A selected item is unavailable.')
  const records = items.map((item, index) => {
    const selected = selection[index]
    if (item?.id !== selected.id || !sameTime(item.start, selected.start) || !sameTime(item.end, selected.end)) {
      throw new Error('A selected item has changed. Refresh the calendar and copy it again.')
    }
    if (!Array.isArray(item.descriptionPages)) throw new Error('Could not load the complete item description.')
    const {
      id, createdAt, title, start, end, parentId, state, stateName, tagIds, color, visibleIn, steps, currentPageId, descriptionPages,
    } = item
    return {
      id, createdAt, title, start, end, parentId, state, stateName, tagIds, color, visibleIn, steps, currentPageId, descriptionPages,
    }
  })
  return encodeCalendarClipboard('copy', records)
}

async function writeSystemClipboard(ready) {
  if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function') return false
  // Start the write during the copy gesture, while the selected details are in flight.
  const contents = ready.then(text => new Blob([text], { type: 'text/plain' }))
  // A browser can deny the write before it consumes the promised contents.
  contents.catch(() => {})
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': contents })])
  return true
}

export function createCalendarCopy(loadDetails, notify) {
  let current

  function cancel() {
    current?.controller.abort()
    current = undefined
  }

  function start(selection, transfer) {
    const count = selection.length + (selection.length === 1 ? ' item' : ' items')
    if (transfer && current?.retry && selection.length === current.selection.length
      && selection.every((item, index) => item === current.selection[index])) {
      transfer.setData('text/plain', current.text)
      current.retry = false
      notify('Copied ' + count + '.')
      return current.text
    }
    cancel()
    const controller = new AbortController()
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    const marker = preparingCopyPrefix + token
    // A paste can arrive before the asynchronous system clipboard write finishes.
    transfer?.setData('text/plain', marker)
    const ready = snapshot(selection, loadDetails, controller.signal)
    const operation = { marker, selection, controller, ready }
    current = operation
    const written = writeSystemClipboard(ready).catch(() => false)
    Promise.all([ready, written]).then(([text, success]) => {
      if (current !== operation) return
      operation.text = text
      operation.retry = !success
      notify(success ? 'Copied ' + count + '.' : 'Copied ' + count + ' in this tab. Press Copy again to put it on the system clipboard.')
    }, error => {
      if (current === operation) notify(error.message, 'error')
    })
    return marker
  }

  return { start, cancel, read: marker => current?.marker === marker ? current?.ready : undefined }
}
