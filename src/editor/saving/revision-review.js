import { defaultVisibility } from '../../../shared/event-visibility.mjs'
import { itemStates } from '../../items/item-model.js'

const itemFields = { title: 'Name', start: 'Start date', end: 'End date', parentId: 'Parent', tagIds: 'Tags' }
const tagFields = { name: 'Name', priority: 'Priority', color: 'Color', isGroup: 'Group tag', descriptionMarkdown: 'Description' }

function same(a, b) {
  return a === b || (a != null && b != null && typeof a === 'object' && typeof b === 'object'
    && JSON.stringify(a) === JSON.stringify(b))
}

function display(value) {
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return '(empty)'
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

function stepLabel(step) {
  const name = itemStates[step.state].label
  return step.stateName ? `${name} · ${step.stateName}` : name
}

function workflow(record) {
  const markdown = new Map(record.descriptionPages.map(page => [page.id, page.markdown]))
  const pages = record.steps.map(({ id, state, stateName }) => ({ id, state, stateName, markdown: markdown.get(id) ?? '' }))
  return { currentPageId: record.currentPageId, pages }
}

function describeWorkflow(flow) {
  return flow.pages.map((page, i) => {
    const current = page.id === flow.currentPageId ? ' (current)' : ''
    return `${i + 1}. ${stepLabel(page)}${current}\n${display(page.markdown)}`
  }).join('\n\n')
}

function mergeWorkflow(base, mine, latest, choose) {
  const [before, local, saved] = [base, mine, latest].map(workflow)
  const [beforeIds, localIds, savedIds] = [before, local, saved].map(flow => flow.pages.map(page => page.id))
  const [basePages, localPages, savedPages] = [before, local, saved].map(flow => new Map(flow.pages.map(page => [page.id, page])))
  const conflictingOrder = !same(localIds, savedIds) && !same(beforeIds, localIds) && !same(beforeIds, savedIds)
  const ids = same(localIds, beforeIds) ? savedIds : localIds

  // Deleting a page competes with editing or newly selecting that page on the other side.
  const conflictingDeletion = before.pages.some(page => {
    const l = localPages.get(page.id)
    const s = savedPages.get(page.id)
    return (!l && s && (!same(page, s) || (saved.currentPageId === page.id && saved.currentPageId !== before.currentPageId)))
      || (!s && l && (!same(page, l) || (local.currentPageId === page.id && local.currentPageId !== before.currentPageId)))
  })
  if (conflictingOrder || conflictingDeletion) {
    return choose('workflow', 'Workflow pages', before, local, saved, describeWorkflow)
  }

  const pages = ids.map((id, i) => {
    const b = basePages.get(id)
    const l = localPages.get(id)
    const s = savedPages.get(id)
    if (!l || !s) return l ?? s
    const label = `Page ${i + 1} · ${stepLabel(s)}`
    const state = page => page && { state: page.state, stateName: page.stateName }
    return {
      id,
      ...choose(`step:${id}`, `${label} · state`, state(b), state(l), state(s), stepLabel),
      markdown: choose(`notes:${id}`, `${label} · notes`, b?.markdown, l.markdown, s.markdown),
    }
  })
  const stepName = id => {
    const index = pages.findIndex(page => page.id === id)
    return `${index + 1}. ${stepLabel(pages[index])}`
  }
  const currentPageId = choose('currentPageId', 'Current step', before.currentPageId, local.currentPageId, saved.currentPageId, stepName)
  return { pages, currentPageId }
}

export function buildRevisionReview(base, local, latest, kind = 'item') {
  const conflicts = []
  function merge(choices) {
    function choose(key, label, before, mine, saved, describe = display) {
      if (same(mine, before) || same(mine, saved)) return saved
      if (same(saved, before)) return mine
      if (!choices) {
        conflicts.push({ key, label, mine: describe(mine), theirs: describe(saved) })
        return saved
      }
      if (choices[key] === 'mine') return mine
      if (choices[key] === 'latest') return saved
      throw new Error(`Choose a version for ${label}.`)
    }

    const merged = { ...latest }
    for (const [key, label] of Object.entries(kind === 'tag' ? tagFields : itemFields)) {
      if (Object.hasOwn(local, key)) merged[key] = choose(key, label, base[key], local[key], latest[key])
    }
    if (kind === 'item') {
      if (local.visibleIn) {
        // Each view is an independent toggle, so concurrent edits to it can only agree.
        const before = base.visibleIn ?? defaultVisibility
        merged.visibleIn = { ...defaultVisibility, ...latest.visibleIn }
        for (const [view, visible] of Object.entries(local.visibleIn)) {
          if (visible !== before[view]) merged.visibleIn[view] = visible
        }
      }
      const { pages, currentPageId } = mergeWorkflow(base, local, latest, choose)
      merged.steps = pages.map(({ id, state, stateName }) => ({ id, state, stateName }))
      merged.descriptionPages = pages.map(({ id, markdown }) => ({ id, markdown }))
      merged.currentPageId = currentPageId
      const current = pages.find(page => page.id === currentPageId)
      merged.state = current.state
      merged.stateName = current.stateName
    }
    return merged
  }

  merge(null)
  return { conflicts, resolve: (choices = {}) => structuredClone(merge(choices)) }
}
