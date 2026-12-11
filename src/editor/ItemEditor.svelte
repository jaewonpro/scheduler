<script>
  import { onMount, tick, untrack } from 'svelte'
  import Icon from '../ui/Icon.svelte'
  import EditorCloseButton from './EditorCloseButton.svelte'
  import MarkdownEditor from './fields/MarkdownEditor.svelte'
  import ParentPicker from './fields/ParentPicker.svelte'
  import StateField from './fields/StateField.svelte'
  import TagPicker from './fields/TagPicker.svelte'
  import AutosaveIndicator from './saving/AutosaveIndicator.svelte'
  import DeletedDraft from './saving/DeletedDraft.svelte'
  import DraftConnection from './saving/DraftConnection.svelte'
  import { createAutosave } from './saving/autosave.js'
  import { connection } from '../items/connection.js'
  import { preserveEditorFocus } from './editor-focus.js'
  import { itemDateWarnings, itemStates } from '../items/item-model.js'
  import { showToast } from '../ui/toasts.js'
  import { defaultVisibility } from '../../shared/event-visibility.mjs'
  import { inheritParentGroup } from '../../shared/group-tags.mjs'
  import { parentChoices } from './fields/parent-choices.js'

  let { item, items, tags, docked = false, missing = false, onSave, onDelete, onClose, onDiscard, onManageTags } = $props()
  const initial = untrack(() => item)
  const draft = $state({
    ...initial,
    visibleIn: { ...defaultVisibility, ...initial.visibleIn },
    parentId: initial.parentId ?? '',
    tagIds: [...(initial.tagIds ?? [])],
    steps: initial.steps.map(step => ({ ...step })),
    descriptionPages: initial.descriptionPages.map(page => ({ ...page })),
  })
  let activePageId = $state(initial.currentPageId)
  let pageIndex = $derived(draft.steps.findIndex(step => step.id === activePageId))
  let activeStep = $derived(draft.steps[pageIndex])
  let activePage = $derived(draft.descriptionPages.find(page => page.id === activePageId))
  let lastPage = $derived(pageIndex === draft.steps.length - 1)
  let markdownEditor = $state()
  let start = $state(localInput(initial.start))
  let end = $state(localInput(initial.end))
  const endInputId = $props.id()
  let endInput
  let dialog = $state()
  let parentButton
  let nameInput = $state()
  let titleButton = $state()
  let editingTitle = $state(initial.id == null)
  let previousTitle = initial.title
  let choosingParent = $state(false)
  let managingTag = $state(false)
  let changingPresentation = false
  let parent = $derived(items.find(candidate => candidate.id === draft.parentId))
  let saving = $state(false)
  let pending = $state(false)
  let interrupted = $state(false)
  let creating
  let recoveryRequested = false
  let composing = false
  const autosave = $derived(missing ? null : createAutosave({
    save: () => !missing && !$connection.offline && save(),
    onPending: value => { pending = value },
    onInterrupted: value => { interrupted = value },
  }))
  let confirmingDelete = $state(false)
  let childConfirmation = $state.raw(null)
  let fieldsDisabled = $derived(saving || confirmingDelete || $connection.offline)
  let deleteButton = $state()
  let keepButton = $state()

  let parentOptions = $derived(parentChoices(items, draft.id))

  let warnings = $derived(start && end ? itemDateWarnings({
    id: draft.id, parentId: draft.parentId, start: instant(start, draft.start), end: instant(end, draft.end),
  }, items) : [])

  onMount(() => {
    const element = dialog
    return () => element.close()
  })

  $effect(() => {
    const controller = autosave
    if (!controller) {
      confirmingDelete = false
      childConfirmation = null
      interrupted = false
    }
    return () => controller?.dispose()
  })

  $effect(() => {
    autosave?.setOffline($connection.offline)
    if ($connection.offline) {
      composing = false
      choosingParent = false
      updateAutosavePause()
    }
  })

  function markEdited() {
    if (draft.id != null) autosave?.changed()
  }

  function updateField(record, key, value) {
    if (record[key] === value) return
    record[key] = value
    markEdited()
  }

  function setComposing(value) {
    composing = value
    updateAutosavePause()
  }

  function updateAutosavePause() {
    if (composing || choosingParent || managingTag || confirmingDelete) autosave?.pause()
    else autosave?.resume()
  }

  export function scheduleReviewedChanges() {
    markEdited()
  }

  export async function flushAutosave() {
    if (missing) return false
    if (creating) return creating
    if (composing || choosingParent || managingTag || confirmingDelete) return false
    markdownEditor?.syncPendingInput()
    if (interrupted && !saving) return window.confirm('Discard unsaved changes to this item?')
    return draft.id == null || autosave.flush()
  }

  export function saveNow(focusedDialog) {
    if (missing || (focusedDialog && focusedDialog !== dialog) || fieldsDisabled || composing || choosingParent || managingTag) return
    markdownEditor?.syncPendingInput()
    if (draft.id == null) dialog.querySelector('form').requestSubmit()
    else autosave.flush()
  }

  $effect(() => {
    const modal = !docked
    // Leave a nested dialog at the top of the native modal stack until it closes.
    if (!dialog || choosingParent || managingTag) return
    if (dialog.open && dialog.matches(':modal') === modal) return
    const focus = dialog.contains(document.activeElement) ? document.activeElement : null
    changingPresentation = true
    try {
      if (dialog.open) dialog.close()
      if (modal) dialog.showModal()
      else dialog.show()
      focus?.focus({ preventScroll: true })
    } finally {
      changingPresentation = false
    }
  })

  async function manageTag(id) {
    managingTag = true
    updateAutosavePause()
    try {
      return await onManageTags(id)
    } finally {
      managingTag = false
      updateAutosavePause()
    }
  }

  export function applyExternalState(saved, baseline) {
    if (saved.id !== draft.id || draft.currentPageId !== baseline.currentPageId ||
      JSON.stringify(draft.steps) !== JSON.stringify(baseline.steps)) return false
    if (JSON.stringify(saved.steps.slice(0, baseline.steps.length)) !== JSON.stringify(baseline.steps)) return false
    // A Board drop can append a blank page. Keep the Markdown currently being edited.
    const pages = new Map(draft.descriptionPages.map(page => [page.id, page]))
    draft.descriptionPages = saved.steps.map(step => pages.get(step.id) ?? { id: step.id, markdown: '' })
    draft.steps = saved.steps.map(step => ({ ...step }))
    draft.currentPageId = saved.currentPageId
    return true
  }

  export function clearDeletedParent(deleted) {
    if (deleted.has(draft.parentId)) draft.parentId = null
  }

  export function clearDeletedTag(id) {
    if (draft.tagIds.includes(id)) draft.tagIds = draft.tagIds.filter(tagId => tagId !== id)
  }

  async function editTitle() {
    previousTitle = draft.title
    editingTitle = true
    await tick()
    nameInput?.focus()
    nameInput?.select()
  }

  function finishTitle() {
    if (!changingPresentation && !saving && draft.title.trim()) {
      draft.title = draft.title.trim()
      editingTitle = false
    }
  }

  async function titleKeydown(event) {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return
    if (event.key === 'Escape' && !previousTitle) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') updateField(draft, 'title', previousTitle)
    finishTitle()
    await tick()
    titleButton?.focus()
  }

  async function closeParentPicker() {
    choosingParent = false
    updateAutosavePause()
    await tick()
    parentButton?.focus()
  }

  function openParentPicker() {
    choosingParent = true
    updateAutosavePause()
  }

  function chooseParent(id) {
    if (id !== draft.parentId && id != null) {
      const chosen = parentOptions.find(candidate => candidate.id === id)
      if (!chosen) {
        closeParentPicker()
        return
      }
      draft.tagIds = inheritParentGroup(draft.tagIds, chosen.tagIds, tags)
    }
    updateField(draft, 'parentId', id)
    closeParentPicker()
  }

  function newPageId() {
    return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  }

  function localInput(value) {
    if (!value) return ''
    const date = new Date(value)
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    return local.toISOString().slice(0, -1).replace(/\.000$/, '').replace(/:(\d\d):00$/, ':$1')
  }

  function instant(value, original) {
    if (!value) return null
    // Keep the original offset if an unchanged time falls in a repeated daylight-saving hour.
    if (value === localInput(original)) return original
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date.toISOString() : null
  }

  function clearEndDate() {
    // A partially typed native date can show segments even when its value is already empty.
    endInput.value = ''
    end = ''
    markEdited()
  }

  function addPage() {
    const id = newPageId()
    draft.steps.push({ id, state: 'wip', stateName: '' })
    draft.descriptionPages.push({ id, markdown: '' })
    selectPage(id)
    markEdited()
  }

  async function selectPage(id) {
    // Let the last DOM edit reach Tiptap before unmounting its page.
    await tick()
    markdownEditor?.flush()
    activePageId = id
  }

  function removePage() {
    if (draft.steps.length === 1) return
    const index = pageIndex
    const removedId = activePageId
    draft.steps.splice(index, 1)
    draft.descriptionPages = draft.descriptionPages.filter(page => page.id !== removedId)
    activePageId = (draft.steps[index] ?? draft.steps[index - 1]).id
    if (draft.currentPageId === removedId) draft.currentPageId = activePageId
    markEdited()
  }

  async function setDeleteConfirmation(open, children = null) {
    childConfirmation = children
    confirmingDelete = open
    updateAutosavePause()
    await tick()
    if (open) keepButton?.focus()
    else deleteButton?.focus()
  }

  async function removeItem() {
    if ($connection.offline || saving || !confirmingDelete) return
    saving = true
    try {
      await onDelete(draft.id, childConfirmation?.token)
    } catch (cause) {
      if (cause?.code === 'has_children') {
        setDeleteConfirmation(true, { token: cause.confirmationToken, count: cause.childCount, changed: !!childConfirmation })
      } else {
        showToast(cause?.message || 'Could not delete the item.', 'error')
        setDeleteConfirmation(false)
      }
    } finally {
      saving = false
    }
  }

  function cancel(event) {
    event.preventDefault()
    if (saving || missing) return
    if (confirmingDelete) setDeleteConfirmation(false)
    else onClose()
  }

  function dockedKeydown(event) {
    if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && !dialog.matches(':modal')) {
      event.stopPropagation()
      cancel(event)
    }
  }

  function requestRecovery() {
    recoveryRequested = true
    try { dialog.querySelector('form').requestSubmit() }
    finally { recoveryRequested = false }
  }

  async function submit(event) {
    event.preventDefault()
    if (fieldsDisabled || composing || creating || (missing ? !recoveryRequested : draft.id != null)) return
    const recovering = missing
    creating = save()
    try {
      if (await creating && recovering) {
        await tick()
        if (document.activeElement === document.body || document.activeElement === dialog) {
          (nameInput ?? titleButton)?.focus({ preventScroll: true })
        }
      }
    } finally {
      creating = null
    }
  }

  async function save() {
    if (!draft.title.trim()) {
      showToast('Enter a name for this item.', 'error')
      if (draft.id == null) await editTitle()
      return false
    }
    const from = instant(start, draft.start)
    const to = instant(end, draft.end)
    if (!from) {
      showToast('Enter a start date and time.', 'error')
      return false
    }
    if (endInput?.validity.badInput || (end && !to)) {
      showToast('Enter a valid end date or clear it.', 'error')
      return false
    }
    if (to && Date.parse(to) <= Date.parse(from)) {
      showToast('End must be after Start.', 'error')
      return false
    }
    const restoreFocus = preserveEditorFocus(dialog)
    try {
      markdownEditor?.flush()
      saving = true
      const record = $state.snapshot(draft)
      const current = record.steps.find(step => step.id === record.currentPageId)
      const saved = await onSave({
        ...record, title: record.title.trim(), state: current.state, stateName: current.stateName.trim(),
        steps: record.steps.map(step => ({ ...step, stateName: step.stateName.trim() })),
        start: from, end: to, parentId: record.parentId || null,
      })
      if (!saved) return false
      const next = structuredClone(saved)
      next.visibleIn = { ...defaultVisibility, ...saved.visibleIn }
      // Keep spaces at the caret so typing the next word can continue after an idle save.
      if (editingTitle && record.title.trim() === next.title) next.title = record.title
      const editingStep = record.steps[pageIndex]
      const returnedStep = next.steps.find(step => step.id === editingStep.id)
      if (returnedStep && editingStep.stateName.trim() === returnedStep.stateName) returnedStep.stateName = editingStep.stateName
      previousTitle = saved.title
      Object.assign(draft, next)
      start = localInput(saved.start)
      end = localInput(saved.end)
      if (!saved.steps.some(step => step.id === activePageId)) activePageId = saved.currentPageId
      return true
    } catch (cause) {
      showToast(cause?.message || 'Could not save the item.', 'error')
      return false
    } finally {
      saving = false
      await restoreFocus()
    }
  }
</script>

<dialog bind:this={dialog} aria-label={draft.title.trim() || 'New item'} aria-keyshortcuts="Control+S Meta+S" oncancel={cancel} onkeydown={dockedKeydown}>
  <form onsubmit={submit} aria-busy={saving}
    oncompositionstart={() => setComposing(true)} oncompositionend={() => setComposing(false)}>
    <header>
      <div class="heading">
        {#if editingTitle}
          <input class="title-input" bind:this={nameInput} bind:value={draft.title} oninput={markEdited} aria-label="Name"
            placeholder="Item name" required disabled={fieldsDisabled} onblur={finishTitle} onkeydown={titleKeydown} />
        {:else}
          <h2><button type="button" class="title-button" bind:this={titleButton} title="Edit name"
            disabled={fieldsDisabled} onclick={editTitle}><span>{draft.title}</span><Icon name="pencil" size={15} /></button></h2>
        {/if}
        <EditorCloseButton label="Close item editor" disabled={saving || confirmingDelete || missing} {onClose} />
      </div>
      <div class="item-info">
        <button type="button" class="parent-link" bind:this={parentButton} aria-haspopup="dialog" title={parent?.title}
          disabled={fieldsDisabled} onclick={openParentPicker}>{parent ? 'Parent: ' + parent.title : 'No Parent'}</button>
        {#if draft.id != null}
          <div class="metadata">
            <span class="item-id">ID #{draft.id}</span>
            {#if draft.createdAt}
              <span><span class="created-label">Created </span><time datetime={draft.createdAt}>{new Date(draft.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
            {:else}
              <span>Creation date unknown</span>
            {/if}
          </div>
        {/if}
      </div>
    </header>
    <DraftConnection {interrupted} disabled={fieldsDisabled} onRetry={() => saveNow()} />
    {#if missing}
      <DeletedDraft kind="item" {saving} onRecover={requestRecovery} {onDiscard} />
    {/if}

    <div class="form-body">
      <fieldset class="body" disabled={saving || confirmingDelete}>
        <fieldset class="item-fields" disabled={$connection.offline}>
          <label>Start date <input type="datetime-local" bind:value={start} oninput={markEdited} step="any" required /></label>
          <div class="end-date-field">
            <div class="end-date-heading">
              <label for={endInputId}>End date</label>
              <button class="clear-date" type="button" aria-label="Clear end date" title="Clear end date" onclick={clearEndDate}>×</button>
            </div>
            <input id={endInputId} type="datetime-local" bind:this={endInput} bind:value={end} oninput={markEdited} step="any" />
          </div>
          <label>State
            <select bind:value={draft.currentPageId} onchange={markEdited}>
              {#each draft.steps as step (step.id)}
                <option value={step.id}>{itemStates[step.state].icon} {step.stateName || itemStates[step.state].label}</option>
              {/each}
            </select>
          </label>
          <div class="visibility-field" role="group" aria-label="Visible in">
            <span>Visible in</span>
            <div class="visibility-buttons">
              {#each ['Month', 'Week', 'Day'] as label}
                {@const view = label.toLowerCase()}
                <button type="button" aria-label={label} title={label} aria-pressed={draft.visibleIn[view]}
                  onclick={() => updateField(draft.visibleIn, view, !draft.visibleIn[view])}>
                  {label[0]}<span>{label.slice(1)}</span>
                </button>
              {/each}
            </div>
          </div>
        </fieldset>
        <TagPicker {tags} busy={managingTag}
          disabled={$connection.offline}
          bind:tagIds={() => draft.tagIds, ids => updateField(draft, 'tagIds', ids)} onManageTags={manageTag} />
        {#if warnings.length}
          <div class="warning" role="status">
            {#each warnings as warning}<p>{warning}</p>{/each}
          </div>
        {/if}

        <section aria-labelledby="item-description-label">
          <div class="section-heading">
            <h3 id="item-description-label">Description</h3>
            <div class="page-actions" role="group" aria-label="Description pages">
              <button type="button" aria-label="Previous page" title="Previous page" disabled={pageIndex <= 0}
                onclick={() => selectPage(draft.steps[pageIndex - 1].id)}><Icon name="previous" size={17} /></button>
              <span class="page-count" aria-live="polite">{pageIndex + 1}/{draft.steps.length}</span>
              {#if lastPage}
                <button type="button" class="add-page" aria-label="Add page" title="Add page" disabled={fieldsDisabled} onclick={addPage}><Icon name="plus" size={17} /></button>
              {:else}
                <button type="button" aria-label="Next page" title="Next page"
                  onclick={() => selectPage(draft.steps[pageIndex + 1].id)}><Icon name="next" size={17} /></button>
              {/if}
              <button type="button" aria-label="Remove page" title="Remove page" disabled={fieldsDisabled || draft.steps.length === 1} onclick={removePage}><Icon name="trash" size={16} /></button>
            </div>
          </div>
          {#if activeStep && activePage}
            {#key activePage.id}
              <MarkdownEditor fill bind:this={markdownEditor} bind:value={activePage.markdown} onEdit={markEdited}
                label="Page description" disabled={fieldsDisabled}>
                {#snippet toolbar()}
                  <StateField bind:state={() => activeStep.state, state => updateField(activeStep, 'state', state)}
                    bind:stateName={() => activeStep.stateName, name => updateField(activeStep, 'stateName', name)}
                    disabled={fieldsDisabled} />
                {/snippet}
              </MarkdownEditor>
            {/key}
          {/if}
        </section>
      </fieldset>
    </div>

    <footer hidden={missing}>
      {#if confirmingDelete}
        <p id="delete-question" class:has-children={childConfirmation}>
          {#if childConfirmation}
            {#if childConfirmation.changed}The child list changed. {/if}
            {#if childConfirmation.count}
              Delete this parent? {childConfirmation.count} {childConfirmation.count === 1 ? 'child will remain as an item' : 'children will remain as items'} with no parent.
            {:else}
              This item now has no children. Delete it permanently?
            {/if}
          {:else}
            Delete this item permanently?
          {/if}
        </p>
        <button type="button" bind:this={keepButton} aria-describedby="delete-question" disabled={saving}
          onclick={() => setDeleteConfirmation(false)}>Keep item</button>
        <button type="button" class="confirm-delete" aria-describedby="delete-question" disabled={saving || $connection.offline}
          onclick={removeItem}>{saving ? 'Deleting…' : 'Delete item'}</button>
      {:else}
        {#if draft.id != null}
          <button type="button" class="delete" bind:this={deleteButton} disabled={fieldsDisabled}
            onclick={() => setDeleteConfirmation(true)}>Delete</button>
          <AutosaveIndicator {pending} />
        {:else}
          <button type="button" class="cancel" disabled={saving} onclick={onClose}>Cancel</button>
          <button type="submit" class="save" disabled={fieldsDisabled}>{saving ? 'Saving…' : 'Save'}</button>
        {/if}
      {/if}
    </footer>
  </form>
</dialog>

{#if choosingParent}
  <ParentPicker candidates={parentOptions} parentId={draft.parentId || null} onClose={closeParentPicker}
    onChoose={chooseParent} />
{/if}

<style>
  dialog { box-sizing: border-box; container-type: inline-size; width: calc(100% - 16px); max-width: none; height: calc(100dvh - 16px); max-height: none; margin: auto; border: 1px solid var(--line); border-radius: 12px; padding: 0; overflow: hidden; color: var(--text); background: var(--surface); box-shadow: var(--dialog-shadow); }
  dialog[open]:not(:modal) { position: relative; inset: auto; width: 100%; height: 100%; min-width: 0; min-height: 0; margin: 0; border: 0; border-radius: 0; box-shadow: none; }
  dialog::backdrop { background: var(--backdrop); }
  form { --footer-gap: 6px; display: flex; flex-direction: column; height: 100%; min-height: 0; }
  header, footer { flex: none; padding-inline: 12px; }
  header { padding-block: 5px; border-bottom: 1px solid var(--line); }
  .heading, .item-info { display: flex; justify-content: space-between; gap: 8px; }
  .heading { align-items: flex-start; }
  .item-info { align-items: baseline; margin-top: 1px; padding-inline-end: 5px; }
  h2 { min-width: 0; margin: 0; font: inherit; }
  .title-input, .title-button { box-sizing: border-box; max-width: 100%; margin: 0; padding: 2px 4px; border: 1px solid transparent; border-radius: 4px; color: inherit; background: transparent; font: inherit; font-size: 21px; font-weight: 650; letter-spacing: -.035em; line-height: 1.25; }
  .title-input { flex: 1; min-width: 0; border-color: var(--control-border); }
  .title-button { display: inline-flex; align-items: baseline; gap: 8px; text-align: left; }
  .title-button span { overflow-wrap: anywhere; }
  .title-button :global(svg) { flex: none; color: var(--text-muted); }
  .title-button:hover { background: var(--surface-hover); }
  :global(.workspace.light) .title-button:enabled:hover :global(svg) { color: var(--light-accent); }
  .parent-link { min-width: 0; padding: 0 5px; border: 0; background: transparent; color: light-dark(#245daa, #96bdff); font: inherit; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: left; text-decoration: underline; text-underline-offset: 2px; }
  .metadata { display: flex; flex: none; max-width: calc(100% - 6rem); flex-wrap: wrap; justify-content: flex-end; gap: 2px 10px; text-align: end; font-size: 12px; color: var(--text-muted); }
  .item-id { font-weight: 650; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .form-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; overscroll-behavior: contain; }
  .body { flex: 1 0 auto; display: flex; flex-direction: column; gap: 7.5px; min-width: 0; margin: 0; border: 0; padding: var(--footer-gap) 12px; }
  .item-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 6px 12px; min-width: 0; border: 0; margin: 0; padding: 0; }
  label, h3, .end-date-field, .visibility-field { font-size: 13px; font-weight: 600; }
  .item-fields label, .end-date-field, .visibility-field { display: grid; min-width: 0; gap: 5px; }
  .visibility-buttons { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
  .visibility-buttons button { height: 36px; padding: 0; border: 1px solid var(--control-border); border-radius: 5px; background: var(--surface); color: var(--text-muted); }
  .visibility-buttons button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  .visibility-buttons button:enabled:hover { box-shadow: inset 0 0 0 1px currentColor; }
  .end-date-heading { display: flex; align-items: center; gap: 2px; }
  .clear-date { display: grid; place-items: center; width: 24px; height: 24px; margin-block: -4px; padding: 0; border: 0; border-radius: 4px; color: var(--text-muted); background: transparent; font-size: 17px; line-height: 1; }
  .clear-date:enabled:hover { color: var(--text); background: var(--surface-hover); }
  .item-fields input, .item-fields select { box-sizing: border-box; width: 100%; min-width: 0; height: 36px; border: 1px solid var(--control-border); border-radius: 5px; padding: 6px 8px; font: inherit; font-weight: 400; color: inherit; background: var(--surface); }
  section { flex: 1 0 auto; display: flex; flex-direction: column; min-width: 0; min-height: min(12rem, 48dvh); }
  .section-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 0; }
  button { cursor: pointer; }
  h3 { margin: 0; }
  .page-actions { display: inline-flex; gap: 2px; align-items: center; }
  .page-count { min-width: 3ch; text-align: center; font-size: 12px; font-variant-numeric: tabular-nums; }
  .page-actions button { display: grid; place-items: center; width: 29px; height: 29px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); }
  .page-actions button:enabled:hover { background: var(--surface-hover); }
  :global(.workspace.light) :is(.clear-date, .page-actions button):enabled:hover { color: var(--light-accent); }
  .page-actions button:disabled { cursor: default; filter: grayscale(1); opacity: .35; }
  .page-actions .add-page { color: var(--accent-text); }
  .warning { padding: 8px 10px; border-left: 3px solid var(--warning-border); background: var(--warning-fill); color: var(--warning-text); }
  .warning p { margin: 0; font-size: 12px; line-height: 1.45; }
  footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; padding-block: var(--footer-gap); border-top: 1px solid var(--line); }
  footer[hidden] { display: none; }
  #delete-question { margin: 0 auto 0 0; font-size: 13px; }
  #delete-question.has-children { flex-basis: 100%; }
  footer button { font-weight: 600; font-size: 13px; border: 1px solid var(--control-border); border-radius: 5px; padding: 7px 15px; background: var(--surface); color: var(--text); }
  .delete { margin-inline-end: auto; color: var(--danger); }
  .confirm-delete { border-color: var(--danger-fill); background: var(--danger-fill); color: var(--on-danger); }
  .save { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  button:disabled { cursor: wait; opacity: .7; }
  @container (max-width: 570px) {
    header, footer { padding-inline: 15px; }
    .body { padding-inline: 15px; padding-top: 15px; }
  }
  @container (max-width: 460px) {
    .item-fields { row-gap: 4px; }
    .item-fields > label:first-child, .end-date-field { grid-column: 1 / -1; }
  }
  @container (max-width: 390px) {
    .visibility-buttons span { display: none; }
  }
  @container (max-width: 360px) {
    .metadata { max-width: calc(100% - 5rem); column-gap: 6px; }
    .created-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  }
</style>
