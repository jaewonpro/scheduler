const periods = new Map([
  ['timeGridDay', 'day'],
  ['timeGridWeek', 'week'],
  ['listWeek', 'week'],
  ['dayGridMonth', 'month'],
])

export function spannerPeriod(viewType) {
  return periods.get(viewType) ?? null
}

export function classifySpanner(event, range) {
  if (!spannerPeriod(range?.type)) return null
  // Calendar display dates lose milliseconds and give one-ended items an artificial duration.
  const item = event.extendedProps?.item
  if (item?.start == null || item.end == null) return null
  const start = Date.parse(item.start)
  const end = Date.parse(item.end)
  const from = range.currentStart?.getTime()
  const to = range.currentEnd?.getTime()
  // Month renders full weeks, including neighboring months' dates in its edge rows.
  const month = range.type === 'dayGridMonth'
  const visibleFrom = month ? range.activeStart?.getTime() ?? from : from
  const visibleTo = month ? range.activeEnd?.getTime() ?? to : to
  if (!(start < end && from < to && start < visibleTo && end > visibleFrom)) return null

  const starts = start >= visibleFrom
  const ends = end <= visibleTo
  // Covering the named month always qualifies for "All month", including an exact fit.
  if (start <= from && end >= to) return { group: 'allPeriod', starts, ends }
  if (starts && ends) return null
  return { group: 'thisPeriod', starts, ends }
}

const stateOrder = { todo: 0, wip: 0, dead: 1, done: 2 }

function compareEntries(left, right) {
  const a = left.event.extendedProps
  const b = right.event.extendedProps
  const aState = a.state ?? a.item.state ?? 'todo'
  const bState = b.state ?? b.item.state ?? 'todo'
  return stateOrder[aState] - stateOrder[bState]
    || Date.parse(aState === 'todo' ? a.item.start : a.item.end) - Date.parse(bState === 'todo' ? b.item.start : b.item.end)
    || Number(left.event.id) - Number(right.event.id)
}

export function groupSpanners(events, range, isVisible = () => true) {
  const result = { thisPeriod: [], allPeriod: [], ids: new Set(), hasEndpoint: false }
  if (!spannerPeriod(range?.type)) return result
  for (const event of events) {
    const id = Number(event.id)
    if (result.ids.has(id)) continue
    const classification = classifySpanner(event, range)
    if (!classification || !isVisible(event)) continue
    const { group, starts, ends } = classification
    result.ids.add(id)
    result[group].push({ event, starts, ends })
    if (starts || ends) result.hasEndpoint = true
  }
  result.thisPeriod.sort(compareEntries)
  result.allPeriod.sort(compareEntries)
  return result
}
