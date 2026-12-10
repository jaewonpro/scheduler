const defaultStates = ['todo', 'wip', 'done']

export function createWorkflow(state = 'todo', stateName = '') {
  const states = state === 'dead' ? [...defaultStates, state] : defaultStates
  const steps = states.map(value => ({ id: value, state: value, stateName: value === state ? stateName : '' }))
  return {
    steps, currentPageId: state,
    descriptionPages: steps.map(({ id }) => ({ id, markdown: '' })),
  }
}

// Give old notes stable step IDs without modifying storage merely to display them.
export function workflowFor(item) {
  const { steps, currentPageId, descriptionPages, state = 'todo', stateName = '' } = item
  if (steps !== undefined) return { steps, currentPageId, descriptionPages }
  if (!descriptionPages?.length) return createWorkflow(state, stateName)
  const lastId = descriptionPages.at(-1).id
  return {
    steps: descriptionPages.map(({ id }) => ({
      id, state: id === lastId ? state : 'todo', stateName: id === lastId ? stateName : '',
    })),
    currentPageId: lastId, descriptionPages,
  }
}

export function nextStep(item, fromPageId = item.currentPageId) {
  const index = item.steps.findIndex(step => step.id === fromPageId)
  return item.steps[(index + 1) % item.steps.length]
}
