<script module>
  const dateTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  function scheduleLabel(start, end) {
    if (start && end) {
      const from = new Date(start)
      const to = new Date(end)
      // Range formatting can insert the year across dates even when the format omits it.
      return from.toDateString() === to.toDateString()
        ? dateTime.formatRange(from, to)
        : `${dateTime.format(from)} – ${dateTime.format(to)}`
    }
    if (start) return 'Starts ' + dateTime.format(new Date(start))
    if (end) return 'Ends ' + dateTime.format(new Date(end))
    return ''
  }
</script>

<script>
  import { getContext } from 'svelte'
  import TagBadge from '../../ui/TagBadge.svelte'
  import ItemName from '../../ui/ItemName.svelte'
  import { connection } from '../../items/connection.js'
  import { itemPresentation, itemStates } from '../../items/item-model.js'

  let { card } = $props()
  const board = getContext('board-state')
  let presentation = $derived(itemPresentation(card.item, board.tags))
  let schedule = $derived(scheduleLabel(card.item.start, card.item.end))
  const maxTags = 3

  function cycle(event) {
    event.stopPropagation()
    board.changeState(card.item, undefined, event.detail === 0)
  }
</script>

<div class="card" style:--card-accent={presentation.accent}>
  <div class="summary">
    <strong class:halted={presentation.state === 'dead'} title={card.label}>
      <ItemName name={card.label} id={card.item.id} />
    </strong>
    {#if schedule}<span class="schedule">{schedule}</span>{/if}
    {#if presentation.tags.length}
      <div class="tags" role="group" aria-label={'Tags: ' + presentation.tags.map(tag => tag.name).join(', ')}>
        {#each presentation.tags.slice(0, maxTags) as tag (tag.id)}
          <TagBadge {tag} compact />
        {/each}
        {#if presentation.tags.length > maxTags}<span>+{presentation.tags.length - maxTags}</span>{/if}
      </div>
    {/if}
  </div>
  <button type="button" class="state-action" data-state-for={card.id} disabled={$connection.offline || board.moving.has(card.id)}
    aria-busy={board.moving.has(card.id)}
    title={presentation.stateDescription}
    aria-label={'Cycle state for ' + card.label + ' · ' + presentation.stateDescription}
    onpointerdowncapture={event => event.stopPropagation()}
    onkeydowncapture={event => event.stopPropagation()} onclickcapture={cycle}>
    <span aria-hidden="true">{itemStates[presentation.state].icon}</span>
    <span class="state-name">{presentation.stateName}</span>
  </button>
</div>

<style>
  .card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 5px;
    padding: 6px;
    border-inline-start: 4px solid var(--card-accent);
    background: color-mix(in srgb, var(--card-accent) 6%, var(--card-surface));
    color: var(--card-text);
    font-family: inherit;
  }
  .summary { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-width: 0; gap: 3px; }
  strong { font-size: 13px; font-weight: 600; line-height: 1.3; }
  .halted { text-decoration: line-through; }
  .schedule { color: var(--text-muted); font-size: 11px; line-height: 1.3; }
  .tags { display: flex; align-items: center; flex-wrap: wrap; gap: 3px; color: var(--text-muted); font-size: 10px; line-height: 1; }
  .state-action {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 48%;
    min-width: 0;
    padding: 2px 5px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .state-action:enabled:hover, .state-action:focus-visible { background: var(--card-action-hover); }
  .state-action:disabled { cursor: not-allowed; }
  .state-action[aria-busy="true"] { cursor: wait; }
  .state-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
</style>
