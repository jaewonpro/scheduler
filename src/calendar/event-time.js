const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dateTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function eventTimeLabel(event, viewType, timeText) {
  if (event.classNames.includes('item-point')) return time.format(event.start)
  if (viewType !== 'listWeek') return timeText

  // List renders one chunk per day. The raw endpoints describe the whole item.
  const { start, end } = event.extendedProps.item
  const from = new Date(start)
  const to = new Date(end)
  if (from.toDateString() === to.toDateString()) return timeText
  return `${dateTime.format(from)} – ${dateTime.format(to)}`
}
