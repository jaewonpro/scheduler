<script>
  import { onMount } from 'svelte'
  import Icon from '../../ui/Icon.svelte'

  let { candidates, parentId, onChoose, onClose } = $props()
  let dialog, search
  let query = $state('')
  let rows = []
  let matches = $derived.by(() => {
    const term = query.trim().toLowerCase()
    if (!term) return candidates
    const id = /^#?(\d+)$/.exec(term)?.[1]
    return candidates.filter(item =>
      item.title.toLowerCase().includes(term) || (id && String(item.id).startsWith(id))
    )
  })

  onMount(() => {
    dialog.showModal()
    search.focus({ preventScroll: true })
    return () => dialog?.close()
  })

  function choose(id) {
    dialog.close()
    onChoose(id)
  }

  function cancel() {
    dialog.close()
    onClose()
  }

  function navigate(event, index = -1) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    } else if (event.key === 'ArrowDown' && index + 1 < matches.length) {
      event.preventDefault()
      rows[index + 1].focus()
    } else if (event.key === 'ArrowUp' && index >= 0) {
      event.preventDefault()
      const previous = index === 0 ? search : rows[index - 1]
      previous.focus()
    } else if (event.key === 'Enter' && index === -1) {
      const id = query.trim().replace(/^#/, '')
      const exact = matches.find(item => String(item.id) === id)
      event.preventDefault()
      if (exact || matches.length === 1) choose((exact ?? matches[0]).id)
      else rows[0]?.focus()
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="parent-picker-title"
  oncancel={event => { event.preventDefault(); cancel() }}>
  <div class="panel">
    <header><h2 id="parent-picker-title">Choose parent</h2></header>
    <div class="search">
      <Icon name="search" size={17} />
      <input bind:this={search} type="search" bind:value={query} aria-label="Search by item name or ID"
        placeholder="Search by item name or ID" onkeydown={event => navigate(event)} />
    </div>

    <ul aria-label="Parent items">
      {#each matches as item, index (item.id)}
        <li>
          <button type="button" bind:this={rows[index]} class:selected={item.id === parentId}
            aria-current={item.id === parentId ? 'true' : undefined}
            onclick={() => choose(item.id)} onkeydown={event => navigate(event, index)}>
            <span class="name">{item.title}</span>
            {#if item.id === parentId}<span class="current">Current</span>{/if}
            <span class="id">#{item.id}</span>
          </button>
        </li>
      {:else}
        <li><p role="status">{query.trim() ? 'No matching items.' : 'No items available as a parent.'}</p></li>
      {/each}
    </ul>

    <footer>
      {#if parentId}<button type="button" class="remove" onclick={() => choose(null)}>Remove parent</button>{/if}
      <button type="button" onclick={cancel}>Cancel</button>
    </footer>
  </div>
</dialog>

<style>
  dialog { box-sizing: border-box; width: min(31rem, calc(100% - 2rem)); height: min(29rem, calc(100dvh - 2rem)); margin: auto; padding: 0; color: var(--text-primary); background: var(--bg-surface); border: 1px solid var(--border-grid); border-radius: 14px; box-shadow: var(--shadow-dialog); }
  dialog::backdrop { background: var(--bg-backdrop); }
  .panel { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; height: 100%; }
  header { padding: .45rem 1.25rem; }
  h2 { margin: 0; font-size: 1.2rem; letter-spacing: -.025em; }
  .search { display: flex; flex: none; align-items: center; gap: .5rem; margin: 0 1.25rem .65rem; padding: 0 .65rem; border: 1px solid var(--border-control); border-radius: 6px; color: var(--text-muted); }
  .search:focus-within { border-color: var(--outline-focus); }
  input { flex: 1; min-width: 0; padding: .55rem 0; color: var(--text-primary); border: 0; outline: none; background: transparent; font: inherit; font-size: .875rem; }
  ul { margin: 0 .8rem; padding: 0; list-style: none; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
  button { font: inherit; cursor: pointer; }
  li button { display: flex; align-items: center; gap: .65rem; width: 100%; padding: .65rem .55rem; border: 0; border-radius: 5px; color: inherit; background: transparent; text-align: left; font-size: .875rem; }
  li button:hover, li button:focus-visible, li .selected { background: var(--bg-hover); }
  li button:is(:hover, :focus-visible, .selected) .id { color: var(--text-action); }
  li button:focus-visible { outline: 2px solid var(--outline-focus); outline-offset: -2px; }
  .name { flex: 1; overflow-wrap: anywhere; }
  .current, .id { flex: none; font-size: .76rem; color: var(--text-muted); }
  .id { font-variant-numeric: tabular-nums; }
  p { margin: .65rem .55rem; font-size: .875rem; color: var(--text-muted); }
  footer { display: flex; justify-content: flex-end; align-items: center; gap: .5rem; margin-top: .4rem; padding: .45rem 1.25rem; border-top: 1px solid var(--border-grid); }
  footer button { padding: .45rem .9rem; border: 1px solid var(--border-control); border-radius: 6px; background: var(--bg-surface); color: inherit; font-size: .85rem; font-weight: 600; }
  .remove { margin-right: auto; padding-inline: 0; border-color: transparent; color: var(--text-action); }
</style>
