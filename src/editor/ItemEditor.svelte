<script>
  import { onMount, tick, untrack } from 'svelte'
  import Icon from '../Icon.svelte'
  import MarkdownEditor from './MarkdownEditor.svelte'
  import ParentPicker from './ParentPicker.svelte'
  import StateField from './StateField.svelte'
  import TagPicker from './TagPicker.svelte'
  import { itemDateWarnings } from '../item-model.js'

  let { item, items, tags, onSave, onDelete, onClose, onManageTags } = $props()
  const initial = untrack(() => item)
  const draft = $state({
    ...initial,
    parentId: initial.parentId ?? '',
    stateName: initial.stateName ?? '',
    tagIds: [...(initial.tagIds ?? [])],
    descriptionPages: (initial.descriptionPages ?? []).map(page => ({ ...page })),
  })
  const emptyFirstPage = initial.descriptionPages?.length ? null : newPageId()
  if (emptyFirstPage) draft.descriptionPages.push({ id: emptyFirstPage, markdown: '' })

  let activePageId = $state(untrack(() => draft.descriptionPages[0].id))
  let pageIndex = $derived(draft.descriptionPages.findIndex(page => page.id === activePageId))
  let activePage = $derived(draft.descriptionPages[pageIndex])
  let lastPage = $derived(pageIndex === draft.descriptionPages.length - 1)
  let start = $state(localInput(initial.start))
  let end = $state(localInput(initial.end))
  let dialog, parentButton
  let nameInput = $state()
  let titleButton = $state()
  let editingTitle = $state(initial.id == null)
  let previousTitle = initial.title
  let choosingParent = $state(false)
  let parent = $derived(items.find(candidate => candidate.id === draft.parentId))
  let saving = $state(false)
  let confirmingDelete = $state(false)
  let fieldsDisabled = $derived(saving || confirmingDelete)
  let deleteButton = $state()
  let keepButton = $state()
  let error = $state('')

  let parentOptions = $derived.by(() => {
    if (!initial.id) return items
    const byId = new Map(items.map(record => [record.id, record]))
    return items.filter(record => {
      const visited = new Set()
      for (let current = record; current; current = byId.get(current.parentId)) {
        if (current.id === initial.id || visited.has(current.id)) return false
        visited.add(current.id)
      }
      return true
    })
  })

  let warnings = $derived(start && end ? itemDateWarnings({
    id: initial.id, parentId: draft.parentId, start: instant(start, initial.start), end: instant(end, initial.end),
  }, items) : [])

  onMount(() => {
    dialog.showModal()
    if (editingTitle) nameInput.focus({ preventScroll: true })
    return () => dialog?.close()
  })

  async function editTitle() {
    previousTitle = draft.title
    editingTitle = true
    await tick()
    nameInput?.focus()
    nameInput?.select()
  }

  function finishTitle() {
    if (draft.title.trim()) {
      draft.title = draft.title.trim()
      editingTitle = false
    }
  }

  async function titleKeydown(event) {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return
    if (event.key === 'Escape' && !previousTitle) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') draft.title = previousTitle
    finishTitle()
    await tick()
    titleButton?.focus()
  }

  async function closeParentPicker() {
    choosingParent = false
    await tick()
    parentButton?.focus()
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
    // Keep the original offset if an unchanged time falls in a repeated daylight-saving hour.
    if (value === localInput(original)) return original
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date.toISOString() : null
  }

  function addPage() {
    const id = newPageId()
    draft.descriptionPages.push({ id, markdown: '' })
    activePageId = id
  }

  function removePage() {
    if (pageIndex < 0) return
    const index = pageIndex
    draft.descriptionPages.splice(index, 1)
    activePageId = (draft.descriptionPages[index] ?? draft.descriptionPages[index - 1])?.id
  }

  async function setDeleteConfirmation(open) {
    confirmingDelete = open
    if (open) error = ''
    await tick()
    if (open) keepButton?.focus()
    else deleteButton?.focus()
  }

  async function removeItem() {
    if (saving || !confirmingDelete) return
    saving = true
    try {
      await onDelete(initial.id)
    } catch (cause) {
      error = cause.message || 'Could not delete the item.'
      setDeleteConfirmation(false)
    } finally {
      saving = false
    }
  }

  function cancel(event) {
    event.preventDefault()
    if (saving) return
    if (confirmingDelete) setDeleteConfirmation(false)
    else onClose()
  }

  async function submit(event) {
    event.preventDefault()
    if (fieldsDisabled) return
    error = ''
    if (!draft.title.trim()) {
      error = 'Enter a name for this item.'
      await editTitle()
      return
    }
    const from = instant(start, initial.start)
    const to = instant(end, initial.end)
    if (!from || !to) {
      error = 'Enter valid start and end dates.'
      return
    }
    if (Date.parse(to) <= Date.parse(from)) {
      error = 'End must be after Start.'
      return
    }
    saving = true
    try {
      const record = $state.snapshot(draft)
      if (record.descriptionPages.length === 1 && record.descriptionPages[0].id === emptyFirstPage
        && !record.descriptionPages[0].markdown) record.descriptionPages = []
      await onSave({
        ...record, title: record.title.trim(), stateName: record.stateName.trim(),
        start: from, end: to, parentId: record.parentId || null,
      })
    } catch (cause) {
      error = cause.message || 'Could not save the item.'
    } finally {
      saving = false
    }
  }
</script>

<dialog bind:this={dialog} aria-label={draft.title.trim() || 'New item'} oncancel={cancel}>
  <form onsubmit={submit} aria-busy={saving}>
    <header>
      <div class="heading">
        {#if editingTitle}
          <input class="title-input" bind:this={nameInput} bind:value={draft.title} aria-label="Name"
            placeholder="Item name" required disabled={fieldsDisabled} onblur={finishTitle} onkeydown={titleKeydown} />
        {:else}
          <h2><button type="button" class="title-button" bind:this={titleButton} title="Edit name"
            disabled={fieldsDisabled} onclick={editTitle}><span>{draft.title}</span><Icon name="pencil" size={15} /></button></h2>
        {/if}
        <button type="button" class="parent-link" bind:this={parentButton} aria-haspopup="dialog"
          disabled={fieldsDisabled} onclick={() => { choosingParent = true }}>{parent ? 'Parent: ' + parent.title : 'No Parent'}</button>
      </div>
      {#if initial.id != null}
        <div class="metadata">
          <span class="item-id">ID #{initial.id}</span>
          {#if initial.createdAt}
            <span>Created <time datetime={initial.createdAt}>{new Date(initial.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
          {:else}
            <span>Creation date unknown</span>
          {/if}
        </div>
      {/if}
    </header>

    <div class="form-body">
      <fieldset class="body" disabled={fieldsDisabled}>
        <div class="item-fields">
          <label>Start date <input type="datetime-local" bind:value={start} step="any" required /></label>
          <label>End date <input type="datetime-local" bind:value={end} step="any" required /></label>
          <StateField bind:state={draft.state} bind:stateName={draft.stateName} disabled={fieldsDisabled} />
        </div>
        <TagPicker {tags} bind:tagIds={draft.tagIds} {onManageTags} />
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
                onclick={() => { activePageId = draft.descriptionPages[pageIndex - 1].id }}><Icon name="previous" size={17} /></button>
              <span class="page-count" aria-live="polite">{pageIndex + 1}/{draft.descriptionPages.length}</span>
              {#if lastPage}
                <button type="button" class="add-page" aria-label="Add page" title="Add page" onclick={addPage}><Icon name="plus" size={17} /></button>
              {:else}
                <button type="button" aria-label="Next page" title="Next page"
                  onclick={() => { activePageId = draft.descriptionPages[pageIndex + 1].id }}><Icon name="next" size={17} /></button>
              {/if}
              <button type="button" aria-label="Remove page" title="Remove page" disabled={!activePage} onclick={removePage}><Icon name="trash" size={16} /></button>
            </div>
          </div>
          {#if activePage}
            {#key activePage.id}
              <MarkdownEditor value={activePage.markdown} onChange={markdown => { activePage.markdown = markdown }}
                label="Page description" disabled={fieldsDisabled} />
            {/key}
          {/if}
        </section>
      </fieldset>
    </div>

    <footer>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if confirmingDelete}
        <p id="delete-question">Delete this item permanently?</p>
        <button type="button" bind:this={keepButton} aria-describedby="delete-question" disabled={saving}
          onclick={() => setDeleteConfirmation(false)}>Keep item</button>
        <button type="button" class="confirm-delete" disabled={saving}
          onclick={removeItem}>{saving ? 'Deleting…' : 'Delete item'}</button>
      {:else}
        {#if initial.id != null}
          <button type="button" class="delete" bind:this={deleteButton} disabled={saving}
            onclick={() => setDeleteConfirmation(true)}>Delete</button>
        {/if}
        <button type="button" class="cancel" disabled={saving} onclick={onClose}>Cancel</button>
        <button type="submit" class="save" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      {/if}
    </footer>
  </form>
</dialog>

{#if choosingParent}
  <ParentPicker candidates={parentOptions} parentId={draft.parentId || null} onClose={closeParentPicker}
    onChoose={id => { draft.parentId = id; closeParentPicker() }} />
{/if}

<style>
  dialog { box-sizing: border-box; width: min(889px, calc(100% - 24px)); max-height: calc(100dvh - 32px); margin: auto; border: 1px solid var(--line); border-radius: 12px; padding: 0; color: var(--text); background: var(--surface); box-shadow: var(--dialog-shadow); }
  dialog::backdrop { background: var(--backdrop); }
  form { --footer-gap: 6px; display: flex; flex-direction: column; max-height: calc(100dvh - 36px); }
  header, footer { display: flex; flex: none; align-items: center; gap: 8px; padding-inline: 12px; }
  header { align-items: flex-start; justify-content: space-between; padding-block: 5px; border-bottom: 1px solid var(--line); }
  .heading { display: grid; flex: 1; gap: 1px; min-width: 0; }
  h2 { min-width: 0; margin: 0; font: inherit; }
  .title-input, .title-button { box-sizing: border-box; max-width: 100%; margin: 0; padding: 2px 4px; border: 1px solid transparent; border-radius: 4px; color: inherit; background: transparent; font: inherit; font-size: 21px; font-weight: 650; letter-spacing: -.035em; line-height: 1.25; }
  .title-input { width: 100%; border-color: var(--control-border); }
  .title-button { display: inline-flex; align-items: baseline; gap: 8px; text-align: left; }
  .title-button span { overflow-wrap: anywhere; }
  .title-button :global(svg) { flex: none; color: var(--text-muted); }
  .title-button:hover { background: var(--surface-hover); }
  .parent-link { justify-self: start; max-width: 100%; padding: 0 5px; border: 0; background: transparent; color: var(--link); font: inherit; font-size: 13px; overflow-wrap: anywhere; text-align: left; text-decoration: underline; text-underline-offset: 2px; }
  .metadata { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 6px; font-size: 12px; color: var(--text-muted); }
  .item-id { font-weight: 650; color: var(--text); font-variant-numeric: tabular-nums; }
  .form-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .body { display: grid; gap: 7.5px; min-width: 0; margin: 0; border: 0; padding: var(--footer-gap) 12px var(--footer-gap); }
  .item-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: start; gap: 6px 12px; }
  label, h3 { font-size: 13px; font-weight: 600; }
  .item-fields label { display: grid; min-width: 0; gap: 5px; }
  .item-fields input { box-sizing: border-box; width: 100%; min-width: 0; height: 36px; border: 1px solid var(--control-border); border-radius: 5px; padding: 6px 8px; font: inherit; font-weight: 400; color: inherit; background: var(--surface); }
  section { min-width: 0; --description-height: clamp(240px, calc(28dvh + 64px), 306px); }
  @media (max-height: 480px) {
    section { --description-height: 28dvh; }
  }
  .section-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 0; }
  button { cursor: pointer; }
  h3 { margin: 0; }
  .page-actions { display: inline-flex; gap: 2px; align-items: center; }
  .page-count { min-width: 3ch; text-align: center; font-size: 12px; font-variant-numeric: tabular-nums; }
  .page-actions button { display: grid; place-items: center; width: 29px; height: 29px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); }
  .page-actions button:enabled:hover { background: var(--surface-hover); }
  .page-actions button:disabled { cursor: default; filter: grayscale(1); opacity: .35; }
  .page-actions .add-page { color: var(--accent-text); }
  .warning { padding: 8px 10px; border-left: 3px solid var(--warning-border); background: var(--warning-fill); color: var(--warning-text); }
  .warning p, .error { margin: 0; font-size: 12px; line-height: 1.45; }
  footer { flex-wrap: wrap; justify-content: flex-end; padding-block: var(--footer-gap); border-top: 1px solid var(--line); }
  .error { flex-basis: 100%; color: var(--danger); }
  #delete-question { margin: 0 auto 0 0; font-size: 13px; }
  footer button { font-weight: 600; font-size: 13px; border: 1px solid var(--control-border); border-radius: 5px; padding: 7px 15px; background: var(--surface); color: var(--text); }
  .delete { margin-inline-end: auto; color: var(--danger); }
  .confirm-delete { border-color: var(--danger-fill); background: var(--danger-fill); color: var(--on-danger); }
  .save { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  button:disabled { cursor: wait; opacity: .7; }
  @media (max-width: 690px) {
    .item-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .item-fields > :global(:last-child) { grid-column: 1 / -1; }
  }
  @media (max-width: 570px) {
    header, footer { padding-inline: 15px; }
    header { flex-direction: column; gap: 3px; }
    .heading { width: 100%; }
    .metadata { margin: 0 5px; }
    .body { padding-inline: 15px; padding-top: 15px; }
  }
  @media (max-width: 460px) {
    .item-fields { grid-template-columns: minmax(0, 1fr); row-gap: 4px; }
  }
</style>
