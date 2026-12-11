import { changeItems, loadItemDetails } from '../items/events-api.js'
import { decodeCalendarClipboard, encodeCalendarClipboard, requireClipboardStart, shiftedEntries } from './clipboard.js'
import { createCalendarCopy, preparingCopyPrefix } from './copy.js'

const cutKey = 'calendar.month.pendingCut'

function readCut(fallback = null) {
  try {
    const cut = JSON.parse(localStorage.getItem(cutKey))
    return typeof cut?.token === 'string' && Array.isArray(cut.ids) ? cut : null
  } catch {
    return fallback
  }
}

export function createCalendarCommands(selection, getRecords, onChange, notify, confirmDeletion, canEdit = () => true) {
  let cut = $state.raw(readCut())
  let busy = false
  let copiedText = ''
  let pasteKey = null
  const copies = createCalendarCopy(loadItemDetails, notify)

  function canUseShortcuts(event) {
    // Even Copy needs the server to supply the complete description pages.
    return canEdit() && selection.canUseShortcuts(event)
  }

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
    return () => {
      window.removeEventListener('storage', sync)
      copies.cancel()
    }
  })

  function copyOrCut(event) {
    forgetClipboard()
    if (event.defaultPrevented || !canUseShortcuts(event) || !selection.ids.length) {
      copies.cancel()
      return
    }
    event.preventDefault()
    if (busy) return
    try {
      const ids = [...selection.ids]
      const records = getRecords(ids)
      if (records.some(item => !item)) throw new Error('A selected item is unavailable. Select the items again.')
      if (event.type === 'copy') {
        records.forEach(requireClipboardStart)
        setCut(null)
        copiedText = copies.start(records, event.clipboardData)
        return
      }
      copies.cancel()
      const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
      const text = encodeCalendarClipboard('cut', records.map(({ id, start, end, modifiedAt }) => ({ id, start, end, modifiedAt })), token)
      event.clipboardData?.setData('text/plain', text)
      copiedText = text
      setCut({ token, ids })
      const count = ids.length + (ids.length === 1 ? ' item' : ' items')
      notify(`Cut ${count}. Choose a destination and paste to move.`)
    } catch (error) {
      copies.cancel()
      notify(error.message, 'error')
    }
  }

  function paste(event) {
    if (event.defaultPrevented || !canUseShortcuts(event)) return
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
    if (!payload && !text.startsWith(preparingCopyPrefix)) {
      copiedText = ''
      if (selection.target) notify('The clipboard has no calendar items.')
      return
    }
    event.preventDefault()
    if (!selection.target) {
      notify('Click a blank date or time slot to paste.')
      return
    }
    return payload ? pasteItems(payload, selection.target) : pastePreparedCopy(text, selection.target)
  }

  async function pastePreparedCopy(marker, target) {
    const ready = copies.read(marker)
    if (!ready) {
      notify('Paste again after the copy finishes in the source tab.')
      return
    }
    try {
      const text = await ready
      if (copies.read(marker) === ready) return pasteItems(decodeCalendarClipboard(text), target)
    } catch {
      // The copy operation reports its load error. A failed snapshot is never pasted.
    }
  }

  async function pasteItems(payload, target) {
    if (busy || !canEdit()) return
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
      if (error.code === 'version_conflict' && payload.mode === 'cut') {
        if (readCut(cut)?.token === payload.token) setCut(null)
        onChange([], [])
        notify('A cut item changed. Select and cut the items again to move them.', 'error')
      } else {
        notify(error.message, 'error')
      }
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
      || !canUseShortcuts(event)) return
    const payload = decodeCalendarClipboard(copiedText)
    if (payload || copies.read(copiedText)) {
      pasteKey.handled = true
      return payload ? pasteItems(payload, pasteKey.target) : pastePreparedCopy(copiedText, pasteKey.target)
    }
  }

  async function deleteSelection(ids) {
    const records = getRecords(ids)
    const expectedVersions = Object.fromEntries(records.map(item => {
      if (!item || !Number.isSafeInteger(item.modifiedAt)) throw new Error('Refresh the calendar and select the items again.')
      return [item.id, item.modifiedAt]
    }))
    const prompt = { ids, title: records.length === 1 ? records[0].title : null }
    if (!await confirmDeletion(prompt)) return false
    let token
    while (canEdit() && selection.ids === ids) {
      try {
        await changeItems({ action: 'delete', ids, expectedVersions, ...(token && { orphanChildren: token }) })
        return true
      } catch (error) {
        if (error.code !== 'has_children') throw error
        if (selection.ids !== ids || !await confirmDeletion({ ...prompt, childCount: error.childCount, changed: Boolean(token) })) return false
        token = error.confirmationToken
      }
    }
    return false
  }

  async function keydown(event) {
    if (isPasteKey(event) && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      if (!event.repeat && !event.defaultPrevented && copiedText && selection.target && canUseShortcuts(event)) {
        pasteKey = { target: selection.target, handled: false }
      }
      return
    }
    if (event.defaultPrevented || event.key !== 'Delete' || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
      || !canUseShortcuts(event) || !selection.ids.length) return
    event.preventDefault()
    if (busy) return
    busy = true
    // Selection arrays are replaced on navigation and on any change to the selection.
    const ids = selection.ids
    try {
      if (!await deleteSelection(ids)) return
      if (readCut(cut)?.ids.some(id => ids.includes(id))) setCut(null)
      onChange([], ids)
      notify(`Deleted ${ids.length} ${ids.length === 1 ? 'item' : 'items'}.`)
    } catch (error) {
      if (error.code === 'version_conflict') onChange([], [])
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
