const barSelector = '.ec-event.item-card-event:not(.ec-preview, .ec-pointer, .ec-ghost)'
const gridBars = ':scope > .ec-events > ' + barSelector
const bodySelector = ':is(.ec-day-grid, .ec-time-grid, .ec-timeline) .ec-body'
const controls = '.ec-toolbar, button, a, input, textarea, select, [contenteditable]:not([contenteditable="false"])'

function itemId(bar) {
  const value = bar?.querySelector('[data-selection-id]')?.dataset.selectionId
  return value ? Number(value) : null
}

function intersect(a, b) {
  const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right)
  const top = Math.max(a.top, b.top), bottom = Math.min(a.bottom, b.bottom)
  return left < right && top < bottom ? { left, right, top, bottom } : null
}

// The header and the time or resource labels stay above the scrolling event grid.
function gridViewport(body, main) {
  const outer = main.getBoundingClientRect()
  const left = outer.left + main.clientLeft, top = outer.top + main.clientTop
  const bounds = {
    left: Math.max(0, left), right: Math.min(innerWidth, left + main.clientWidth),
    top: Math.max(0, top, main.querySelector('.ec-header').getBoundingClientRect().bottom),
    bottom: Math.min(innerHeight, top + main.clientHeight),
  }
  const rail = body.querySelector(':scope > .ec-sidebar')
  if (rail) {
    const rect = rail.getBoundingClientRect()
    if (getComputedStyle(rail).direction === 'rtl') bounds.right = Math.min(bounds.right, rect.left)
    else bounds.left = Math.max(bounds.left, rect.right)
  }
  return bounds
}

export function createCalendarSelection(surface, selectableView, getCalendar, fullPeriodIds) {
  let ids = $state.raw([])
  let target = $state.raw(null)
  let box = $state.raw(null)
  let focusedCell = null
  let gesture = null
  let suppressClick = false

  function cancelGesture() {
    const pointerId = gesture?.pointerId
    gesture = null
    window.removeEventListener('scroll', redraw, true)
    window.removeEventListener('resize', redraw)
    if (pointerId !== undefined && surface()?.hasPointerCapture(pointerId)) {
      surface().releasePointerCapture(pointerId)
    }
    box = null
  }

  function clearItems() {
    cancelGesture()
    ids = []
  }

  function clear() {
    clearItems()
    if (focusedCell) {
      focusedCell.classList.remove('month-focused-date', 'focused-slot')
      focusedCell.style.removeProperty('--selection-slot')
      focusedCell.style.removeProperty('--selection-column')
      focusedCell.removeAttribute('tabindex')
      focusedCell.removeAttribute('aria-label')
      focusedCell = null
    }
    target = null
  }

  function selectItem(id) {
    clear()
    ids = [id]
  }

  function focusCell(cell, label) {
    focusedCell = cell
    cell.setAttribute('aria-label', label)
    cell.tabIndex = -1
    cell.focus({ preventScroll: true })
  }

  function timelineRow(dayEl, resource) {
    const body = dayEl.closest('.ec-body')
    const labels = body.querySelectorAll('.ec-sidebar [data-group-id]')
    const index = Array.from(labels).findIndex(label => label.dataset.groupId === String(resource?.id))
    return body.querySelectorAll(':scope > .ec-events > .ec-row')[index]
  }

  function focusDestination({ dayEl, date, allDay, resource }) {
    clear()
    if (!dayEl || !(date instanceof Date) || !Number.isFinite(date.getTime())) return
    const timeline = dayEl.closest('.ec-timeline')
    const cell = timeline ? timelineRow(dayEl, resource) : dayEl
    if (!cell) return

    // The resource locates the highlight; only the date or time is a paste target.
    if (timeline) {
      const column = Array.from(dayEl.parentElement.children).indexOf(dayEl) + 1
      cell.style.setProperty('--selection-column', String(column))
    }
    let label
    if (allDay) {
      const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
      target = local.toISOString().slice(0, 10)
      label = date.toLocaleDateString(undefined, { dateStyle: 'full' })
    } else {
      const withinSlot = (date.getMinutes() % 30 * 60 + date.getSeconds()) * 1000 + date.getMilliseconds()
      target = new Date(date.getTime() - withinSlot)
      const firstMinute = getCalendar().getOption('slotMinTime').seconds / 60
      const slot = (target.getHours() * 60 + target.getMinutes() - firstMinute) / 30
      cell.style.setProperty('--selection-slot', String(slot))
      label = target.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })
    }
    cell.classList.add(allDay && !timeline ? 'month-focused-date' : 'focused-slot')
    focusCell(cell, resource ? label + ', ' + resource.title : label)
  }

  function visibleItems(body, area) {
    const hits = new Set()
    if (!area) return hits
    for (const bar of body.querySelectorAll(gridBars)) {
      if (getComputedStyle(bar).visibility !== 'visible' || !intersect(area, bar.getBoundingClientRect())) continue
      const id = itemId(bar)
      if (id !== null) hits.add(id)
    }
    return hits
  }

  function prune() {
    if (!ids.length) return
    const body = surface()?.querySelector(selectableView() ? bodySelector : '.ec-list .ec-main')
    // Overflowed items still have grid bars. Keep one deliberately picked from
    // +more, but drop items after their last visible resource row is filtered out.
    const bars = body?.querySelectorAll(selectableView() ? gridBars : barSelector)
    const available = new Set(Array.from(bars ?? [], itemId))
    const popoverIds = fullPeriodIds()
    const retained = ids.filter(id => available.has(id) || popoverIds.has(id))
    if (retained.length !== ids.length) ids = retained
  }

  function pointerDown(event) {
    suppressClick = false
    const target = event.target
    if (!selectableView() || !event.isPrimary || event.button !== 0
      || target.closest(controls)) return
    const popup = target.closest('.ec-day-grid .ec-popup')
    const bar = target.closest(barSelector)
    if (target.closest('dialog') && !(popup && bar)) return
    const body = target.closest(bodySelector)
    if (!body && !popup) return
    const modified = event.ctrlKey || event.metaKey
    // Plain item drags and modified blank drags belong to the calendar. Touch keeps
    // native scrolling and long-press creation on screens without a keyboard.
    const grid = bar ? null : target.closest('.ec-day')?.closest('.ec-grid')
    if (bar ? !modified : !grid || modified || event.pointerType === 'touch') return
    event.preventDefault()
    event.stopPropagation()
    const el = surface()
    const rect = grid?.getBoundingClientRect()
    const x = event.clientX, y = event.clientY
    gesture = { body, grid, main: body?.closest('.ec-main'), popup, x, y, endX: x, endY: y,
      offsetX: x - (rect?.left ?? 0), offsetY: y - (rect?.top ?? 0),
      pointerId: event.pointerId, id: itemId(bar), initial: ids, dragged: false }
    window.getSelection()?.removeAllRanges()
    el.focus({ preventScroll: true })
    el.setPointerCapture(event.pointerId)
  }

  function redraw() {
    if (!gesture?.dragged || !gesture.grid) return
    const { body, main, grid, offsetX, offsetY, endX, endY, initial } = gesture
    const rect = grid.getBoundingClientRect()
    const x = rect.left + offsetX, y = rect.top + offsetY
    const area = {
      left: Math.min(x, endX), right: Math.max(x, endX) + 1,
      top: Math.min(y, endY), bottom: Math.max(y, endY) + 1,
    }
    const viewport = intersect(rect, gridViewport(body, main))
    box = viewport && intersect(viewport, area)
    ids = [...new Set([...initial, ...visibleItems(body, box)])]
  }

  function pointerMove(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    gesture.endX = event.clientX
    gesture.endY = event.clientY
    if (!gesture.dragged) {
      if (Math.hypot(gesture.endX - gesture.x, gesture.endY - gesture.y) < 5) return
      gesture.dragged = true
      if (!gesture.grid) return
      window.addEventListener('scroll', redraw, true)
      window.addEventListener('resize', redraw)
    }
    redraw()
  }

  function pointerUp(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    pointerMove(event)
    const { id, dragged, popup } = gesture
    cancelGesture()
    suppressClick = true
    if (dragged) return
    if (id !== null) {
      ids = ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]
      if (popup) {
        popup.close()
        surface().focus({ preventScroll: true })
      }
    } else {
      const slot = getCalendar()?.dateFromPoint(event.clientX, event.clientY)
      if (!slot || slot.disabled) return
      focusDestination(slot)
    }
  }

  function pointerCancel(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    ids = gesture.initial
    cancelGesture()
  }

  function click(event) {
    if (!suppressClick) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }

  function canUseShortcuts(event) {
    // Browsers can deliver clipboard events to the document even when the grid has focus.
    const target = [document, document.documentElement, document.body].includes(event.target)
      ? document.activeElement : event.target
    const allowed = selectableView() && target instanceof Element && surface()?.contains(target) && !target.closest(controls) && !target.closest('dialog')
      && !surface().querySelector('.ec-popup[open]') && !document.querySelector('dialog:modal')
      && window.getSelection()?.isCollapsed !== false
    if (allowed) prune()
    return allowed
  }

  return {
    get ids() { return ids },
    get target() { return target },
    get box() { return box },
    clear, selectItem, focusDestination, prune, canUseShortcuts,
    pointerDown, pointerMove, pointerUp, pointerCancel, click,
  }
}
