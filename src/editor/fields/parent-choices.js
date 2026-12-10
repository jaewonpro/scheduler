export function parentChoices(items, itemId) {
  const children = new Map()
  for (const item of items) {
    const parentId = item.parentId ?? null
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId).push(item.id)
  }

  // Walk from roots, skipping the edited item's entire subtree. Cycles and
  // records with missing ancestors are unreachable from a root.
  const allowed = new Set()
  const pending = [...(children.get(null) ?? [])]
  while (pending.length) {
    const id = pending.pop()
    if (id === itemId || allowed.has(id)) continue
    allowed.add(id)
    for (const child of children.get(id) ?? []) pending.push(child)
  }
  return items.filter(item => allowed.has(item.id))
}
