import { localDayNumber } from './clipboard.js'
import { classifySpanner } from './spanners.js'

// Limit Month's native layout (including +more) to the logical month. The raw
// item stays intact for the editor, popover and subsequent view changes.
export function monthSpanProjection(event, view) {
  const { item, monthClip } = event.extendedProps ?? {}
  if (item?.start == null || item.end == null) return null
  const span = view?.type === 'dayGridMonth' && classifySpanner(event, view)
  const edge = span?.group === 'thisPeriod' ? (span.starts ? 'end' : 'start') : undefined
  const boundary = edge === 'start' ? view.currentStart : edge === 'end' ? view.currentEnd : null
  if (edge === monthClip && (!edge || Number(event[edge]) === Number(boundary))) return null

  const extendedProps = { ...event.extendedProps }
  if (edge) extendedProps.monthClip = edge
  else delete extendedProps.monthClip
  return {
    ...event, extendedProps,
    start: edge === 'start' ? boundary : new Date(item.start),
    end: edge === 'end' ? boundary : new Date(item.end),
  }
}

export function monthSpanDropEvent({ event, oldEvent }, priorItem) {
  if (!oldEvent.extendedProps?.monthClip) return event
  const item = priorItem ?? oldEvent.extendedProps.item
  const days = localDayNumber(event.start) - localDayNumber(oldEvent.start)
  function shift(value) {
    const date = new Date(value)
    // Preserve fractional seconds and the original occurrence of a repeated hour on zero movement.
    if (days) date.setDate(date.getDate() + days)
    return date
  }
  return { ...event, start: shift(item.start), end: shift(item.end) }
}
