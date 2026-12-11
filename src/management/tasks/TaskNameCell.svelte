<script>
  import { getContext } from 'svelte'
  
  import Icon from '../../ui/Icon.svelte'
  import ItemName from '../../ui/ItemName.svelte'

  let { row, api } = $props()
  const openTask = getContext('open-task')
</script>

<div class="task-name" style:padding-inline-start={(row.$level ?? 0) * 18 + 'px'}>
  {#if row.isGroup && row.$count}
    <button class="disclosure" type="button" aria-expanded={row.open !== false}
      aria-label={(row.open === false ? 'Expand ' : 'Collapse ') + row.title}
      onclickcapture={event => {
        event.stopPropagation()
        api.exec(row.open === false ? 'open-row' : 'close-row', { id: row.id })
      }}>
      <Icon name={row.open === false ? 'next' : 'chevron'} size={14} />
      <span>{row.title}</span>
    </button>
  {:else if row.isGroup}
    <span class="empty-group">{row.title}</span>
  {:else}
    <button class="name" type="button" title={row.title}
      onclickcapture={event => { event.stopPropagation(); openTask(row.itemId) }}>
      <ItemName name={row.title} id={row.itemId} />
    </button>
  {/if}
</div>

<style>
  .task-name { display: flex; align-items: center; gap: 4px; min-width: 0; }
  button { border: 0; padding: 0; color: inherit; background: transparent; font: inherit; cursor: pointer; }
  .disclosure { display: flex; align-items: center; gap: 5px; min-width: 0; height: 20px; padding-inline: 3px; font-weight: 600; }
  .disclosure:hover { color: light-dark(var(--accent), var(--wx-color-font)); }
  .empty-group { padding-inline-start: 22px; color: var(--text-muted); font-weight: 600; }
  .disclosure span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { display: inline-flex; min-width: 0; text-align: start; }
  .name:hover { --name-decoration: underline; }
</style>
