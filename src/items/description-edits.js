function updateText(before, after) {
  // Send the original text once and only the portion that replaces it.
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = before.length, nextEnd = after.length
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
    end--
    nextEnd--
  }
  return { start, end, text: after.slice(start, nextEnd) }
}

export function descriptionEdits(originalPages = [], editedPages = []) {
  const before = new Map(originalPages.map(page => [page.id, page.markdown]))
  const after = new Map(editedPages.map(page => [page.id, page.markdown]))
  const changes = []
  for (const [id, markdown] of before) {
    if (!after.has(id)) changes.push({ id, before: markdown, after: null })
    else if (markdown !== after.get(id)) changes.push({ id, before: markdown, after: updateText(markdown, after.get(id)) })
  }
  for (const [id, markdown] of after) {
    if (!before.has(id)) changes.push({ id, before: null, after: markdown })
  }
  const previousOrder = [...before.keys()]
  const nextOrder = [...after.keys()]
  if (previousOrder.length === nextOrder.length && previousOrder.every((id, i) => id === nextOrder[i])) return { changes }
  return { changes, order: { before: previousOrder, after: nextOrder } }
}
