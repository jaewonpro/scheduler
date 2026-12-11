const storageKey = 'calendar.overview.viewFilters'
const visibilityKey = { dayGridMonth: 'month', timeGridWeek: 'week', timeGridDay: 'day' }
export const allItems = { excludedTagIds: [], excludedStates: [] }

export function loadViewFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    return Object.fromEntries(Object.entries(saved).filter(([, filters]) =>
      Array.isArray(filters?.excludedTagIds) && Array.isArray(filters?.excludedStates)
    ))
  } catch {
    return {}
  }
}

export function saveViewFilter(view, filters) {
  try {
    // Merge only this view so another tab can save a different view independently.
    localStorage.setItem(storageKey, JSON.stringify({ ...loadViewFilters(), [view]: filters }))
  } catch {
    // The calendar keeps the in-memory selection when browser storage is unavailable.
  }
}

export function forgetTagFilter(byView, id) {
  function withoutTag(views) {
    return Object.fromEntries(Object.entries(views).map(([view, filters]) => [
      view, { ...filters, excludedTagIds: filters.excludedTagIds.filter(tagId => tagId !== id) },
    ]))
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify(withoutTag(loadViewFilters())))
  } catch {
    // The in-memory filters still update when storage is unavailable.
  }
  return withoutTag(byView)
}

export function eventFilterForViews(byView) {
  return info => {
    const view = info.view.type
    const { item, state, tags } = info.event.extendedProps
    const key = visibilityKey[view]
    if (key && item?.visibleIn?.[key] === false) return false
    const filters = byView[view]
    if (!filters || !state) return true
    if (filters.excludedStates.includes(state)) return false
    return tags.length
      ? tags.some(tag => !filters.excludedTagIds.includes(tag.id))
      : !filters.excludedTagIds.includes('')
  }
}
