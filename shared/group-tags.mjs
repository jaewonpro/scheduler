export function groupTags(tags) {
  return tags.filter(tag => tag.isGroup)
}

export function groupIdSet(tags) {
  if (tags instanceof Set) return tags
  return new Set(groupTags(tags).map(tag => tag.id))
}

export function groupTagIds(tagIds = [], tagsOrGroupSet) {
  const groups = groupIdSet(tagsOrGroupSet)
  return tagIds.filter(id => groups.has(id))
}

export function groupTagId(tagIds = [], tagsOrGroupSet) {
  const groups = groupIdSet(tagsOrGroupSet)
  return tagIds.find(id => groups.has(id)) ?? null
}

export function withItemGroup(tagIds = [], groupId, tagsOrGroupSet) {
  const groups = groupIdSet(tagsOrGroupSet)
  const index = tagIds.findIndex(id => groups.has(id))
  const result = tagIds.filter(id => !groups.has(id))
  if (groupId != null) result.splice(index < 0 ? result.length : index, 0, groupId)
  return result
}

export function inheritParentGroup(tagIds = [], parentTagIds = [], tagsOrGroupSet) {
  const groups = groupIdSet(tagsOrGroupSet)
  const groupId = groupTagId(tagIds, groups) ?? groupTagId(parentTagIds, groups)
  return withItemGroup(tagIds, groupId, groups)
}
