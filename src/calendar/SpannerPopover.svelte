<script>
  import { tick } from 'svelte'
  import { itemAccent, itemStates } from '../items/item-model.js'
  import Icon from '../ui/Icon.svelte'
  import ItemName from '../ui/ItemName.svelte'
  import TagBadge from '../ui/TagBadge.svelte'

  let { period, groups, excludedTagIds, selectedIds, onPick } = $props()
  const uid = $props.id()
  const periodLabels = { day: 'Today', week: 'This week', month: 'This month' }
  let sections = $derived([
    { key: 'this', label: periodLabels[period], entries: groups.thisPeriod },
    { key: 'all', label: 'All ' + period, entries: groups.allPeriod },
  ])
  let count = $derived(groups.thisPeriod.length + groups.allPeriod.length)
  let label = $derived(`Spanning items (${count})` + (groups.hasEndpoint
    ? ' · Includes items starting or ending ' + periodLabels[period].toLowerCase() : ' · All ' + period))
  let open = $state(false)
  let root = $state()
  let trigger = $state()
  let panel = $state()

  const dateOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
  const minutes = new Intl.DateTimeFormat(undefined, dateOptions)
  const seconds = new Intl.DateTimeFormat(undefined, { ...dateOptions, second: '2-digit' })
  const milliseconds = new Intl.DateTimeFormat(undefined, { ...dateOptions, second: '2-digit', fractionalSecondDigits: 3 })

  function formatDate(value) {
    const date = new Date(value)
    if (date.getMilliseconds()) return milliseconds.format(date)
    if (date.getSeconds()) return seconds.format(date)
    return minutes.format(date)
  }

  async function toggle() {
    open = !open
    if (!open) return
    await tick()
    panel?.querySelector('button')?.focus({ preventScroll: true })
  }

  function closeOutside(event) {
    if (open && !root?.contains(event.target)) open = false
  }

  function close() {
    open = false
    trigger?.focus({ preventScroll: true })
  }

  function escape(event) {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  function pick(id) {
    close()
    onPick(id)
  }

  $effect(() => {
    if (!count) open = false
  })
</script>

<svelte:window onpointerdown={closeOutside} onfocusin={closeOutside} onkeydown={escape} />

{#if count}
  <div class="spanners" bind:this={root}>
    <button type="button" class="launcher" bind:this={trigger} aria-label={label} title={label}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? uid + '-panel' : undefined} onclick={toggle}>
      <Icon name="layers" size={22} />
      <span class="badge-count" class:endpoint={groups.hasEndpoint} aria-hidden="true">{count}</span>
    </button>
    {#if open}
      <dialog open class="panel" id={uid + '-panel'} bind:this={panel} aria-label="Spanning items">
        {#each sections as group (group.key)}
          {#if group.entries.length}
            <section aria-labelledby={uid + '-' + group.key}>
              <h3 id={uid + '-' + group.key}>{group.label}</h3>
              <ul>
                {#each group.entries as { event, starts, ends } (event.id)}
                  {@const { item, state, stateName, tags } = event.extendedProps}
                  {@const selected = selectedIds.includes(Number(event.id))}
                  <li>
                    <button type="button" class="card" class:selected
                      style:--card-accent={itemAccent(tags, excludedTagIds)}
                      style:--name-decoration={state === 'dead' ? 'line-through' : 'none'}
                      onclick={() => pick(Number(event.id))}>
                      <span class="heading">
                        <span class="title"><ItemName name={item.title} id={item.id} /></span>
                        <span class="state"><span aria-hidden="true">{itemStates[state].icon}</span> {stateName || itemStates[state].label}</span>
                      </span>
                      <span class="dates">
                        {#if starts}<span class="boundary">Starts</span>{/if}
                        <time datetime={item.start}>{formatDate(item.start)}</time> –
                        {#if ends}<span class="boundary">Ends</span>{/if}
                        <time datetime={item.end}>{formatDate(item.end)}</time>
                      </span>
                      {#if tags.length}
                        <span class="tags">
                          {#each tags as tag (tag.id)}<TagBadge {tag} compact />{/each}
                        </span>
                      {/if}
                      {#if selected}<span class="sr-only">Selected</span>{/if}
                    </button>
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
        {/each}
      </dialog>
    {/if}
  </div>
{/if}

<style>
  .spanners {
    --launcher-size: 44px;
    --panel-offset: calc(var(--launcher-size) + 10px);
    position: absolute;
    inset: clamp(14px, 3cqi, 20px);
    z-index: 3;
    pointer-events: none;
  }
  .launcher {
    position: absolute;
    inset-block-end: 0;
    inset-inline-end: 0;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    inline-size: var(--launcher-size);
    block-size: var(--launcher-size);
    padding: 0;
    border: 1px solid var(--border-control);
    border-radius: 50%;
    color: var(--text-primary);
    background: var(--bg-surface);
    box-shadow: var(--shadow-popup);
    pointer-events: auto;
    cursor: pointer;
  }
  .launcher:hover, .launcher[aria-expanded="true"] { color: var(--text-action); background: var(--bg-hover); }
  .badge-count {
    position: absolute;
    inset-block-start: -3px;
    inset-inline-end: -4px;
    min-inline-size: 1.2rem;
    box-sizing: border-box;
    padding: 3px 5px;
    border-radius: 1rem;
    color: var(--text-on-brand);
    background: var(--text-today);
    box-shadow: 0 0 0 2px var(--bg-surface);
    font-size: 11px;
    font-weight: 700;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
  }
  .badge-count.endpoint { background: var(--border-now); }
  .panel {
    position: absolute;
    inset: auto;
    inset-block-end: var(--panel-offset);
    inset-inline-end: 0;
    box-sizing: border-box;
    margin: 0;
    inline-size: min(23rem, 100%);
    max-block-size: min(28rem, calc(100% - var(--panel-offset)));
    overflow: auto;
    overscroll-behavior: contain;
    pointer-events: auto;
    padding: 10px;
    border: 1px solid var(--border-control);
    border-radius: 7px;
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 12px;
    box-shadow: var(--shadow-popup);
  }
  section + section { margin-block-start: 12px; }
  h3 { margin: 0 0 5px; font-size: 13px; line-height: 1.4; }
  ul { display: grid; gap: 5px; margin: 0; padding: 0; list-style: none; }
  li { min-width: 0; }
  .panel .card {
    display: grid;
    gap: 3px;
    width: 100%;
    height: auto;
    padding: 6px 8px;
    border: 0;
    border-inline-start: 4px solid var(--card-accent);
    color: var(--text-primary);
    background: color-mix(in srgb, var(--card-accent) 6%, var(--bg-card));
    font-weight: 400;
    line-height: 1.35;
    text-align: start;
    cursor: pointer;
  }
  .card:hover { background: color-mix(in srgb, var(--card-accent) 12%, var(--bg-card)); }
  .card.selected { box-shadow: inset 0 0 0 2px var(--ring-selected); }
  .card:focus-visible { outline-offset: 0; }
  .heading { display: flex; min-width: 0; align-items: baseline; gap: 8px; }
  .title { display: flex; flex: 1; min-width: 0; font-size: 13px; font-weight: 600; }
  .state { max-inline-size: 45%; text-align: end; overflow-wrap: anywhere; }
  .boundary { margin-inline-end: 4px; color: var(--text-action); font-weight: 600; }
  .dates { color: var(--text-muted); overflow-wrap: anywhere; }
  .tags { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
