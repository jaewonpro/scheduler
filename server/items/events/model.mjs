import { ApiError } from '../../error.mjs'
import { normalizeLineEndings } from '../descriptions/line-endings.mjs'
import { groupIdSet, groupTagIds } from '../tags/groups.mjs'
import { modifiedAtOf } from '../versioning.mjs'
import { defaultVisibility } from './visibility.mjs'
import { workflowFor } from './workflow.mjs'

export const eventFields = new Set([
  'title', 'start', 'end', 'color', 'visibleIn',
  'parentId', 'state', 'stateName', 'tagIds', 'steps', 'currentPageId', 'descriptionPages',
])
export const states = ['todo', 'wip', 'done', 'dead']

export function itemId(value) {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

export function nextId(lastIssuedId) {
  if (lastIssuedId >= Number.MAX_SAFE_INTEGER) throw new ApiError(409, 'There are no more item IDs available.')
  return lastIssuedId + 1
}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

export function validInstant(value) {
  return typeof value === 'string'
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && validDay(value.slice(0, 10))
    && Number.isFinite(Date.parse(value))
}

export function normalizeInstant(value) {
  if (value == null) return null
  if (!validInstant(value)) throw new ApiError(400, 'Dates must be timestamps with an explicit UTC offset.')
  return new Date(value).toISOString()
}

export function normalizeDates(start, end, { scheduled = false, allowMissingStart = false } = {}) {
  if (start == null && !allowMissingStart) throw new ApiError(400, 'A start date is required.')
  if (scheduled && end === undefined) throw new ApiError(400, 'Provide the end timestamp or null for a calendar move or copy.')
  start = normalizeInstant(start)
  end = normalizeInstant(end)
  if (start && end && Date.parse(start) >= Date.parse(end)) throw new ApiError(400, 'The end must be after the start.')
  return { start, end }
}

export function validTagIds(ids) {
  return Array.isArray(ids) && ids.every(id => typeof id === 'string' && id) && new Set(ids).size === ids.length
}

function normalizedWorkflow(input) {
  const { descriptionPages = [], state = 'todo', stateName = '' } = input
  if (!states.includes(state)) throw new ApiError(400, 'Choose todo, wip, done, or dead.')
  if (typeof stateName !== 'string') throw new ApiError(400, 'The state name must be text.')
  if (!Array.isArray(descriptionPages) || descriptionPages.some(page => !page || typeof page.id !== 'string'
    || !page.id.trim() || typeof page.markdown !== 'string')
    || new Set(descriptionPages.map(page => page.id)).size !== descriptionPages.length) {
    throw new ApiError(400, 'Each description page needs a unique identifier and Markdown text.')
  }
  const workflow = workflowFor(input)
  const { steps, descriptionPages: pages } = workflow
  const currentPageId = input.currentPageId === undefined ? workflow.currentPageId : input.currentPageId
  if (!Array.isArray(steps) || !steps.length || !pages || steps.length !== pages.length
    || steps.some((step, i) => !step || step.id !== pages[i].id || !states.includes(step.state) || typeof step.stateName !== 'string')) {
    throw new ApiError(400, 'Each workflow step needs a state, a name, and a matching description page in the same order.')
  }
  if (!steps.some(step => step.id === currentPageId)) throw new ApiError(400, 'Choose a current page from the workflow.')
  return {
    steps: steps.map(({ id, state, stateName }) => ({ id, state, stateName: stateName.trim() })),
    currentPageId,
    descriptionPages: pages.map(({ id, markdown }) => ({ id, markdown: normalizeLineEndings(markdown) })),
  }
}

function normalizedVisibility(value, previous) {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.entries(value).some(([view, enabled]) => !Object.hasOwn(defaultVisibility, view) || typeof enabled !== 'boolean')) {
    throw new ApiError(400, 'Use true or false for month, week, or day in visibleIn.')
  }
  const visibleIn = { ...defaultVisibility, ...previous, ...value }
  // An omitted field means all views, including on records created before this option existed.
  return Object.values(visibleIn).every(Boolean) ? {} : { visibleIn }
}

export function normalizeEvent(input, { previousVisibility, ...dateOptions } = {}) {
  if (typeof input.title !== 'string' || !input.title.trim()) throw new ApiError(400, 'A name is required.')
  const dates = normalizeDates(input.start, input.end, dateOptions)
  if (input.color !== undefined && typeof input.color !== 'string') throw new ApiError(400, 'Color must be text.')
  const { tagIds = [] } = input
  const parentId = itemId(input.parentId)
  if (input.parentId != null && parentId === null) throw new ApiError(400, 'Invalid parent identifier.')
  if (!validTagIds(tagIds)) throw new ApiError(400, 'Choose each tag once.')
  return {
    id: input.id, title: input.title, createdAt: input.createdAt, parentId,
    ...dates, color: input.color, tagIds, ...normalizedVisibility(input.visibleIn, previousVisibility),
    ...normalizedWorkflow(input),
  }
}

export function fullItem(item) {
  const workflow = workflowFor(item)
  const { state, stateName } = workflow.steps.find(step => step.id === workflow.currentPageId)
  return { ...item, ...workflow, state, stateName, modifiedAt: modifiedAtOf(item) }
}

export function checkParents(items, events) {
  if (items.every(item => item.parentId == null)) return
  const parents = new Map(events.map(event => [event.id, event.parentId ?? null]))
  for (const item of items) parents.set(item.id, item.parentId ?? null)
  const checked = new Set()
  for (const item of items) {
    let id = item.id
    const visited = new Set()
    while (id !== null && !checked.has(id)) {
      if (visited.has(id)) throw new ApiError(400, 'An item cannot be its own ancestor.')
      if (!parents.has(id)) throw new ApiError(400, 'The selected parent does not exist.')
      visited.add(id)
      id = parents.get(id)
    }
    for (const ancestor of visited) checked.add(ancestor)
  }
}

export function checkTags(items, tags) {
  if (items.some(item => item.tagIds.length)) {
    const ids = new Set(tags.map(tag => tag.id))
    const groups = groupIdSet(tags)
    if (items.some(item => item.tagIds.some(id => !ids.has(id)))) throw new ApiError(400, 'A selected tag does not exist.')
    if (items.some(item => groupTagIds(item.tagIds, groups).length > 1)) {
      throw new ApiError(400, 'Choose at most one group tag per item.')
    }
  }
}

