<script>
  import {
    Calendar,
    DayGrid,
    TimeGrid,
    List,
    ResourceTimeline,
    Interaction,
  } from '@event-calendar/core'
  import { onDestroy, tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import CalendarFilters from './CalendarFilters.svelte'
  import TagBadge from './TagBadge.svelte'
  import { cycleItemState, deleteItem, deleteTag, eventSource, loadItems, loadTags, saveEventPosition, saveItem, saveTag } from './events-api.js'
  import { itemDateWarnings, itemStates, makeDraft, toCalendarEvent } from './item-model.js'
  import { allItems, eventFilterForViews, forgetTagFilter, loadViewFilters, saveViewFilter } from './view-filters.js'
  import { formatWeekTitle, weekLabel } from './week-number.js'
  import { createCalendarSelection } from './calendar-selection.svelte.js'
  import { createCalendarCommands } from './calendar-commands.svelte.js'

  let { section = 'calendar' } = $props()
  const plugins = [DayGrid, TimeGrid, List, ResourceTimeline, Interaction]
  const compact = window.innerWidth < 700
  const viewsBySection = $state({
    calendar: compact ? 'timeGridDay' : 'timeGridWeek',
    timeline: 'resourceTimelineWeek',
  })
  const calendarTabs = compact ? 'timeGridDay,timeGridWeek,listWeek,dayGridMonth' : 'dayGridMonth,timeGridWeek,timeGridDay,listWeek'
  const navigation = compact ? 'title prev,next' : 'prev,next today title'
  let headerToolbar = $derived({
    start: navigation + ' ' + (section === 'timeline' ? 'resourceTimelineWeek,resourceTimelineMonth' : calendarTabs),
    center: '',
    end: 'calendarFilters',
  })
  let calendar
  let calendarSurface
  let loading = $state(false)
  let loadError = $state('')
  let saveError = $state('')
  let toast = $state.raw(null)
  let toastTimeout
  let warnings = $state.raw([])
  let hoveredWeek = $state('')
  let draft = $state.raw(null)
  let items = $state.raw([])
  let tags = $state.raw([])
  let activeView = $derived(viewsBySection[section])
  let selectionEnabled = $derived(supportsSelection(activeView))
  const selection = createCalendarSelection(() => calendarSurface, () => selectionEnabled, () => calendar)
  const commands = createCalendarCommands(selection, clipboardRecord, finishBatch, showToast)
  let filtersByView = $state.raw(loadViewFilters())
  let filterEvents = $derived(eventFilterForViews(filtersByView))
  let tagsLoaded = $state(false)
  let groupResources = $derived(tags.filter(tag => tag.isGroup).map(tag => ({
    id: tag.id, title: tag.name, extendedProps: { tag },
  })))
  let ItemEditor = $state.raw(null)
  let TagEditor = $state.raw(null)
  let tagDialog = $state.raw(null)
  let opening = $state(false)
  let openRequest = 0
  let lastMove = 0
  let movedPointer = false
  const pendingEdits = new Map()
  const cyclingIds = new SvelteSet()
  const maxCardTags = 3
  onDestroy(() => {
    clearTimeout(toastTimeout)
    selection.clear()
    openRequest++
    tagDialog?.resolve(null)
  })

  function showToast(message, kind = 'status') {
    clearTimeout(toastTimeout)
    toast = { message, kind }
    toastTimeout = setTimeout(() => { toast = null }, kind === 'error' ? 6500 : 3500)
  }

  function showHoveredWeek({ clientX, clientY, pointerType }) {
    if (pointerType === 'touch' || calendar?.getOption('view') !== 'dayGridMonth') return
    // Hit-test the date underneath event bars as well as empty day cells.
    const slot = calendar.dateFromPoint(clientX, clientY)
    hoveredWeek = slot ? weekLabel(slot.date) : ''
  }

  const fullDayHours = { slotMinTime: '00:00', slotMaxTime: '24:00' }

  function supportsSelection(view) {
    return view !== 'listWeek'
  }

  function changeFilters(filters) {
    filtersByView = { ...filtersByView, [activeView]: filters }
    saveViewFilter(activeView, filters)
    if (selectionEnabled) tick().then(selection.prune)
  }

  function receiveTags(definitions) {
    // Replacing identical resources remounts the timeline rows and loses keyboard focus.
    if (JSON.stringify(definitions) !== JSON.stringify(tags)) tags = definitions
    tagsLoaded = true
  }

  async function openEditor(initial) {
    const request = ++openRequest
    opening = true
    saveError = ''
    warnings = []
    try {
      const [records, definitions, itemModule, tagModule] = await Promise.all([
        loadItems(), loadTags(), import('./editor/ItemEditor.svelte'), import('./editor/TagEditor.svelte'),
      ])
      if (request !== openRequest) return
      const item = initial.id ? records.find(record => record.id === initial.id) : initial
      if (!item) throw new Error('This item no longer exists.')
      items = records
      receiveTags(definitions)
      ItemEditor = itemModule.default
      TagEditor = tagModule.default
      draft = structuredClone(item)
    } catch (error) {
      if (request === openRequest) saveError = `Could not open the item. ${error.message}`
    } finally {
      if (request === openRequest) opening = false
    }
  }

  function openSlot(slot) {
    if (supportsSelection(slot.view.type)) {
      selection.focusDestination(slot)
      return
    }
    const { date, resource } = slot
    const end = new Date(date.getTime() + 30 * 60_000)
    openEditor(makeDraft(date, end, resource?.id))
  }

  function openSelection({ start, end, resource }) {
    calendar.unselect()
    const state = end.getTime() < Date.now() ? 'done' : 'todo'
    openEditor(makeDraft(start, end, resource?.id, state))
  }

  function openExisting({ event, jsEvent }) {
    // The click generated on release after a drag or resize is part of that gesture.
    if (!movedPointer || jsEvent.type === 'keydown') openEditor({ id: Number(event.id) })
  }

  function selectionKeydown(event) {
    if (event.key === 'Escape' && selection.canUseShortcuts(event)) {
      selection.clear()
      commands.cancelCut()
      event.stopPropagation()
    }
  }

  async function commitItem(edited) {
    const saved = await saveItem(edited)
    warnings = itemDateWarnings(saved, items)
    draft = null
    calendar?.refetchEvents()
    return saved
  }

  async function commitTag(edited) {
    const saved = await saveTag(edited)
    const found = tags.some(tag => tag.id === saved.id)
    tags = found ? tags.map(tag => tag.id === saved.id ? saved : tag) : [...tags, saved]
    calendar?.refetchEvents()
    return saved
  }

  async function removeTag(id) {
    await deleteTag(id)
    tags = tags.filter(tag => tag.id !== id)
    filtersByView = forgetTagFilter(filtersByView, id)
    calendar?.refetchEvents()
  }

  async function removeItem(id) {
    await deleteItem(id)
    draft = null
    warnings = []
    calendar?.removeEventById(id)
    calendar?.refetchEvents()
  }

  function openTagEditor(id) {
    const tag = tags.find(entry => entry.id === id)
    return new Promise(resolve => { tagDialog = { tag, resolve } })
  }

  function closeTagEditor(saved = null) {
    tagDialog?.resolve(saved)
    tagDialog = null
  }

  async function cycleCalendarState(event) {
    if (cyclingIds.has(event.id)) return
    cyclingIds.add(event.id)
    saveError = ''
    try {
      const saved = await cycleItemState(event.id)
      calendar?.updateEvent(toCalendarEvent(saved, tags))
    } catch (error) {
      saveError = `Could not change the state. ${error.message}`
      calendar?.refetchEvents()
    } finally {
      cyclingIds.delete(event.id)
    }
  }

  function clipboardRecord(id) {
    if (pendingEdits.has(String(id))) throw new Error('Wait for the selected items to finish saving.')
    return calendar?.getEventById(id)?.extendedProps.item
  }

  function finishBatch(savedItems, deletedIds) {
    for (const id of deletedIds) calendar?.removeEventById(id)
    if (deletedIds.length) tick().then(selection.prune)
    calendar?.refetchEvents()
    const move = ++lastMove
    warnings = []
    if (savedItems.length) checkMovedDates(savedItems, move)
  }

  async function checkMovedDates(savedItems, move) {
    try {
      const records = await loadItems()
      if (move === lastMove) warnings = [...new Set(savedItems.flatMap(item => itemDateWarnings(item, records)))]
    } catch (error) {
      if (move === lastMove) warnings = [`Saved the dates, but could not check the parent range. ${error.message}`]
    }
  }

  async function persistEdit({ event, oldEvent, oldResource, newResource }) {
    movedPointer = true
    const move = ++lastMove
    warnings = []
    // A second drag may finish before the first save. Restore the last confirmed
    // position only if the newest edit fails.
    const edit = pendingEdits.get(event.id) ?? { confirmed: oldEvent, count: 0 }
    pendingEdits.set(event.id, edit)
    edit.count++
    saveError = ''
    try {
      const saved = await saveEventPosition(event, oldResource, newResource)
      edit.confirmed = toCalendarEvent(saved, tags)
      if (move === lastMove) checkMovedDates([saved], move)
    } catch (error) {
      if (edit.count === 1) calendar?.updateEvent(edit.confirmed)
      saveError = `Could not save the event. ${error.message}`
    } finally {
      if (--edit.count === 0) {
        pendingEdits.delete(event.id)
        calendar?.refetchEvents()
      }
    }
  }

  const options = {
    get view() { return activeView },
    get headerToolbar() { return headerToolbar },
    buttonText: (text) => ({
      ...text,
      today: 'Today',
      dayGridMonth: 'Month',
      timeGridWeek: 'Week',
      timeGridDay: 'Day',
      listWeek: 'List',
      resourceTimelineWeek: 'By time',
      resourceTimelineMonth: 'By day',
    }),
    views: {
      dayGridMonth: { weekNumbers: true },
      timeGridWeek: { pointer: true, ...fullDayHours, titleFormat: formatWeekTitle },
      timeGridDay: { pointer: true, ...fullDayHours },
      resourceTimelineWeek: { pointer: true, filterResourcesWithEvents: true },
      resourceTimelineMonth: { filterResourcesWithEvents: true },
    },
    datesSet() {
      hoveredWeek = ''
      selection.clear()
    },
    viewDidMount({ view }) {
      selection.clear()
      viewsBySection[view.type.startsWith('resourceTimeline') ? 'timeline' : 'calendar'] = view.type
    },
    get resources() { return groupResources },
    nowIndicator: true,
    allDaySlot: false,
    editable: true,
    eventResizableFromStart: true,
    selectable: true,
    dateClick: openSlot,
    select: openSelection,
    eventClick: openExisting,
    get eventFilter() { return filterEvents },
    eventDrop: persistEdit,
    eventResize: persistEdit,
    loading: (active) => { loading = active },
    eventSources: [eventSource(message => { loadError = message }, receiveTags)],
    dayMaxEvents: true,
    slotMinTime: '06:00',
    slotMaxTime: '22:00',
    scrollTime: '08:00',
  }
</script>

<svelte:document oncopy={commands.copyOrCut} oncut={commands.copyOrCut} onpaste={commands.paste} />
<svelte:window onblur={commands.forgetClipboard} />

<div class="hero-calendar calendar-panel" role="presentation" bind:this={calendarSurface}
  tabindex="-1"
  onpointerdowncapture={e => { movedPointer = false; commands.resetPasteKey(); selection.pointerDown(e) }}
  onpointermovecapture={selection.pointerMove} onpointerupcapture={selection.pointerUp}
  onpointercancelcapture={selection.pointerCancel} onlostpointercapture={selection.pointerCancel}
  onclickcapture={selection.click} onkeydowncapture={selectionKeydown}
  onkeydown={commands.keydown} onkeyup={commands.keyup}
  onpointermove={showHoveredWeek} onpointerleave={() => { hoveredWeek = '' }}>
  <Calendar bind:this={calendar} {plugins} {options}>
    {#snippet customButtonCalendarFilters()}
      {#key activeView}
        <CalendarFilters {tags} filters={filtersByView[activeView] ?? allItems} onChange={changeFilters} />
      {/key}
    {/snippet}
    {#snippet resourceLabelContent({ resource })}
      {#if resource.extendedProps.tag}
        <span class="timeline-group" data-group-id={resource.id} title={resource.title}>
          <TagBadge tag={resource.extendedProps.tag} compact />
        </span>
      {:else}
        {resource.title}
      {/if}
    {/snippet}
    {#snippet eventContent({ event, timeText, view })}
      {#if event.extendedProps.state}
        {@const { state, stateDescription, stateName, accent, tags } = event.extendedProps}
        {@const titleAndState = event.title + ' · ' + stateDescription}
        {@const selectableId = supportsSelection(view.type) && !['preview', 'ghost', 'pointer'].includes(event.display)
          ? Number(event.id) : undefined}
        {@const selected = selection.ids.includes(selectableId)}
        {@const cut = commands.cutIds.includes(selectableId)}
        {#if view.type === 'dayGridMonth' || view.type.startsWith('resourceTimeline')}
          <h4 class="ec-event-title" title={titleAndState} aria-label={titleAndState}
            data-selection-id={selectableId} class:item-selected={selected} class:item-cut={cut}>
            <span aria-hidden="true">{itemStates[state].icon} </span>{event.title}
          </h4>
        {:else}
          {@const sideState = view.type === 'timeGridDay' || view.type === 'listWeek'}
          {@const label = [titleAndState, ...tags.map(tag => tag.name)].join(' · ')}
          <div class="item-card" class:side-state={sideState}
            data-selection-id={selectableId} class:item-selected={selected} class:item-cut={cut}
            style:--card-accent={accent} title={label}>
            <div class="item-content">
              <div class="item-summary">
                <h4 class="ec-event-title" aria-label={sideState ? event.title : titleAndState}>
                  {#if !sideState}<span aria-hidden="true">{itemStates[state].icon} </span>{/if}{event.title}
                </h4>
                {#if timeText}<span class="ec-event-time">{timeText}</span>{/if}
              </div>
              {#if tags.length}
                <div class="item-tags" role="group" aria-label={'Tags: ' + tags.map(tag => tag.name).join(', ')}>
                  {#each tags.slice(0, maxCardTags) as tag (tag.id)}
                    <TagBadge {tag} compact />
                  {/each}
                  {#if tags.length > maxCardTags}<span class="tag-count">+{tags.length - maxCardTags}</span>{/if}
                  {#if tags.length > 1}<span class="tag-count narrow-count">+{tags.length - 1}</span>{/if}
                </div>
              {/if}
            </div>
            {#if sideState}
              <button type="button" class="state-action" title={'Cycle state · ' + stateDescription}
                aria-label={'Cycle state for ' + event.title + ' · ' + stateDescription}
                disabled={cyclingIds.has(event.id) || event.display === 'preview' || event.display === 'ghost'}
                onpointerdown={e => e.stopPropagation()} onkeydown={e => e.stopPropagation()}
                onclick={e => { e.stopPropagation(); cycleCalendarState(event) }}>
                <span aria-hidden="true">{itemStates[state].icon}</span>
                <span class="state-name">{stateName || itemStates[state].label}</span>
              </button>
            {/if}
          </div>
        {/if}
      {:else if event.display !== 'background'}
        <!-- Preserve the calendar's time indicator while pointing or selecting empty slots. -->
        <span class="ec-event-time">{timeText}</span>
        {#if event.title}<h4 class="ec-event-title">{event.title}</h4>{/if}
      {/if}
    {/snippet}
    {#snippet weekNumberContent({ date })}
      {@const label = weekLabel(date)}
      {#if label === hoveredWeek}<span class="week-number">{label}</span>{/if}
    {/snippet}
  </Calendar>
  {#if selection.box}
    {@const box = selection.box}
    <div class="selection-box" aria-hidden="true"
      style:left={box.left + 'px'} style:top={box.top + 'px'}
      style:width={box.right - box.left + 'px'} style:height={box.bottom - box.top + 'px'}></div>
  {/if}
  {#if tagsLoaded && section === 'timeline' && !groupResources.length}
    <p role="status">Enable “Is group” in the tag editor to show a group on the timeline.</p>
  {/if}
  {#if loading}<p role="status">Loading events…</p>{/if}
  {#if opening}<p role="status">Opening item…</p>{/if}
  {#if loadError}
    <p role="alert">{loadError} <button type="button" onclick={() => calendar.refetchEvents()}>Retry</button></p>
  {/if}
  {#if saveError}<p role="alert">{saveError}</p>{/if}
  {#each warnings as warning}<p class="date-warning" role="status">{warning}</p>{/each}
</div>

<div class="toast-region">
  <div role="status" aria-atomic="true">
    {#if toast?.kind === 'status'}<p class="toast">{toast.message}</p>{/if}
  </div>
  <div role="alert" aria-atomic="true">
    {#if toast?.kind === 'error'}<p class="toast toast-error">{toast.message}</p>{/if}
  </div>
</div>

{#if draft && ItemEditor}
  <ItemEditor item={draft} {items} {tags} onSave={commitItem} onDelete={removeItem} onClose={() => { draft = null }}
    onManageTags={openTagEditor} />
{/if}
{#if tagDialog && TagEditor}
  <TagEditor tag={tagDialog.tag} onSave={commitTag} onDelete={removeTag} onClose={closeTagEditor} />
{/if}

<style>
  .hero-calendar { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .hero-calendar > :global(.ec) { flex: 1; min-height: 0; }
  .hero-calendar :global(.ec-main) { flex-grow: 1; }
  .hero-calendar :global(.ec-list .ec-main) { align-content: start; }

  .hero-calendar:focus { outline: none; }
  .hero-calendar :global(.ec-event:focus-visible) { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .hero-calendar :global(.ec-event:has(.item-cut)) { opacity: .65; }
  .toast-region {
    position: fixed;
    z-index: 5;
    inset-inline-end: max(16px, env(safe-area-inset-right));
    inset-block-end: max(16px, env(safe-area-inset-bottom));
    max-inline-size: calc(100vw - 32px);
    pointer-events: none;
  }
  .toast {
    margin: 0;
    padding: 9px 14px;
    border-radius: 6px;
    background: var(--toast-bg);
    color: var(--toast-text);
    box-shadow: var(--popup-shadow);
    font-size: 13px;
    line-height: 1.4;
  }
  .toast-error { background: var(--toast-error-bg); }
  .hero-calendar :global(.ec-day-grid .month-focused-date) {
    outline: 2px solid var(--selection);
    outline-offset: -2px;
    background-color: color-mix(in srgb, var(--selection) 12%, var(--surface));
  }
  .hero-calendar :global(.focused-slot) { outline: none; }
  .hero-calendar :global(.focused-slot)::after {
    content: '';
    box-sizing: border-box;
    border: 2px solid var(--selection);
    background: var(--selection-fill);
    pointer-events: none;
  }
  .hero-calendar :global(.ec-time-grid .focused-slot)::after {
    /* A positioned day column would cover the calendar's separate gridline layer. */
    display: block;
    margin-block-start: calc(var(--selection-slot) * var(--ec-slot-height));
    block-size: var(--ec-slot-height);
  }
  .hero-calendar :global(.ec-timeline .focused-slot) {
    display: grid;
    grid-template-columns: subgrid;
  }
  .hero-calendar :global(.ec-timeline .focused-slot)::after { grid-column: var(--selection-column); }
  .hero-calendar :global(.ec-timeline.ec-week-view .focused-slot)::after {
    position: relative;
    inset-inline-start: calc(var(--selection-slot) * var(--ec-slot-width));
    inline-size: var(--ec-slot-width);
  }
  .hero-calendar :global(.ec-event:has(.item-selected)) {
    border: 2px solid var(--selection);
    padding: 0;
  }
  .hero-calendar :global(:is(.ec-month-view, .ec-timeline) .ec-event:has(.item-selected)) {
    box-shadow: inset 0 0 0 1px var(--surface), var(--card-shadow);
  }
  .selection-box {
    position: fixed;
    z-index: 3;
    box-sizing: border-box;
    pointer-events: none;
    border: 1px solid var(--selection);
    background: var(--selection-fill);
  }

  .date-warning { color: var(--warning-text); font-size: 0.9rem; }

  .hero-calendar :global(.ec-toolbar > .ec-start) { flex: 1 1 auto; min-width: 0; align-items: center; }
  .hero-calendar :global(.ec-toolbar .ec-title) { margin-inline: auto; }
  .hero-calendar :global(.ec-toolbar .ec-title:first-child) { margin-inline-start: 0; }
  .hero-calendar :global(.ec-toolbar > .ec-end) { flex: 0 0 auto; margin-inline-start: auto; }

  .hero-calendar :global(.ec-timeline .ec-sidebar) { min-inline-size: 6rem; }
  .timeline-group {
    display: inline-flex;
    max-inline-size: min(12rem, 22vw);
    vertical-align: middle;
    text-align: center;
    --compact-tag-min-width: 2.5rem;
  }

  .hero-calendar :global(.ec-event.item-card-event) {
    box-shadow: var(--card-shadow);
  }
  .hero-calendar :global(:is(.ec-time-grid, .ec-list) .ec-event.item-card-event) {
    padding: 0;
    border-radius: 0;
    /* The inline event color supplies the solid Month and Timeline bars. */
    background-color: transparent !important;
  }
  .hero-calendar :global(:is(.ec-time-grid, .ec-list) .item-card-event .ec-event-body) {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .hero-calendar :global(.ec-list .item-card-event) { margin-block: 2px; }
  .hero-calendar :global(.item-card-event > .ec-event-tag) { display: none; }
  .hero-calendar :global(.item-card-event > .ec-resizer) { z-index: 1; }
  .hero-calendar :global(.ec-time-grid .item-card-event) {
    container: time-slot / size;
    padding-bottom: 1px;
  }
  .item-card {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    padding: 3px 6px;
    overflow: clip;
    border-inline-start: 4px solid var(--card-accent);
    background: color-mix(in srgb, var(--card-accent) 10%, var(--surface));
    color: var(--text);
  }
  .item-card.side-state { gap: 5px; }
  .item-content { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; min-height: 0; }
  .item-summary { display: flex; flex-direction: column; min-width: 0; }
  .item-card .ec-event-title, .item-card .ec-event-time {
    position: static;
    min-block-size: 0;
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .item-card .ec-event-title { font-size: 13px; font-weight: 600; line-height: 1.3; }
  .item-card .ec-event-time { color: var(--text-muted); font-size: 11px; line-height: 1.3; }
  :global(.ec-time-grid) .item-summary {
    position: sticky;
    inset-block-start: var(--ec-header-height);
  }
  .state-action {
    position: relative;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    align-self: center;
    gap: 4px;
    max-inline-size: 48%;
    max-block-size: 100%;
    min-width: 0;
    padding: 2px 5px;
    border: 0;
    border-radius: 3px;
    color: var(--text);
    background: transparent;
    font: inherit;
    font-size: 12px;
    line-height: 1.3;
    cursor: pointer;
  }
  .state-action:enabled:hover, .state-action:focus-visible { background: var(--surface-hover); }
  .state-action:disabled { cursor: wait; }
  .state-action:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .state-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item-tags {
    display: flex;
    align-items: center;
    gap: 3px;
    margin-top: auto;
    overflow: hidden;
    container: tag-row / inline-size;
  }
  .tag-count { flex: none; color: var(--text-muted); font-size: 10px; line-height: 1; }
  .narrow-count { display: none; }
  @container tag-row (max-width: 85px) {
    .item-tags > :global(.badge:not(:first-child)), .tag-count { display: none; }
    .narrow-count { display: inline; }
  }

  /* Timed events have a fixed duration on screen; preserve the title as space runs out. */
  @container time-slot (max-height: 60px) {
    .item-card { padding-block: 1px; }
    .item-content { gap: 1px; }
    .item-card .ec-event-time { font-size: 10px; line-height: 1.1; }
  }
  @container time-slot (max-height: 43px) {
    .item-tags { display: none; }
  }
  @container time-slot (max-height: 29px) {
    .item-card .ec-event-time { display: none; }
    .state-action { padding-block: 0; }
  }
  @container time-slot (max-height: 17px) {
    .item-card { padding-block: 0; }
    .item-summary { position: static; justify-content: center; height: 100%; }
    .item-card .ec-event-title, .item-card .ec-event-time, .state-action { font-size: 10px; line-height: 1; }
  }

  .hero-calendar :global(:is(.ec-month-view, .ec-timeline) .ec-event:not(.ec-pointer) .ec-event-time) {
    display: none;
  }

  .hero-calendar :global(.item-state-dead .ec-event-title) {
    text-decoration: line-through;
  }

  .week-number {
    color: var(--accent-text);
    font-size: 0.85em;
    font-weight: 600;
  }
</style>
