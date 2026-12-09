<script>
  import { tick } from 'svelte'
  import TagBadge from '../TagBadge.svelte'

  let { tags, tagIds = $bindable([]), onManageTags } = $props()
  const id = $props.id()
  let root, trigger
  let open = $state(false)

  let choices = $derived([...tags].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name)))
  let selected = $derived(choices.filter(tag => tagIds.includes(tag.id)))

  function dismissOutside(event) {
    if (open && !root.contains(event.target)) open = false
  }

  function escape(event) {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      open = false
      trigger.focus()
    }
  }

  async function manage(tagId) {
    open = false
    trigger.focus()
    const saved = await onManageTags(tagId)
    await tick()
    if (tagId === null && saved && !tagIds.includes(saved.id)) tagIds = [...tagIds, saved.id]
    if (tagId !== null && !tags.some(tag => tag.id === tagId)) tagIds = tagIds.filter(id => id !== tagId)
    trigger?.focus()
  }
</script>

<svelte:window onpointerdown={dismissOutside} onfocusin={dismissOutside} onkeydown={escape} />

<div class="tag-picker" bind:this={root}>
  <label id={id + '-label'} for={id}>Tags</label>
  <button type="button" class="trigger" {id} bind:this={trigger} aria-expanded={open}
    aria-controls={id + '-choices'} aria-labelledby={id + '-label ' + id + '-summary'}
    onclick={() => { open = !open }}>
    <span id={id + '-summary'} class="summary">
      {#each selected as tag (tag.id)}<TagBadge {tag} />{:else}Select tags{/each}
    </span>
    <span class="chevron" class:expanded={open} aria-hidden="true"></span>
  </button>
  <div id={id + '-choices'} class="choices" role="group" aria-labelledby={id + '-label'} hidden={!open}>
    {#each choices as tag (tag.id)}
      <div class="choice">
        <label>
          <input type="checkbox" value={tag.id} bind:group={tagIds} />
          <TagBadge {tag} />
        </label>
        <button type="button" class="edit" aria-label={'Edit ' + tag.name} onclick={() => manage(tag.id)}>Edit</button>
      </div>
    {/each}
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
  .choice, .choice label { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .choice:hover, .choice:focus-within { border-radius: 4px; background: var(--surface-hover); }
  .choice label { flex: 1; padding: 6px; font-size: 13px; cursor: pointer; overflow-wrap: anywhere; }
  .choice input { flex: none; margin: 0; accent-color: var(--accent); }
  .edit, .add { border: 0; border-radius: 4px; background: transparent; color: var(--accent-text); font-size: 12px; font-weight: 600; }
  .edit { flex: none; padding: 5px 8px; }
  .add { display: block; width: 100%; padding: 8px 7px; text-align: left; }
  .choice + .add { margin-top: 3px; border-top: 1px solid var(--line); }
  .edit:hover, .add:hover { background: var(--surface-hover); }
</style>
