export function weekLabel(date) {
  // The Thursday in a Sunday–Saturday row identifies its ISO week and week-year.
  // Calculate with UTC civil dates so daylight-saving changes cannot affect the count.
  const thursday = new Date(0)
  thursday.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate() + 4 - date.getDay())
  const januaryFirst = new Date(0)
  januaryFirst.setUTCFullYear(thursday.getUTCFullYear(), 0, 1)
  const week = 1 + Math.floor((thursday - januaryFirst) / (7 * 86_400_000))
  return `W${String(week).padStart(2, '0')}`
}

export function weekHasEvents(weekStart, events) {
  if (!events.length) return false
  const nextWeek = new Date(weekStart)
  nextWeek.setDate(nextWeek.getDate() + 7)
  return events.some(event => event.start < nextWeek && event.end > weekStart)
}

export function formatWeekTitle(start, end) {
  const weekRange = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
  return `${weekRange.formatRange(start, end)} (${weekLabel(start)})`
}
