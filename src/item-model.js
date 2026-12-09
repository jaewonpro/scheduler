import { contrastingTextColor } from './tag-colors.js'

export const itemStates = {
  todo: { label: 'Todo', icon: '❇️' },
  wip: { label: 'WIP', icon: '⏳' },
  done: { label: 'Done', icon: '🆗' },
  dead: { label: 'Halt', icon: '🛑' },
}

export function makeDraft(start, end, groupId, state = 'todo') {
  return {
    title: '',
    start: start.toISOString(),
    end: end.toISOString(),
    parentId: null,
    state,
    stateName: '',
    tagIds: groupId ? [groupId] : [],
    descriptionPages: [],
  }
}

function extendsBeyond(child, parent) {
  if (!child.start || !child.end || !parent.start || !parent.end) return false
  const start = new Date(child.start).getTime()
  const end = new Date(child.end).getTime()
  const parentStart = new Date(parent.start).getTime()
  const parentEnd = new Date(parent.end).getTime()
  return start < end && parentStart < parentEnd && (start < parentStart || end > parentEnd)
}

export function itemDateWarnings(item, items) {
  const warnings = []
  const parent = items.find(candidate => candidate.id === item.parentId)
  if (parent && extendsBeyond(item, parent)) {
    warnings.push(`This item extends outside the dates of its parent, “${parent.title}”.`)
  }
  if (item.id != null) {
    for (const child of items) {
      if (child.parentId === item.id && extendsBeyond(child, item)) {
        warnings.push(`Child item “${child.title}” extends outside these dates.`)
      }
    }
  }
  return warnings
}

export function toCalendarEvent(item, tags) {
  const assignedTags = tags.filter(tag => item.tagIds?.includes(tag.id))
  assignedTags.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
  const [winningTag] = assignedTags
  const accent = winningTag?.color ?? '#64748b'
  const state = item.state ?? 'todo'
  const label = itemStates[state].label
  const stateDescription = item.stateName && item.stateName !== label ? label + ' · ' + item.stateName : label
  return {
    id: item.id,
    title: item.title,
    start: item.start,
    end: item.end,
    resourceIds: assignedTags.filter(tag => tag.isGroup).map(tag => tag.id),
    color: accent,
    textColor: contrastingTextColor(accent),
    classNames: ['item-card-event', `item-state-${state}`],
    extendedProps: {
      item,
      state, stateDescription, stateName: item.stateName || label, accent,
      visibleIn: winningTag?.visibleIn,
      tags: assignedTags.map(({ id, name, color }) => ({ id, name, color })),
    },
  }
}

const visibilityByView = {
  dayGridMonth: 'month',
  timeGridWeek: 'week',
  timeGridDay: 'day',
}

export function itemVisible({ event, view }) {
  const setting = visibilityByView[view.type]
  return !setting || event.extendedProps?.visibleIn?.[setting] !== false
}

