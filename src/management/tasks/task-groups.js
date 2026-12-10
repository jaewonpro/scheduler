import { itemPresentation, itemStates } from '../../items/item-model.js'
import { groupIdSet, groupTagId } from '../../../shared/group-tags.mjs'

const bucketLabels = {
  delayed: 'Delayed',
  today: 'Today',
  week: 'This week',
  month: 'This month',
  year: 'This year',
  later: 'Later',
  unscheduled: 'Unscheduled',
  dead: itemStates.dead.label,
  done: itemStates.done.label,
}

function relevantTime(item) {
  const value = item.state === 'todo' ? item.start : item.state === 'wip' ? item.end : null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

function localBoundaries(now) {
  const date = new Date(now)
  const year = date.getFullYear()
  const month = date.getMonth()
  const day = date.getDate()
  return {
    now: date.getTime(),
    tomorrow: new Date(year, month, day + 1).getTime(),
    // The calendar week runs Sunday through Saturday.
    nextWeek: new Date(year, month, day + 7 - date.getDay()).getTime(),
    nextMonth: new Date(year, month + 1, 1).getTime(),
    nextYear: new Date(year + 1, 0, 1).getTime(),
  }
}

function dateBucket(state, time, bounds) {
  if (state === 'dead' || state === 'done') return state
  if (time === null) return 'unscheduled'
  if (time < bounds.now) return 'delayed'
  if (time < bounds.tomorrow) return 'today'
  if (time < bounds.nextWeek) return 'week'
  if (time < bounds.nextMonth) return 'month'
  if (time < bounds.nextYear) return 'year'
  return 'later'
}

export function nextTaskGroupingChange(items, now = new Date()) {
  const bounds = localBoundaries(now)
  let next = bounds.tomorrow
  for (const item of items) {
    const time = relevantTime(item)
    if (time !== null && time >= bounds.now) next = Math.min(next, time + 1)
  }
  return next
}

function addEntry(groups, key, entry) {
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(entry)
}

function dateGroups(entries, includeEmptyTerminal = false) {
  const byBucket = new Map()
  for (const entry of entries) addEntry(byBucket, entry.bucket, entry)
  return Object.entries(bucketLabels)
    .filter(([key]) => byBucket.has(key) || (includeEmptyTerminal && (key === 'dead' || key === 'done')))
    .map(([key, title]) => ({ key: 'date:' + key, title, entries: byBucket.get(key) ?? [] }))
}

function categoryGroups(entries) {
  const byCategory = new Map()
  for (const entry of entries) addEntry(byCategory, entry.category, entry)
  return [...byCategory.keys()].sort((a, b) => {
    if (!a || !b) return Number(!a) - Number(!b)
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  }).map(tag => ({
    key: tag ? 'category:tag:' + encodeURIComponent(tag.id) : 'category:none',
    title: tag?.name ?? 'No category',
    entries: byCategory.get(tag),
  }))
}

export function createTaskRows(items, tags, mode, collapsedIds = new Set(), now = new Date()) {
  const tagsById = new Map(tags.map(tag => [tag.id, tag]))
  const groupIds = groupIdSet(tags)
  const bounds = localBoundaries(now)
  const entries = items.map(item => {
    const presentation = itemPresentation(item, tagsById)
    const time = relevantTime(item)
    return {
      time,
      bucket: dateBucket(item.state, time, bounds),
      category: tagsById.get(groupTagId(item.tagIds, groupIds)) ?? null,
      row: {
        id: item.id,
        item,
        itemId: item.id,
        parentId: item.parentId,
        title: item.title,
        state: presentation.state,
        stateLabel: presentation.stateName,
        stateDescription: presentation.stateDescription,
        accent: presentation.accent,
        tags: presentation.tags,
        tagNames: presentation.tags.map(tag => tag.name).join(', '),
        start: item.start,
        end: item.end,
      },
    }
  })
  if (mode === 'none') return entries.map(entry => entry.row).sort((a, b) => a.id - b.id)
  entries.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.row.id - b.row.id)

  function header(id, title, data) {
    return { id, title, isGroup: true, open: !collapsedIds.has(id), data }
  }
  const dateFirst = mode === 'date'
  const outerGroups = dateFirst ? dateGroups(entries, true) : categoryGroups(entries)
  return outerGroups.map(outer => {
    const innerGroups = dateFirst ? categoryGroups(outer.entries) : dateGroups(outer.entries)
    const children = innerGroups.map(inner => {
      const id = outer.key + '/' + inner.key
      const leaves = inner.entries.map(entry => entry.row)
      return header(id, inner.title, leaves)
    })
    return header(outer.key, outer.title, children)
  })
}
