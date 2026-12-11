<script>
  import { onMount, tick, untrack } from 'svelte'
  import EditorCloseButton from './EditorCloseButton.svelte'
  import AutosaveIndicator from './saving/AutosaveIndicator.svelte'
  import DeletedDraft from './saving/DeletedDraft.svelte'
  import DraftConnection from './saving/DraftConnection.svelte'
  import MarkdownEditor from './fields/MarkdownEditor.svelte'
  import { createAutosave } from './saving/autosave.js'
  import { connection } from '../items/connection.js'
  import { preserveEditorFocus } from './editor-focus.js'
  import { showToast } from '../ui/toasts.js'

  let { tag = null, missing = false, onSave, onDelete, onClose, onDiscard } = $props()
  let dialog, nameField
  let markdownEditor
  const initial = untrack(() => tag)
  const draft = $state({
    id: initial?.id ?? null,
    name: initial?.name ?? '',
    descriptionMarkdown: initial?.descriptionMarkdown ?? '',
    priority: initial?.priority ?? 0,
    color: initial?.color ?? '#6653a5',
    isGroup: initial?.isGroup ?? false,
  })
  let saving = $state(false)
  let pending = $state(false)
  let interrupted = $state(false)
  let creating
  let recoveryRequested = false
  let composing = false
  const autosave = $derived(missing ? null : createAutosave({
    save: () => !missing && !$connection.offline && saveDraft(),
    onPending: value => { pending = value },
    onInterrupted: value => { interrupted = value },
  }))
  let confirmingDelete = $state(false)
  let fieldsDisabled = $derived(saving || confirmingDelete || $connection.offline)
  let deleteButton = $state()
  let keepButton = $state()

  onMount(() => {
    dialog.showModal()
    nameField.focus({ preventScroll: true })
    return () => dialog?.close()
  })

  $effect(() => {
    const controller = autosave
    if (!controller) {
      confirmingDelete = false
      interrupted = false
    }
    return () => controller?.dispose()
  })

  $effect(() => {
    autosave?.setOffline($connection.offline)
    if ($connection.offline) composition(false)
  })

  function edited() {
    if (draft.id != null) autosave?.changed()
  }

  function composition(active) {
    composing = active
    if (active) autosave?.pause()
    else if (!confirmingDelete) autosave?.resume()
  }

  export async function flushAutosave() {
    if (missing) return false
    if (creating) return creating
    if (composing || confirmingDelete) return false
    markdownEditor?.syncPendingInput()
    if (interrupted && !saving) return window.confirm('Discard unsaved changes to this tag?')
    return draft.id == null || autosave.flush()
  }

  export function saveNow(focusedDialog) {
    if (missing || (focusedDialog && focusedDialog !== dialog) || fieldsDisabled || composing) return
    markdownEditor?.syncPendingInput()
    if (draft.id == null) dialog.querySelector('form').requestSubmit()
    else autosave.flush()
  }

  export function scheduleReviewedChanges() {
    edited()
  }

  async function setDeleteConfirmation(open) {
    confirmingDelete = open
    if (open) autosave?.pause()
    else if (!composing) autosave?.resume()
    await tick()
    const button = open ? keepButton : deleteButton
    button?.focus({ preventScroll: true })
  }

  async function removeTag() {
    if ($connection.offline || saving || !confirmingDelete) return
    saving = true
    try {
      await onDelete(draft.id)
    } catch (failure) {
      showToast(failure?.message || 'Could not delete the tag.', 'error')
      setDeleteConfirmation(false)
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

  async function saveDraft() {
    if (!draft.name.trim()) {
      showToast('Enter a tag name.', 'error')
      if (draft.id == null) nameField.focus()
      return false
    }
    if (!Number.isSafeInteger(draft.priority)) {
      showToast('Priority must be a whole number.', 'error')
      return false
    }
    const restoreFocus = preserveEditorFocus(dialog)
    try {
      markdownEditor?.flush()
      saving = true
      const saved = await onSave({ ...draft, name: draft.name.trim() })
      if (!saved) return false
      // Keep the text under the caret, including a space before the next word.
      const name = draft.id != null && draft.name.trim() === saved.name ? draft.name : saved.name
      Object.assign(draft, saved, { name })
      return true
    } catch (failure) {
      showToast(failure?.message || 'Could not save the tag.', 'error')
      return false
    } finally {
      saving = false
      await restoreFocus()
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
    creating = saveDraft()
    try {
      if (await creating && recovering) {
        await tick()
        if (document.activeElement === document.body || document.activeElement === dialog) nameField.focus({ preventScroll: true })
      }
    } finally {
      creating = null
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="tag-editor-title" aria-keyshortcuts="Control+S Meta+S" oncancel={cancel}>
  <form onsubmit={submit} aria-busy={saving} oncompositionstart={() => composition(true)} oncompositionend={() => composition(false)}>
    <header>
      <h2 id="tag-editor-title">{draft.id != null ? 'Edit tag' : 'New tag'}</h2>
      <EditorCloseButton label="Close tag editor" disabled={saving || confirmingDelete || missing} {onClose} />
    </header>
    <DraftConnection {interrupted} disabled={fieldsDisabled} onRetry={() => saveNow()} />
    {#if missing}
      <DeletedDraft kind="tag" {saving} onRecover={requestRecovery} {onDiscard} />
    {/if}
    <div class="form-body">
      <fieldset class="fields" disabled={fieldsDisabled}>
        <label>
          Name
          <input type="text" required bind:this={nameField} bind:value={draft.name} oninput={edited} />
        </label>
        <div class="pair">
          <label>
            Color
            <input type="color" bind:value={draft.color} oninput={edited} />
          </label>
          <label>
            Priority
            <input type="number" required step="1" bind:value={draft.priority} oninput={edited} />
          </label>
        </div>
        <label class="group">
          <input type="checkbox" bind:checked={draft.isGroup} onchange={edited} /> Is group
        </label>
        <div class="description-field">
          <span>Description</span>
          <MarkdownEditor bind:this={markdownEditor} bind:value={draft.descriptionMarkdown} onEdit={edited}
            label="Tag description" disabled={fieldsDisabled} />
        </div>
      </fieldset>
    </div>
    <footer hidden={missing}>
      {#if confirmingDelete}
        <p id="tag-delete-question">Deleting this tag removes it from all items.</p>
        <button type="button" bind:this={keepButton} aria-describedby="tag-delete-question" disabled={saving}
          onclick={() => setDeleteConfirmation(false)}>Keep tag</button>
        <button type="button" class="confirm-delete" aria-describedby="tag-delete-question" disabled={saving || $connection.offline}
          onclick={removeTag}>{saving ? 'Deleting…' : 'Delete tag'}</button>
      {:else}
        {#if draft.id != null}
          <button type="button" class="delete" bind:this={deleteButton} disabled={fieldsDisabled}
            onclick={() => setDeleteConfirmation(true)}>Delete</button>
          <AutosaveIndicator {pending} />
        {:else}
          <button type="button" disabled={saving} onclick={() => onClose()}>Cancel</button>
          <button type="submit" class="primary" disabled={fieldsDisabled}>{saving ? 'Saving…' : 'Save tag'}</button>
        {/if}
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
  #tag-delete-question { flex: 1 1 12rem; margin: 0; font-size: 13px; }
  footer { justify-content: flex-end; flex-wrap: wrap; padding-block: var(--footer-gap); border-top: 1px solid var(--line); }
  footer[hidden] { display: none; }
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
