<script>
  import { onDestroy, tick } from 'svelte'
  import { connection } from '../items/connection.js'
  import { createDraftCreation, deleteItem, deleteTag, loadEditorData, loadItem, loadSummaries, loadTag, retainSummaries, saveItem, saveTag } from '../items/events-api.js'
  import { groupIdSet, groupTagId, withItemGroup } from '../../shared/group-tags.mjs'
  import { itemDateWarnings } from '../items/item-model.js'
  import { showToast } from '../ui/toasts.js'
  import { buildRevisionReview } from './saving/revision-review.js'
  import ConflictReview from './saving/ConflictReview.svelte'

  let { docked, onChange, beforeItemWrite } = $props()
  let items = $state.raw([])
  let tags = $state.raw([])
  let draft = $state.raw(null)
  let ItemEditor = $state.raw(null)
  let TagEditor = $state.raw(null)
  let tagDialog = $state.raw(null)
  let opening = $state(false)
  let itemRead
  let openingId
  let deletedWhileOpening
  let tagRead
  let opener
  let editor = $state()
  let tagEditor = $state()
  let navigation = 0
  let baseline
  let itemCreation
  let missingItem = $state(false)
  let missingTag = $state(false)
  let requestedItem
  let revisionReview = $state.raw(null)

  function closeTag(saved = null) {
    if (revisionReview?.kind === 'tag') revisionReview = null
    tagRead?.abort()
    tagRead = null
    tagDialog?.resolve(saved)
    tagDialog = null
    missingTag = false
  }

  function close(focus = 'opener') {
    ++navigation
    revisionReview = null
    const target = opener
    opener = null
    itemRead?.abort()
    itemRead = null
    openingId = null
    deletedWhileOpening = null
    closeTag()
    opening = false
    draft = null
    baseline = null
    missingItem = false
    requestedItem = null
    itemCreation = null
    items = []
    tags = []
    if (focus !== 'none') tick().then(() => {
      if (opening || draft) return
      const active = document.activeElement
      if (active !== document.body && !(focus === 'page' && active === target)) return
      const fallback = document.getElementById('calendar-content')
      const element = focus === 'opener' && target && target !== document.body && target.getClientRects().length ? target : fallback
      element?.focus({ preventScroll: true })
    })
  }

  onDestroy(() => {
    ++navigation
    itemRead?.abort()
    tagRead?.abort()
    tagDialog?.resolve(null)
  })

  async function dismissItem() {
    const intent = ++navigation
    if (revisionReview || tagDialog || !(await editor?.flushAutosave())) return
    if (intent === navigation) close()
  }

  async function discardMissingItem() {
    const next = requestedItem
    close(next ? 'none' : 'opener')
    if (next) {
      await tick()
      await open(next.initial, next.select)
    }
  }

  async function saveShortcut(event) {
    const activeEditor = tagDialog ? tagEditor : editor
    if (!activeEditor || event.defaultPrevented || event.ctrlKey === event.metaKey || event.altKey || event.shiftKey) return
    // Use the letter on remapped Latin keyboards and the physical key on non-Latin layouts.
    const saveKey = event.key.toLowerCase() === 's' || (event.code === 'KeyS' && !/^[a-z]$/i.test(event.key))
    if (!saveKey) return
    event.preventDefault()
    if (event.repeat || event.isComposing || revisionReview) return
    const focusedDialog = event.target.closest?.('dialog')
    // Let the last input, including Tiptap's DOM update, reach the draft before flushing.
    await tick()
    if (!revisionReview && activeEditor === (tagDialog ? tagEditor : editor)) activeEditor.saveNow(focusedDialog)
  }

  async function dismissTag() {
    const dialog = tagDialog
    if (revisionReview || !(await tagEditor?.flushAutosave())) return
    if (tagDialog === dialog) closeTag(dialog.lastSaved)
  }

  export async function open(initial, select) {
    if ($connection.offline) return
    const intent = ++navigation
    if (revisionReview || tagDialog) return
    if (initial.id != null && (baseline?.id === initial.id || openingId === initial.id)) {
      select()
      return
    }
    const target = document.activeElement
    if (editor && !(await editor.flushAutosave())) {
      if (intent === navigation && missingItem) requestedItem = { initial, select }
      return
    }
    if (intent !== navigation) return
    const controller = new AbortController()
    retainSummaries(controller.signal)
    close('none')
    opener = target instanceof HTMLElement ? target : null
    itemRead = controller
    openingId = initial.id
    deletedWhileOpening = new Set()
    opening = true
    itemCreation = createDraftCreation()
    select()
    try {
      const [snapshot, itemModule] = await Promise.all([
        loadEditorData(initial.id, controller.signal), import('./ItemEditor.svelte'),
      ])
      if (controller.signal.aborted) return
      const item = initial.id == null ? initial : snapshot.item
      items = snapshot.items
      tags = snapshot.tags
      ItemEditor = itemModule.default
      baseline = item
      if (deletedWhileOpening.size) removeDeletedReferences(deletedWhileOpening)
      draft = structuredClone(baseline)
    } catch (error) {
      if (!controller.signal.aborted) {
        showToast('Could not open the item. ' + error.message, 'error')
        close('page')
      }
    } finally {
      if (itemRead === controller) {
        openingId = null
        deletedWhileOpening = null
        opening = false
      }
    }
  }

  function removeDeletedReferences(deleted) {
    items = items.filter(item => !deleted.has(item.id)).map(item =>
      deleted.has(item.parentId) ? { ...item, parentId: null } : item
    )
    if (deleted.has(baseline.parentId)) baseline = { ...baseline, parentId: null }
  }

  export function closeDeleted(ids) {
    if (!ids.length) return
    const id = baseline?.id ?? openingId
    if (id != null && ids.includes(id)) {
      close('page')
    } else if (deletedWhileOpening) {
      // A summary response captured before the deletion can still arrive during opening.
      for (const deletedId of ids) deletedWhileOpening.add(deletedId)
    } else if (draft) {
      const deleted = new Set(ids)
      removeDeletedReferences(deleted)
      if (editor) editor.clearDeletedParent(deleted)
      else if (deleted.has(draft.parentId)) draft = { ...draft, parentId: null }
    }
  }

  function withSavedStep(record, saved) {
    const notes = new Map(record.descriptionPages.map(page => [page.id, page]))
    return {
      ...record, state: saved.state, stateName: saved.stateName, modifiedAt: saved.modifiedAt,
      steps: saved.steps, currentPageId: saved.currentPageId,
      descriptionPages: saved.steps.map(step => notes.get(step.id) ?? { id: step.id, markdown: '' }),
    }
  }

  export function applyExternalState(saved, previousModifiedAt) {
    if (baseline?.id !== saved.id || baseline.modifiedAt !== previousModifiedAt || revisionReview) return
    if (editor?.applyExternalState(saved, baseline)) baseline = withSavedStep(baseline, saved)
  }

  async function acceptReview(merged) {
    const { kind, latest } = revisionReview
    revisionReview = null
    if (kind === 'tag') {
      missingTag = false
      const dialog = { ...tagDialog, baseline: latest, tag: merged }
      tagDialog = dialog
      await tick()
      if (tagDialog === dialog) tagEditor?.scheduleReviewedChanges()
    } else {
      missingItem = false
      requestedItem = null
      baseline = latest
      draft = merged
      await tick()
      if (draft === merged) editor?.scheduleReviewedChanges()
    }
  }

  function missingRecord(error, id) {
    return error.code === 'creation_deleted' || (id != null && error.code === 'record_not_found')
  }

  function markItemMissing(id) {
    missingItem = true
    itemCreation = createDraftCreation()
    items = items.filter(item => item.id !== id)
    onChange({ deletedId: id })
  }

  async function replacementItem(edited) {
    const snapshot = await loadSummaries(itemRead.signal, true)
    items = snapshot.items
    tags = snapshot.tags
    const knownTags = new Set(tags.map(tag => tag.id))
    const groups = groupIdSet(tags)
    const ids = edited.tagIds.filter(id => knownTags.has(id))
    return {
      ...edited, id: null, parentId: items.some(item => item.id === edited.parentId) ? edited.parentId : null,
      tagIds: withItemGroup(ids, groupTagId(ids, groups), groups),
    }
  }

  async function handleSaveError(kind, owner, error, edited, previous) {
    const isTag = kind === 'tag'
    const isCurrent = () => owner === (isTag ? tagDialog : draft)
    if (!isCurrent()) throw error
    const local = error.creationDraft ?? edited
    const base = error.creationBaseline ?? previous
    if (error.code === 'version_conflict') {
      try {
        let latest
        if (isTag) {
          latest = await loadTag(local.id, itemRead?.signal)
        } else {
          const snapshot = await loadEditorData(local.id, itemRead?.signal)
          if (!isCurrent()) return
          items = snapshot.items
          tags = snapshot.tags
          latest = snapshot.item
        }
        if (isCurrent()) revisionReview = { kind, latest, review: buildRevisionReview(base, local, latest, kind) }
        return
      } catch (readError) {
        // The record can disappear between a version conflict and loading the latest draft.
        error = readError
      }
    }
    if (!isCurrent() || !missingRecord(error, local.id)) throw error
    const id = error.id ?? local.id
    if (isTag) await markTagMissing(owner, id)
    else markItemMissing(id)
  }

  async function commitItem(edited) {
    const original = draft
    let previous = baseline
    const replacing = missingItem
    if (replacing) {
      edited = await replacementItem(edited)
      previous = null
    }
    if (edited.id != null) {
      await beforeItemWrite(edited.id)
      // The submit snapshot may predate a just-flushed, locally initiated step change.
      if (draft === original && previous.modifiedAt !== baseline.modifiedAt) {
        previous = baseline
        edited = withSavedStep(edited, baseline)
      }
    }
    let saved
    try {
      saved = await saveItem(edited, previous, { items, tags, creation: itemCreation })
    } catch (error) {
      return handleSaveError('item', original, error, edited, previous)
    }
    if (draft === original) {
      baseline = saved
      missingItem = false
      requestedItem = null
      itemCreation = null
      const warnings = itemDateWarnings(saved, items)
      if (warnings.length) showToast(warnings.join(' '), 'warning')
      else if (edited.id == null) showToast('Item saved.')
    }
    if (saved !== previous) onChange(replacing && draft === original ? { recoveredId: saved.id } : undefined)
    return saved
  }

  async function removeItem(id, confirmationToken) {
    const original = draft
    const observed = baseline.modifiedAt
    await beforeItemWrite(id)
    try {
      await deleteItem(id, confirmationToken, draft === original ? baseline.modifiedAt : observed)
    } catch (error) {
      if (draft !== original || !missingRecord(error, id)) throw error
      markItemMissing(id)
      return
    }
    closeDeleted([id])
    onChange({ deletedId: id })
  }

  async function manageTag(id) {
    if ($connection.offline) return null
    closeTag()
    const controller = new AbortController()
    tagRead = controller
    try {
      const [tag, module] = await Promise.all([
        id == null ? null : loadTag(id, controller.signal), import('./TagEditor.svelte'),
      ])
      if (controller.signal.aborted) return null
      TagEditor = module.default
      return new Promise(resolve => { tagDialog = { tag, baseline: tag, creation: createDraftCreation(), resolve } })
    } catch (error) {
      if (!controller.signal.aborted) showToast('Could not open the tag. ' + error.message, 'error')
      return null
    } finally {
      controller.abort()
      if (tagRead === controller) tagRead = null
    }
  }

  async function markTagMissing(dialog, id) {
    missingTag = true
    dialog.creation = createDraftCreation()
    dialog.lastSaved = null
    tags = tags.filter(tag => tag.id !== id)
    await reflectDeletedTag(id)
    onChange({ deletedTagId: id })
  }

  async function commitTag(edited) {
    const dialog = tagDialog
    let previous = dialog.baseline
    if (missingTag) {
      edited = { ...edited, id: null }
      previous = null
    }
    let saved
    try {
      saved = await saveTag(edited, previous, { creation: dialog.creation })
    } catch (error) {
      return handleSaveError('tag', dialog, error, edited, previous)
    }
    if (draft) {
      const { descriptionMarkdown, ...summary } = saved
      tags = tags.some(tag => tag.id === saved.id)
        ? tags.map(tag => tag.id === saved.id ? summary : tag) : [...tags, summary]
    }
    const changed = saved !== dialog.baseline
    if (tagDialog === dialog) missingTag = false
    dialog.creation = null
    dialog.baseline = saved
    dialog.lastSaved = saved
    if (changed) {
      if (edited.id == null && tagDialog === dialog) showToast('Tag saved.')
      onChange()
    }
    return saved
  }

  async function reflectDeletedTag(id) {
    editor?.clearDeletedTag(id)
    if (baseline?.id == null || !baseline.tagIds.includes(id)) return
    // The tag deletion also advances the item's version. Keep concurrent edits subject to review.
    const expected = { ...baseline, tagIds: baseline.tagIds.filter(tagId => tagId !== id) }
    baseline = expected
    try {
      const latest = await loadItem(expected.id, itemRead?.signal)
      const sameFields = Object.entries(expected).every(([key, value]) =>
        key === 'modifiedAt' || value === latest[key] || JSON.stringify(value) === JSON.stringify(latest[key]))
      if (baseline === expected && sameFields) baseline = latest
    } catch (error) {
      if (error.name !== 'AbortError') showToast('Tag deleted. Could not refresh the item. ' + error.message, 'warning')
    }
  }

  async function removeTag(id) {
    const dialog = tagDialog
    try {
      await deleteTag(id, dialog.baseline.modifiedAt)
    } catch (error) {
      if (tagDialog !== dialog || !missingRecord(error, id)) throw error
      await markTagMissing(dialog, id)
      return
    }
    tags = tags.filter(tag => tag.id !== id)
    items = items.map(item => item.tagIds?.includes(id) ? { ...item, tagIds: item.tagIds.filter(tagId => tagId !== id) } : item)
    if (tagDialog === dialog) await reflectDeletedTag(id)
    if (tagDialog === dialog) closeTag()
    onChange({ deletedTagId: id })
  }
</script>

<svelte:window onkeydowncapture={saveShortcut} />

{#if draft || opening}
  <div class:editor-dock={docked}>
    {#if opening}
      <p class="opening" role="status">Opening item…</p>
    {:else}
      {#key draft}
        <ItemEditor bind:this={editor} item={draft} {items} {tags} {docked} onSave={commitItem} onDelete={removeItem}
          onClose={dismissItem} onManageTags={manageTag} missing={missingItem} onDiscard={discardMissingItem} />
      {/key}
    {/if}
  </div>
{/if}
{#if tagDialog}
  {#key tagDialog}
    <TagEditor bind:this={tagEditor} tag={tagDialog.tag} onSave={commitTag} onDelete={removeTag} onClose={dismissTag}
      missing={missingTag} onDiscard={() => closeTag()} />
  {/key}
{/if}
{#if revisionReview}
  <ConflictReview review={revisionReview.review} onResolve={acceptReview} onCancel={() => { revisionReview = null }} />
{/if}

<style>
  .editor-dock {
    flex: 0 0 clamp(390px, 34%, 470px);
    height: 100%;
    min-height: 0;
    min-width: 0;
    box-sizing: border-box;
    border-inline-start: 1px solid var(--border-grid);
    background: var(--bg-surface);
  }
  .opening { padding: 12px; color: var(--text-muted); font-size: 13px; }
  :not(.editor-dock) > .opening { position: fixed; z-index: 5; inset-inline-end: 16px; bottom: 16px; }
</style>
