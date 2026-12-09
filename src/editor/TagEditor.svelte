<script>
  import { onMount, tick, untrack } from 'svelte'
  import MarkdownEditor from './MarkdownEditor.svelte'

  let { tag = null, onSave, onDelete, onClose } = $props()
  let dialog, nameField
  const initial = untrack(() => tag)
  const draft = $state({
    name: initial?.name ?? '',
    descriptionMarkdown: initial?.descriptionMarkdown ?? '',
    priority: initial?.priority ?? 0,
    color: initial?.color ?? '#6653a5',
    isGroup: initial?.isGroup ?? false,
  })
  let saving = $state(false)
  let confirmingDelete = $state(false)
  let fieldsDisabled = $derived(saving || confirmingDelete)
  let deleteButton = $state()
  let keepButton = $state()
  let error = $state('')

  onMount(() => {
    dialog.showModal()
    nameField.focus({ preventScroll: true })
    return () => dialog?.close()
  })

  async function setDeleteConfirmation(open) {
    confirmingDelete = open
    if (open) error = ''
    await tick()
    const button = open ? keepButton : deleteButton
    button?.focus({ preventScroll: true })
  }

  async function removeTag() {
    if (saving || !confirmingDelete) return
    saving = true
    try {
      await onDelete(initial.id)
      onClose()
    } catch (failure) {
      error = failure instanceof Error ? failure.message : 'Could not delete the tag.'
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
    if (!draft.name.trim()) {
      error = 'Enter a tag name.'
      nameField.focus()
      return
    }
    if (!Number.isSafeInteger(draft.priority)) {
      error = 'Priority must be a whole number.'
      return
    }
    saving = true
    error = ''
    try {
      const saved = await onSave({ ...draft, id: initial?.id, name: draft.name.trim() })
      onClose(saved)
    } catch (failure) {
      error = failure instanceof Error ? failure.message : 'Could not save the tag.'
    } finally {
      saving = false
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="tag-editor-title" oncancel={cancel}>
  <form onsubmit={submit} aria-busy={saving}>
    <header>
      <h2 id="tag-editor-title">{initial ? 'Edit tag' : 'New tag'}</h2>
      <button class="close" aria-label="Close tag editor" type="button" disabled={fieldsDisabled} onclick={() => onClose()}>&times;</button>
    </header>
    <div class="form-body">
      <fieldset class="fields" disabled={fieldsDisabled}>
        <label>
          Name
          <input type="text" required bind:this={nameField} bind:value={draft.name} />
        </label>
        <div class="pair">
          <label>
            Color
            <input type="color" bind:value={draft.color} />
          </label>
          <label>
            Priority
            <input type="number" required step="1" bind:value={draft.priority} />
          </label>
        </div>
        <label class="group">
          <input type="checkbox" bind:checked={draft.isGroup} /> Is group
        </label>
        <div class="description-field">
          <span>Description</span>
          <MarkdownEditor value={draft.descriptionMarkdown} onChange={(markdown) => { draft.descriptionMarkdown = markdown }} label="Tag description" disabled={fieldsDisabled} />
        </div>
      </fieldset>
    </div>
    <footer>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if confirmingDelete}
        <p id="tag-delete-question">Deleting this tag removes it from all items.</p>
        <button type="button" bind:this={keepButton} aria-describedby="tag-delete-question" disabled={saving}
          onclick={() => setDeleteConfirmation(false)}>Keep tag</button>
        <button type="button" class="confirm-delete" aria-describedby="tag-delete-question" disabled={saving}
          onclick={removeTag}>{saving ? 'Deleting…' : 'Delete tag'}</button>
      {:else}
        {#if initial?.id != null}
          <button type="button" class="delete" bind:this={deleteButton} disabled={saving}
            onclick={() => setDeleteConfirmation(true)}>Delete</button>
        {/if}
        <button type="button" disabled={saving} onclick={() => onClose()}>Cancel</button>
        <button type="submit" class="primary" disabled={saving}>{saving ? 'Saving…' : 'Save tag'}</button>
      {/if}
    </footer>
  </form>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: min(31rem, calc(100% - 2rem));
    max-height: calc(100dvh - 2rem);
    margin: auto;
    padding: 0;
    overflow: auto;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 14px;
    box-shadow: var(--dialog-shadow);
  }
  dialog::backdrop { background: var(--backdrop); }
  form { --inset: 12px; --footer-gap: 6px; display: flex; flex-direction: column; max-height: calc(100dvh - 36px); }
  header, footer { display: flex; flex: none; align-items: center; gap: 8px; padding-inline: var(--inset); }
  header { justify-content: space-between; padding-block: 5px; border-bottom: 1px solid var(--line); }
  h2 { margin: 0; font-size: 1.2rem; letter-spacing: -.025em; }
  button { cursor: pointer; color: inherit; }
  button:disabled { opacity: .6; cursor: default; }
  .close { width: 2rem; height: 2rem; padding: 0; border: none; border-radius: 6px; background: transparent; color: var(--text-muted); font-size: 1.6rem; line-height: 1; }
  .close:hover { background: var(--surface-hover); }
  .form-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .fields { display: grid; gap: 7.5px; padding: var(--footer-gap) var(--inset); margin: 0; border: 0; min-width: 0; }
  .fields label, .description-field { display: grid; gap: 5px; min-width: 0; }
  .fields label, .description-field > span { color: var(--text); font-size: .85rem; font-weight: 600; }
  input:not([type=checkbox]) { box-sizing: border-box; width: 100%; height: 2.25rem; border: 1px solid var(--control-border); border-radius: 6px; background: var(--surface); padding: .35rem .6rem; color: var(--text); }
  input[type=color] { padding: .2rem; cursor: pointer; }
  input[type=checkbox] { accent-color: var(--accent); }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .fields .group { display: flex; align-items: center; gap: .4rem; }
  .group input { margin: 0; }
  .error { flex-basis: 100%; margin: 0; color: var(--danger); font-size: .875rem; }
  #tag-delete-question { flex: 1 1 12rem; margin: 0; font-size: 13px; }
  footer { justify-content: flex-end; flex-wrap: wrap; padding-block: var(--footer-gap); border-top: 1px solid var(--line); }
  footer button { padding: .45rem .9rem; border: 1px solid var(--control-border); border-radius: 6px; background: var(--surface); font-size: .85rem; font-weight: 600; }
  footer .primary { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
  .delete { margin-inline-end: auto; color: var(--danger); }
  .confirm-delete { border-color: var(--danger-fill); background: var(--danger-fill); color: var(--on-danger); }
  @media (max-width: 570px) {
    form { --inset: 15px; }
  }
  @media (max-width: 450px) {
    #tag-delete-question { flex-basis: 100%; }
  }
</style>
