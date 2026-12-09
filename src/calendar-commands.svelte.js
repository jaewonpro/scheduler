import { changeItems } from './events-api.js'
import { decodeCalendarClipboard, encodeCalendarClipboard, shiftedEntries } from './calendar-clipboard.js'

const cutKey = 'calendar.month.pendingCut'

function readCut(fallback = null) {
  try {
    const cut = JSON.parse(localStorage.getItem(cutKey))
    return typeof cut?.token === 'string' && Array.isArray(cut.ids) ? cut : null
  } catch {
    return fallback
  }
}

export function createCalendarCommands(selection, getRecord, onChange, notify) {
  let cut = $state.raw(readCut())
  let busy = false
  let copiedText = ''
  let pasteKey = null

  function resetPasteKey() {
    pasteKey = null
  }

  function forgetClipboard() {
    // Another app or an ordinary text copy can now own the system clipboard.
    copiedText = ''
    resetPasteKey()
  }

  // Only the pending move marker is shared between tabs. The items are on the clipboard.
  function setCut(next) {
    cut = next
    try {
      if (next) localStorage.setItem(cutKey, JSON.stringify(next))
      else localStorage.removeItem(cutKey)
    } catch {
      // A browser with storage disabled can still cut and paste in this tab.
    }
  }

  $effect(() => {
    function sync(event) {
      if (event.key === cutKey || event.key === null) cut = readCut()
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  })

  function copyOrCut(event) {
    forgetClipboard()
    if (event.defaultPrevented || !selection.canUseShortcuts(event) || !selection.ids.length) return
    event.preventDefault()
    if (busy) return
    try {
      const ids = [...selection.ids]
      const records = ids.map(getRecord)
      if (records.some(item => !item)) throw new Error('A selected item is unavailable. Select the items again.')
      const moving = event.type === 'cut'
      const token = moving ? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-') : null
      const text = encodeCalendarClipboard(event.type, records, token)
      event.clipboardData?.setData('text/plain', text)
      copiedText = text
      setCut(moving ? { token, ids } : null)
      const count = ids.length + (ids.length === 1 ? ' item' : ' items')
      notify(moving ? `Cut ${count}. Choose a destination and paste to move.` : `Copied ${count}.`)
    } catch (error) {
      notify(error.message, 'error')
    }
  }

  function paste(event) {
    if (event.defaultPrevented || !selection.canUseShortcuts(event)) return
    // A host may deliver its native paste after keyup has handled the same shortcut.
    const alreadyHandled = pasteKey?.handled && pasteKey.target === selection.target
    resetPasteKey()
    if (alreadyHandled) {
      event.preventDefault()
      return
    }
    const data = event.clipboardData
    const text = data?.getData('text/plain') || (data?.types.length ? '' : copiedText)
    const payload = decodeCalendarClipboard(text)
    if (!payload) {
      copiedText = ''
      if (selection.target) notify('The clipboard has no calendar items.')
      return
    }
    event.preventDefault()
    if (!selection.target) {
      notify('Click a blank date or time slot to paste.')
      return
    }
    return pasteItems(payload, selection.target)
  }

  async function pasteItems(payload, target) {
    if (busy) return
    busy = true
    try {
      const moving = payload.mode === 'cut'
      const entries = shiftedEntries(payload, target)
      const commit = async () => {
        if (moving && readCut(cut)?.token !== payload.token) {
          throw new Error('This cut was already pasted or canceled.')
        }
        const result = await changeItems({ action: moving ? 'move' : 'copy', entries })
        if (moving && readCut(cut)?.token === payload.token) setCut(null)
        return result.items
      }
      // Two tabs pasting the same cut share a single move, even at its original date.
      const items = moving && navigator.locks ? await navigator.locks.request(cutKey, commit) : await commit()
      onChange(items, [])
      notify(`${moving ? 'Moved' : 'Pasted'} ${items.length} ${items.length === 1 ? 'item' : 'items'}.`)
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      busy = false
    }
  }

  function isPasteKey(event) {
    return event.code === 'KeyV' || event.key.toLowerCase() === 'v'
  }

  function keyup(event) {
    // Leave keydown to the browser so the native paste gets first use of the
    // current system clipboard. Some hosts send only the keyboard shortcut.
    if (!isPasteKey(event) || !pasteKey || pasteKey.handled || pasteKey.target !== selection.target
      || !selection.canUseShortcuts(event)) return
    const payload = decodeCalendarClipboard(copiedText)
    if (payload) {
      pasteKey.handled = true
      return pasteItems(payload, pasteKey.target)
    }
  }

  async function keydown(event) {
    if (isPasteKey(event) && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      if (!event.repeat && !event.defaultPrevented && copiedText && selection.target && selection.canUseShortcuts(event)) {
        pasteKey = { target: selection.target, handled: false }
      }
      return
    }
    if (event.key !== 'Delete' || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
      || !selection.canUseShortcuts(event) || !selection.ids.length) return
    event.preventDefault()
    if (busy) return
    busy = true
    const ids = [...selection.ids]
    try {
      await changeItems({ action: 'delete', ids })
      if (readCut(cut)?.ids.some(id => ids.includes(id))) setCut(null)
      onChange([], ids)
      notify(`Deleted ${ids.length} ${ids.length === 1 ? 'item' : 'items'}.`)
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      busy = false
    }
  }

  return {
    get cutIds() { return cut?.ids ?? [] },
    cancelCut() { setCut(null) },
    copyOrCut, paste, keydown, keyup, forgetClipboard, resetPasteKey,
  }
}
