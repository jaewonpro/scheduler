<script>
  import { tick } from 'svelte'
  import TagBadge from '../../ui/TagBadge.svelte'
  import { groupTagId, withItemGroup } from '../../../shared/group-tags.mjs'

  let { tags, tagIds = $bindable([]), busy = false, disabled = false, onManageTags } = $props()
  const id = $props.id()
  let root, trigger
  let open = $state(false)

  $effect(() => {
    if (disabled) open = false
  })

  let choices = $derived([...tags].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name)))
  let selected = $derived(choices.filter(tag => tagIds.includes(tag.id)))
  let categories = $derived(choices.filter(tag => tag.isGroup))
  let regularTags = $derived(choices.filter(tag => !tag.isGroup))
  let category = $derived(groupTagId(tagIds, tags))

  function dismissOutside(event) {
    if (open && !root.contains(event.target)) open = false
  }

  function escape(event) {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      open = false
      trigger.focus()
    }
  }

  function chooseTag(tag, checked) {
    if (tag.isGroup) tagIds = withItemGroup(tagIds, tag.id, tags)
    else if (!checked) tagIds = tagIds.filter(id => id !== tag.id)
    else if (!tagIds.includes(tag.id)) tagIds = [...tagIds, tag.id]
  }

  async function manage(tagId) {
    open = false
    trigger.focus()
    const wasGroup = tags.find(tag => tag.id === tagId)?.isGroup
    const wasSelected = tagIds.includes(tagId)
    const saved = await onManageTags(tagId)
    await tick()
    if (saved && (tagId === null || (wasSelected && saved.id !== tagId) ||
      (!wasGroup && saved.isGroup && tagIds.includes(saved.id)))) chooseTag(saved, true)
    if (tagIds.includes(tagId) && !tags.some(tag => tag.id === tagId)) tagIds = tagIds.filter(id => id !== tagId)
    trigger?.focus()
  }
</script>

{#snippet choice(tag)}
  <div class="choice">
    <label>
      <input type={tag.isGroup ? 'radio' : 'checkbox'} value={tag.id} name={tag.isGroup ? id + '-category' : undefined}
        checked={tag.isGroup ? category === tag.id : tagIds.includes(tag.id)}
        onchange={event => chooseTag(tag, event.currentTarget.checked)} />
      <TagBadge {tag} />
    </label>
    <button type="button" class="edit" aria-label={'Edit ' + tag.name} onclick={() => manage(tag.id)}>Edit</button>
  </div>
{/snippet}

<svelte:window onpointerdown={dismissOutside} onfocusin={dismissOutside} onkeydowncapture={escape} />

<div class="tag-picker" bind:this={root}>
  <label id={id + '-label'} for={id}>Tags</label>
  <button type="button" class="trigger" {id} bind:this={trigger} aria-expanded={open} disabled={busy || disabled} aria-busy={busy}
    aria-controls={id + '-choices'} aria-labelledby={id + '-label ' + id + '-summary'}
    onclick={() => { open = !open }}>
    <span id={id + '-summary'} class="summary">
      {#if busy}Opening tag…
      {:else}{#each selected as tag (tag.id)}<TagBadge {tag} />{:else}Select tags{/each}{/if}
    </span>
    <span class="chevron" class:expanded={open} aria-hidden="true"></span>
  </button>
  <div id={id + '-choices'} class="choices" role="group" aria-labelledby={id + '-label'} hidden={!open}>
    {#if categories.length}
      <fieldset>
        <legend>Category</legend>
        <div class="choice"><label>
          <input type="radio" name={id + '-category'} checked={category == null}
            onchange={() => { tagIds = withItemGroup(tagIds, null, tags) }} />
          No category
        </label></div>
        {#each categories as tag (tag.id)}{@render choice(tag)}{/each}
      </fieldset>
    {/if}
    {#if regularTags.length}
      <fieldset>
        {#if categories.length}<legend>Tags</legend>{/if}
        {#each regularTags as tag (tag.id)}{@render choice(tag)}{/each}
      </fieldset>
    {/if}
    <button type="button" class="add" onclick={() => manage(null)}>Add Tag</button>
  </div>
</div>

<style>
  .tag-picker { position: relative; min-width: 0; }
  .tag-picker > label { display: block; margin-bottom: 5px; font-size: 13px; font-weight: 600; }
  button { font: inherit; color: inherit; cursor: pointer; }
  .trigger { display: flex; align-items: center; justify-content: space-between; gap: 10px; box-sizing: border-box; width: 100%; min-height: 36px; padding: 6px 10px; background: var(--surface); border: 1px solid var(--control-border); border-radius: 5px; text-align: left; font-size: 13px; }
  .summary { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
  .chevron { flex: none; width: 6px; height: 6px; margin-right: 3px; border: solid var(--text-muted); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  .chevron.expanded { transform: rotate(225deg); }
  .choices { position: absolute; z-index: 2; left: 0; right: 0; top: calc(100% + 3px); max-height: min(14rem, 35dvh); overflow-y: auto; overscroll-behavior: contain; padding: 4px; border: 1px solid var(--control-border); border-radius: 6px; background: var(--surface); box-shadow: var(--popup-shadow); }
  .choices fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  .choices legend { padding: 4px 6px; font-size: 12px; font-weight: 600; color: var(--text-muted); }
  .choice, .choice label { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .choice:hover, .choice:focus-within { border-radius: 4px; background: var(--surface-hover); }
  .choice label { flex: 1; padding: 6px; font-size: 13px; cursor: pointer; overflow-wrap: anywhere; }
  .choice input { flex: none; margin: 0; accent-color: var(--accent); }
  .edit, .add { border: 0; border-radius: 4px; background: transparent; color: var(--accent-text); font-size: 12px; font-weight: 600; }
  .edit { flex: none; padding: 5px 8px; }
  .add { display: block; width: 100%; padding: 8px 7px; text-align: left; }
  fieldset + .add { margin-top: 3px; border-top: 1px solid var(--line); }
  .edit:hover, .add:hover { background: var(--surface-hover); }
  :global(.workspace.light) .choice:is(:hover, :focus-within) { color: var(--light-accent); }
  :global(.workspace.light) .choice:is(:hover, :focus-within) .edit,
  :global(.workspace.light) .add:hover { text-decoration: underline; }
</style>
