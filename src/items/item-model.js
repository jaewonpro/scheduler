import { defaultVisibility } from '../../shared/event-visibility.mjs'
import { groupTagId } from '../../shared/group-tags.mjs'
import { createWorkflow } from '../../shared/workflow.mjs'

export const itemStates = {
  todo: { label: 'Todo', icon: '❇️' },
  wip: { label: 'WIP', icon: '⏳' },
  done: { label: 'Done', icon: '🆗' },
  dead: { label: 'Halt', icon: '🛑' },
}

export function makeDraft(start, end, groupId, state = 'todo') {
  if (start == null) {
    start = new Date()
    start.setUTCSeconds(0, 0)
  }
  return {
    title: '',
    start: start.toISOString(),
    end: end?.toISOString() ?? null,
    parentId: null,
    visibleIn: { ...defaultVisibility },
    state,
    stateName: '',
    tagIds: groupId ? [groupId] : [],
    ...createWorkflow(state),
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

export function itemAccent(priorityOrderedTags, excludedTagIds = []) {
  return priorityOrderedTags.find(tag => !excludedTagIds.includes(tag.id))?.color ?? '#64748b'
}

export function itemPresentation(item, tags) {
  const assignedTags = tags instanceof Map
    ? (item.tagIds ?? []).map(id => tags.get(id)).filter(Boolean)
    : tags.filter(tag => item.tagIds?.includes(tag.id))
  assignedTags.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
  const accent = itemAccent(assignedTags)
  const state = item.state ?? 'todo'
  const label = itemStates[state].label
  const stateDescription = item.stateName && item.stateName !== label ? label + ' · ' + item.stateName : label
  return { tags: assignedTags, accent, state, stateName: item.stateName || label, stateDescription }
}

export function toCalendarEvent(item, tags) {
  const start = item.start ?? item.end
  if (start == null) return null
  const point = item.start == null || item.end == null
  const { tags: assignedTags, state, stateName, stateDescription } = itemPresentation(item, tags)
  const groupId = groupTagId(item.tagIds, assignedTags)
  return {
    id: item.id,
    title: point ? (item.start == null ? 'Due · ' : 'Starts · ') + item.title : item.title,
    start,
    // Event Calendar drops subsecond precision and uses strict overlap at cell boundaries.
    // One display second lets a point at midnight belong to the correct day.
    end: point ? new Date(Date.parse(start) + 1000).toISOString() : item.end,
    ...(item.start == null && { startEditable: false }),
    ...(point && { durationEditable: false }),
    resourceIds: groupId == null ? [] : [groupId],
    classNames: ['item-card-event', `item-state-${state}`, ...(point ? ['item-point'] : [])],
    extendedProps: {
      item,
      state, stateDescription, stateName,
      tags: assignedTags.map(({ id, name, color }) => ({ id, name, color })),
    },
  }
}
