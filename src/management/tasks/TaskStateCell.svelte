<script>
  import { getContext } from 'svelte'
  import { connection } from '../../items/connection.js'
  import { itemStates } from '../../items/item-model.js'
  import TagBadge from '../../ui/TagBadge.svelte'

  let { row } = $props()
  const { previews, saving, cycle } = getContext('task-state')
  const colors = { todo: '#cbd5e1', wip: '#f4cd87', done: '#92d4af', dead: '#e8aaa9' }
  let pending = $derived(previews.get(row.itemId))
  let state = $derived(pending?.state ?? row.state)
  let label = $derived(pending ? pending.stateName || itemStates[state].label : row.stateLabel)
  let description = $derived(pending && pending.stateName && pending.stateName !== itemStates[state].label
    ? itemStates[state].label + ' · ' + label : pending ? label : row.stateDescription)

  function cycleState(event) {
    event.stopPropagation()
    cycle(row.item)
  }
</script>

{#if !row.isGroup}
  <button type="button" data-task-state={row.itemId} disabled={$connection.offline || saving.has(row.itemId)}
    aria-busy={saving.has(row.itemId)}
    aria-label={'Cycle state for ' + row.title + ' · ' + description}
    title={description}
    onpointerdowncapture={event => event.stopPropagation()}
    onkeydowncapture={event => event.stopPropagation()} onclickcapture={cycleState}>
    <TagBadge tag={{ name: itemStates[state].icon + ' ' + label, color: colors[state] }} compact />
  </button>
{/if}

<style>
  button { --compact-tag-radius: 4px; display: inline-flex; align-items: center; max-width: 100%; min-height: 24px; padding: 0; border: 0; background: transparent; font: inherit; cursor: pointer; }
  button:enabled:hover { filter: brightness(.94); }
  button:disabled { cursor: not-allowed; }
  button[aria-busy="true"] { cursor: wait; }
</style>
