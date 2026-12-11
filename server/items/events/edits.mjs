import { ApiError } from '../../error.mjs'
import { mergeDescriptionEdits } from '../descriptions/edits.mjs'
import { fullItem, normalizeEvent, states, validTagIds } from './model.mjs'
import { groupIdSet, groupTagId, groupTagIds, withItemGroup } from '../tags/groups.mjs'
import { nextStep } from './workflow.mjs'

function mergeTagEdits(currentIds, edits, tags) {
  if (!edits || !validTagIds(edits.add) || !validTagIds(edits.remove)
    || Object.keys(edits).some(key => !['add', 'remove', 'inheritGroup'].includes(key))
    || ('inheritGroup' in edits && edits.inheritGroup !== true)) {
    throw new ApiError(400, 'Specify which tags to add and remove.')
  }
  const groups = groupIdSet(tags)
  const removed = new Set(edits.remove)
  const from = groupTagIds(edits.remove, groups)
  const to = groupTagIds(edits.add, groups)
  if (edits.add.some(id => removed.has(id)) || from.length > 1 || to.length > 1
    || (edits.inheritGroup && (from.length || to.length))) {
    throw new ApiError(400, 'Specify distinct tag edits and at most one category change.')
  }
  let ids = currentIds.filter(id => groups.has(id) || !removed.has(id))
  if (from.length || to.length) {
    const current = groupTagId(currentIds, groups)
    if (current !== (from[0] ?? null) && current !== (to[0] ?? null)) {
      throw new ApiError(409, 'The item’s category changed while you were editing. Your changes have not been saved.')
    }
    ids = withItemGroup(ids, to[0], groups)
  }
  return [...new Set([...ids, ...edits.add.filter(id => !groups.has(id))])]
}

function selectState(item, state, stateName) {
  if (!states.includes(state)) throw new ApiError(400, 'Choose todo, wip, done, or dead.')
  const { steps, descriptionPages } = item
  const match = steps.find(step => step.state === state)
  if (match) {
    return {
      currentPageId: match.id,
      steps: stateName === undefined ? steps : steps.map(step => step.id === match.id ? { ...step, stateName } : step),
    }
  }
  let id = state
  const ids = new Set(steps.map(step => step.id))
  for (let suffix = 2; ids.has(id); suffix++) id = state + '-' + suffix
  return {
    steps: [...steps, { id, state, stateName: stateName ?? '' }], currentPageId: id,
    descriptionPages: [...descriptionPages, { id, markdown: '' }],
  }
}

export function applyPatch(stored, changes, tags) {
  const item = fullItem(stored)
  if ('expectedState' in changes) {
    const { expectedState, state, stateName } = changes
    if (Object.keys(changes).length !== 3 || !states.includes(state) || typeof stateName !== 'string'
      || !expectedState || typeof expectedState !== 'object' || Array.isArray(expectedState)
      || Object.keys(expectedState).some(key => !['state', 'stateName', 'createdAt'].includes(key))
      || !states.includes(expectedState.state) || typeof expectedState.stateName !== 'string'
      || ('createdAt' in expectedState && expectedState.createdAt !== null && typeof expectedState.createdAt !== 'string')) {
      throw new ApiError(400, 'A guarded state change requires the original and requested state and name.')
    }
    if ('createdAt' in expectedState && expectedState.createdAt !== (item.createdAt ?? null)) {
      throw new ApiError(409, 'This item belongs to a different calendar. The pending state change was discarded.')
    }
    const currentName = item.stateName ?? ''
    const alreadySaved = item.state === state && currentName === stateName.trim()
    if (alreadySaved) return normalizeEvent(item)
    if (item.state !== expectedState.state || currentName !== expectedState.stateName) {
      throw new ApiError(409, 'The task state changed before this edit was saved. Its newer state was kept.')
    }
    return normalizeEvent({ ...item, ...selectState(item, state, stateName) })
  }
  const { cycleState, groupMove, tagEdits, pageEdits, ...values } = changes
  if ('tagEdits' in changes) {
    if ('tagIds' in values || 'groupMove' in changes) throw new ApiError(400, 'Choose one way to edit the tags.')
    values.tagIds = mergeTagEdits(item.tagIds ?? [], tagEdits, tags)
  }
  if ('pageEdits' in changes) {
    if ('descriptionPages' in values) throw new ApiError(400, 'Choose one way to edit the description.')
    values.descriptionPages = mergeDescriptionEdits(item.descriptionPages ?? [], pageEdits)
  }
  if ('cycleState' in changes) {
    if (cycleState !== true || Object.keys(changes).length !== 1) {
      throw new ApiError(400, 'To cycle the state, send cycleState: true on its own.')
    }
    values.currentPageId = nextStep(item).id
  }
  if (!('steps' in values || 'currentPageId' in values)) {
    let workflow = item
    if ('descriptionPages' in values) {
      const pages = values.descriptionPages
      const sameIds = Array.isArray(pages) && pages.length === item.steps.length
        && pages.every((page, index) => page?.id === item.steps[index].id)
      if (!sameIds) {
        throw new ApiError(400, 'Include the workflow steps when changing description page identifiers or order.')
      }
      workflow = { ...item, descriptionPages: pages }
    }
    if ('state' in values) Object.assign(values, selectState(workflow, values.state, values.stateName))
    else if ('stateName' in values) {
      values.steps = workflow.steps.map(step => step.id === workflow.currentPageId ? { ...step, stateName: values.stateName } : step)
    }
  }
  if ('groupMove' in changes) {
    if (!groupMove || typeof groupMove.from !== 'string' || typeof groupMove.to !== 'string'
      || Object.keys(groupMove).length !== 2 || 'tagIds' in values) {
      throw new ApiError(400, 'Specify a source and destination group for the move.')
    }
    const groups = groupIdSet(tags)
    if (!groups.has(groupMove.from) || !groups.has(groupMove.to)) {
      throw new ApiError(400, 'The source and destination must both be group tags.')
    }
    if (!item.tagIds?.includes(groupMove.from)) throw new ApiError(409, 'The item no longer belongs to the source group.')
    values.tagIds = withItemGroup(item.tagIds, groupMove.to, groups)
  }
  return normalizeEvent({ ...item, ...values }, { previousVisibility: item.visibleIn })
}
