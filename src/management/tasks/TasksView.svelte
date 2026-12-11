<script>
  import { getContext, setContext, tick } from 'svelte'
  import { Grid, Willow, WillowDark } from '@svar-ui/svelte-grid'

  import { makeDraft } from '../../items/item-model.js'
  import { createTaskRows, nextTaskGroupingChange } from './task-groups.js'
  import { weekLabel } from '../../calendar/week-number.js'
  
  import ManagementPanel from '../ManagementPanel.svelte'
  import TaskNameCell from './TaskNameCell.svelte'
  import TaskStateCell from './TaskStateCell.svelte'
  import TaskTagsCell from './TaskTagsCell.svelte'

  let { items, tags, selectedItemId, onOpenItem, dark } = $props()
  const { changes, previews, saving } = getContext('task-state-changes')
  setContext('open-task', id => onOpenItem({ id }))
  setContext('task-state', { previews, saving, cycle: changes.cycle })
  let gridFrame
  let Theme = $derived(dark ? WillowDark : Willow)

  const headingFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
  const formatDate = value => value ? dateFormat.format(new Date(value)) : ''
  const columns = [
    { id: 'title', header: 'Name', width: 230, flexgrow: 2, cell: TaskNameCell, sort: true },
    { id: 'tagNames', header: 'Tags', width: 130, flexgrow: 1, cell: TaskTagsCell, sort: true },
    { id: 'start', header: 'Start', width: 140, template: formatDate, sort: true },
    { id: 'end', header: 'End', width: 140, template: formatDate, sort: true },
    { id: 'stateLabel', header: 'State', width: 120, cell: TaskStateCell, sort: true },
  ]
  const groupedColumns = columns.map(column => ({
    ...column,
    sort(a, b) {
      // Keep the bucket and category headers in place when sorting the tasks within them.
      if (a.isGroup && b.isGroup) return 0
      return (a[column.id] ?? '').localeCompare(b[column.id] ?? '')
    },
  }))

  const groupOptions = [
    { id: 'category', label: 'Category' },
    { id: 'date', label: 'Date' },
    { id: 'none', label: 'None' },
  ]
  const preferenceKey = 'calendar.tasks.grouping'
  const collapsedByGroup = { category: new Set(), date: new Set(), none: new Set() }
  let grouping = $state('category')
  try {
    const saved = localStorage.getItem(preferenceKey)
    if (groupOptions.some(option => option.id === saved)) grouping = saved
  } catch {
    // Use the default grouping when browser storage is unavailable.
  }

  let now = $state(Date.now())
  let today = $derived(new Date(now))
  let rows = $derived(createTaskRows(items, tags, grouping, collapsedByGroup[grouping], new Date(now)))

  // SVAR's rowStyle accepts class names. Share one color rule across all rows with that accent.
  let accentRules = $derived([...new Set(tags.map(tag => tag.color))]
    .filter(color => /^#[\da-f]{6}$/i.test(color))
    .map(color => `.task-grid .task-accent-${color.slice(1)} { --task-accent: ${color}; }`).join('\n'))
  const rowStyle = row => row.isGroup ? '' : 'task-item-row task-accent-' + row.accent.slice(1)
  const cellStyle = (row, column) => !row.isGroup && (column.id === 'tagNames' || column.id === 'stateLabel') ? 'task-badge-cell' : ''

  function activateRow(event) {
    if (event.target.closest('button')) return
    const row = event.target.closest('.task-item-row')
    if (!row) return
    if (event.type === 'keydown') {
      if (event.key !== 'Enter' || event.repeat || !event.target.matches('[role="gridcell"]')) return
      event.preventDefault()
      const stateButton = event.target.querySelector('[data-task-state]')
      if (stateButton) {
        stateButton.click()
        return
      }
    }
    onOpenItem({ id: Number(row.dataset.id) })
  }

  $effect.pre(() => {
    // The grid may remount a keyboard-focused state button when the saved row moves.
    if (items.length) {
      const button = document.activeElement?.closest('[role="gridcell"]')?.querySelector('[data-task-state]')
      if (button) tick().then(() => {
        if (document.activeElement === document.body) gridFrame?.querySelector(`[data-task-state="${button.dataset.taskState}"]`)?.focus()
      })
    }
  })

  function refreshClock() {
    now = Date.now()
  }

  $effect(() => {
    const next = nextTaskGroupingChange(grouping === 'none' ? [] : items, new Date(now))
    const timer = setTimeout(refreshClock, Math.max(0, next - Date.now()))
    return () => clearTimeout(timer)
  })

  function groupBy(id) {
    if (id !== grouping) changes.flushAll()
    refreshClock()
    grouping = id
    try { localStorage.setItem(preferenceKey, id) } catch {
      // The active grouping still applies for this visit.
    }
  }
</script>

<svelte:window onfocus={refreshClock} />
<svelte:document onvisibilitychange={() => { if (!document.hidden) refreshClock() }} />
<svelte:head><svelte:element this={'style'}>{accentRules}</svelte:element></svelte:head>

<ManagementPanel title={`${headingFormat.format(today)} (${weekLabel(today)})`} onNewTask={() => onOpenItem(makeDraft())}>
  {#snippet controls()}
    <div class="grouping">
      <span id="task-group-label">Group by</span>
      <div class="buttons" role="group" aria-labelledby="task-group-label">
        {#each groupOptions as option (option.id)}
          <button type="button" aria-pressed={grouping === option.id} onclick={() => groupBy(option.id)}>{option.label}</button>
        {/each}
      </div>
    </div>
  {/snippet}
  <div class="task-grid" bind:this={gridFrame} role="presentation" onclick={activateRow} onkeydown={activateRow}>
    <Theme fonts={false}>
      {#key grouping}
        <Grid data={rows} columns={grouping === 'none' ? columns : groupedColumns}
          tree={grouping !== 'none'} select={false} selectedRows={selectedItemId == null ? [] : [selectedItemId]}
          {rowStyle} {cellStyle} hotkeys={{ enter: false }}
          onopenrow={({ id }) => collapsedByGroup[grouping].delete(id)}
          oncloserow={({ id }) => collapsedByGroup[grouping].add(id)}
          overlay={rows.length ? null : 'No tasks'} />
      {/key}
    </Theme>
  </div>
  {#snippet footer()}{items.length} {items.length === 1 ? 'task' : 'tasks'}{/snippet}
</ManagementPanel>

<style>
  .grouping, .buttons { display: inline-flex; align-items: center; }
  .grouping { gap: 8px; color: var(--text-muted); font-size: 12px; }
  .buttons button { border-radius: 0; }
  .buttons button + button { margin-inline-start: -1px; }
  .buttons button:first-child { border-radius: 4px 0 0 4px; }
  .buttons button:last-child { border-radius: 0 4px 4px 0; }
  .buttons button[aria-pressed="true"] { position: relative; border-color: var(--border-active); color: var(--text-action); background: var(--bg-active); font-weight: 650; }
  .buttons button:focus-visible { z-index: 1; }
  .task-grid { flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
  .task-grid :global(.wx-theme) {
    --wx-background: var(--bg-surface);
    --wx-background-hover: var(--bg-hover);
    --wx-table-header-background: var(--bg-canvas);
    --wx-border-color: var(--border-grid);
    --wx-color-font: var(--text-primary);
    --wx-color-font-alt: var(--text-muted);
    --wx-color-primary: var(--ring-selected);
    --wx-table-border: 1px solid var(--border-grid);
  }
  .task-grid :global(.wx-theme .wx-order) { background-color: var(--text-action); color: var(--bg-surface); }
  .task-grid :global(.wx-theme .wx-h-row .wx-cell:has(.wx-sort):hover) { color: var(--text-action); }
  .task-grid :global(.wx-row.task-item-row) {
    cursor: pointer;
    color: var(--text-primary);
    background: color-mix(in srgb, var(--task-accent, #64748b) 6%, var(--bg-card));
  }
  .task-grid :global(.wx-row.task-item-row:hover) {
    background: var(--bg-active);
  }
  .task-grid :global(.task-item-row.wx-selected) { outline: 2px solid var(--ring-selected); outline-offset: -2px; }
  .task-grid :global(.task-item-row)::after {
    content: '';
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    width: 4px;
    background: var(--task-accent, #64748b);
    pointer-events: none;
  }
  .task-grid :global(.wx-cell:not(:last-child)) { border-right: 0; }
  .task-grid :global(.task-badge-cell) { display: flex; align-items: center; padding-block: 0; }
  .task-grid :global(.wx-sort i) { font-style: normal; }
  .task-grid :global(.wxi-arrow-up)::before { content: '↑'; }
  .task-grid :global(.wxi-arrow-down)::before { content: '↓'; }
  @container (max-width: 420px) {
    .grouping { order: 1; flex-basis: 100%; }
  }
</style>
