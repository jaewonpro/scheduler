<script>
  import {
    Calendar,
    DayGrid,
    TimeGrid,
    List,
    ResourceTimeline,
    Interaction,
  } from '@event-calendar/core'
  import { onDestroy, tick, untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { groupTags } from '../../shared/group-tags.mjs'
  import CalendarFilters from './CalendarFilters.svelte'
  import SpannerPopover from './SpannerPopover.svelte'
  import { groupSpanners, spannerPeriod } from './spanners.js'
  import { trackCurrentHour } from './current-hour.js'
  import { monthSpanDropEvent, monthSpanProjection } from './month-span.js'
  import { eventTimeLabel } from './event-time.js'
  import TagBadge from '../ui/TagBadge.svelte'
  import ItemName from '../ui/ItemName.svelte'
  import { connection } from '../items/connection.js'
  import { cycleItemState, eventSource, loadItems, saveEventPosition, saveEventResize } from '../items/events-api.js'
  import { itemAccent, itemDateWarnings, itemStates, makeDraft, toCalendarEvent } from '../items/item-model.js'
  import { contrastingTextColor } from '../items/tag-colors.js'
  import { allItems, eventFilterForViews, forgetTagFilter, loadViewFilters, saveViewFilter } from './view-filters.js'
  import { formatWeekTitle, weekHasEvents, weekLabel } from './week-number.js'
  import { createCalendarSelection } from './selection.svelte.js'
  import { createCalendarCommands } from './commands.svelte.js'
  import { dismissToast, showToast } from '../ui/toasts.js'
  import { lastView, rememberView } from '../ui/view-preferences.js'

  let { section = 'calendar', visible = true, onOpenItem, onItemsChanged, beforeStateChange } = $props()
  const plugins = [DayGrid, TimeGrid, List, ResourceTimeline, Interaction]
  const compact = window.innerWidth < 700
  const tabs = {
    calendar: ['dayGridMonth', 'timeGridWeek', 'timeGridDay', 'listWeek'],
    timeline: ['resourceTimelineWeek', 'resourceTimelineMonth'],
  }
  const viewsBySection = $state({
    calendar: lastView('calendar', tabs.calendar) ?? (compact ? 'timeGridDay' : 'timeGridWeek'),
    timeline: lastView('timeline', tabs.timeline) ?? 'resourceTimelineWeek',
  })
  const navigation = compact ? 'title prev,next' : 'prev,next today title'
  let headerToolbar = $derived({
    start: navigation + ' ' + tabs[section].join(','),
    center: '',
    end: 'calendarFilters',
  })
  let calendar = $state.raw()
  let retainRange = $state(true)
  let resumeDate
  let calendarSurface
  let loading = $state(false)
  let loadErrorToastId
  let destroyed = false
  let hoveredWeek = $state('')
  let tags = $state.raw([])
  let activeView = $derived(viewsBySection[section])
  let selectionEnabled = $derived(supportsSelection(activeView))
  const selection = createCalendarSelection(() => calendarSurface, () => selectionEnabled, () => calendar, () => fullPeriodIds)
  // Parse the focused YYYY-MM-DD at local midnight so Sunday stays in its row.
  let focusedWeek = $derived(activeView === 'dayGridMonth' && typeof selection.target === 'string'
    ? weekLabel(new Date(selection.target + 'T00:00:00')) : '')
  // Index once per event update, even while a drag changes the selection.
  let loadedEvents = $derived(calendar?.getEvents() ?? [])
  let eventsById = $derived(new Map(loadedEvents.map(event => [Number(event.id), event])))
  let selectedEvents = $derived(selection.ids.map(id => eventsById.get(id)).filter(Boolean))
  const commands = createCalendarCommands(selection, clipboardRecords, finishBatch, showToast, confirmDeletion, () => !$connection.offline)
  let deleteDialog
  let deletePrompt = $state.raw(null)
  let filtersByView = $state.raw(loadViewFilters())
  let filterEvents = $derived(eventFilterForViews(filtersByView))
  let range = $derived(calendar?.getView())
  let period = $derived(spannerPeriod(range?.type))
  let spanners = $derived(groupSpanners(loadedEvents, range, event => filterEvents({ event, view: range })))
  let fullPeriodIds = $derived(new Set(spanners.allPeriod.map(({ event }) => Number(event.id))))
  let partialIds = $derived(new Set(spanners.thisPeriod.map(({ event }) => Number(event.id))))
  // EventCalendar caches its filter result. Give it a new predicate when the
  // displayed period changes, even when it can reuse the same fetched events.
  let gridFilter = $derived.by(() => {
    const visibleInView = filterEvents
    const hiddenIds = fullPeriodIds
    return info => !hiddenIds.has(Number(info.event.id)) && visibleInView(info)
  })
  const rangeSource = eventSource(reportLoadError, receiveTags, () =>
    excludedTagsFor(calendar?.getOption('view') ?? activeView))
  let groupResources = $derived(groupTags(tags).map(tag => ({
    id: tag.id, title: tag.name, extendedProps: { tag },
  })))
  let lastMove = 0
  let movedPointer = false
  const pendingEdits = new Map()
  // Project before Month lays out its rows so its overflow counts agree with the bars.
  // A drag keeps its optimistic dates until its save finishes.
  $effect(() => {
    const view = range
    const events = loadedEvents
    if (!view) return
    untrack(() => {
      for (const event of events) {
        if (pendingEdits.has(event.id)) continue
        const updated = monthSpanProjection(event, view)
        if (updated) calendar.updateEvent(updated)
      }
    })
  })
  const cyclingIds = new SvelteSet()
  const maxCardTags = 3
  onDestroy(() => {
    destroyed = true
    rangeSource.cancel()
    answerDeletion(false)
    ++lastMove
    if (loadErrorToastId != null) dismissToast(loadErrorToastId)
    selection.clear()
  })

  function discardHiddenRange() {
    if (visible || !calendar) return
    resumeDate = calendar.getOption('date')
    rangeSource.cancel()
    selection.clear()
    tags = []
    loading = false
    retainRange = false
  }

  $effect(() => {
    if (visible) {
      retainRange = true
      return
    }
    // Keep the last loaded range available until the server is reachable again.
    if ($connection.offline) return
    const timer = setTimeout(discardHiddenRange, 5 * 60_000)
    return () => clearTimeout(timer)
  })

  function refreshRange() {
    if ($connection.offline) return
    if (visible) calendar?.refetchEvents()
    else discardHiddenRange()
  }

  function confirmDeletion(prompt) {
    if ($connection.offline || destroyed || !visible || !calendarSurface?.contains(document.activeElement)) return false
    return new Promise(resolve => { deletePrompt = { ...prompt, resolve } })
  }

  $effect(() => {
    if (!deletePrompt) return
    if ($connection.offline || selection.ids !== deletePrompt.ids || !visible) answerDeletion(false)
    else deleteDialog.showModal()
  })

  function answerDeletion(confirmed) {
    if (!deletePrompt) return
    deleteDialog?.close()
    deletePrompt.resolve(confirmed)
    deletePrompt = null
  }

  function reportLoadError(message) {
    if (destroyed) return
    if (loadErrorToastId != null) dismissToast(loadErrorToastId)
    loadErrorToastId = message && !$connection.offline ? showToast(message, 'error', {
      label: 'Retry', run: refreshRange,
    }) : null
  }

  function showHoveredWeek({ clientX, clientY, pointerType }) {
    if (pointerType === 'touch' || calendar?.getOption('view') !== 'dayGridMonth') return
    // Hit-test the date underneath event bars as well as empty day cells.
    const slot = calendar.dateFromPoint(clientX, clientY)
    hoveredWeek = slot ? weekLabel(slot.date) : ''
  }

  const fullDayHours = { slotMinTime: '00:00', slotMaxTime: '24:00' }

  function revealToday() {
    const grid = calendarSurface?.querySelector('.ec-time-grid.ec-week-view .ec-main')
    const today = grid?.querySelector('.ec-col-head.ec-today')
    if (!today || grid.scrollWidth <= grid.clientWidth) return

    // Center a hidden day in the space beside the sticky time labels.
    const left = grid.querySelector('.ec-header .ec-sidebar').getBoundingClientRect().right
    const right = grid.getBoundingClientRect().left + grid.clientLeft + grid.clientWidth
    const day = today.getBoundingClientRect()
    if (day.left < left || day.right > right) {
      grid.scrollLeft += (day.left + day.right - left - right) / 2
    }
  }

  function supportsSelection(view) {
    return view !== 'listWeek'
  }

  function excludedTagsFor(view) {
    return filtersByView[view]?.excludedTagIds ?? allItems.excludedTagIds
  }

  function ensureTagCoverage(view) {
    if (visible && !$connection.offline && rangeSource.needsTagRefetch(excludedTagsFor(view))) {
      rangeSource.cancel()
      calendar?.refetchEvents()
    }
  }

  function changeFilters(filters) {
    filtersByView = { ...filtersByView, [activeView]: filters }
    saveViewFilter(activeView, filters)
    ensureTagCoverage(activeView)
    tick().then(selection.prune)
  }

  function receiveTags(definitions) {
    // Replacing identical resources remounts the timeline rows and loses keyboard focus.
    if (JSON.stringify(definitions) !== JSON.stringify(tags)) tags = definitions
  }

  function openSlot(slot) {
    if (supportsSelection(slot.view.type)) {
      selection.focusDestination(slot)
      return
    }
    if ($connection.offline) return
    const { date, resource } = slot
    const end = new Date(date.getTime() + 30 * 60_000)
    onOpenItem(makeDraft(date, end, resource?.id), selection.clear)
  }

  function openSelection({ start, end, resource }) {
    calendar.unselect()
    if ($connection.offline) return
    const state = end.getTime() < Date.now() ? 'done' : 'todo'
    onOpenItem(makeDraft(start, end, resource?.id, state), selection.clear)
  }

  function openExisting({ event, jsEvent }) {
    // The click generated on release after a drag or resize is part of that gesture.
    if (movedPointer && jsEvent.type !== 'keydown') return
    openCalendarItem(Number(event.id))
  }

  function openCalendarItem(id) {
    if ($connection.offline) return selection.selectItem(id)
    onOpenItem({ id }, () => selection.selectItem(id))
  }

  function selectionKeydown(event) {
    if (event.key === 'Escape' && selection.canUseShortcuts(event)) {
      selection.clear()
      commands.cancelCut()
      event.stopPropagation()
    }
  }

  export function refresh({ deletedId, deletedTagId, recoveredId } = {}) {
    ++lastMove
    if (deletedId != null) {
      calendar?.removeEventById(deletedId)
      tick().then(selection.prune)
    }
    if (deletedTagId != null) {
      tags = tags.filter(tag => tag.id !== deletedTagId)
      filtersByView = forgetTagFilter(filtersByView, deletedTagId)
    }
    if (recoveredId != null && visible) selection.selectItem(recoveredId)
    refreshRange()
  }

  async function cycleCalendarState(event) {
    if ($connection.offline || cyclingIds.has(event.id)) return
    cyclingIds.add(event.id)
    try {
      const observed = event.extendedProps.item.modifiedAt
      const prior = await beforeStateChange?.(Number(event.id))
      if ($connection.offline) return
      const previousModifiedAt = prior?.saved && prior.previousModifiedAt === observed ? prior.saved.modifiedAt : observed
      const saved = await cycleItemState(event.id, previousModifiedAt)
      const updated = toCalendarEvent(saved, tags)
      if (updated) calendar?.updateEvent(updated)
      else calendar?.removeEventById(event.id)
      onItemsChanged?.({ updatedState: saved, previousModifiedAt })
    } catch (error) {
      showToast(`Could not change the state. ${error.message}`, 'error')
      refreshRange()
    } finally {
      cyclingIds.delete(event.id)
    }
  }

  function clipboardRecords(ids) {
    if (ids.some(id => pendingEdits.has(String(id)))) throw new Error('Wait for the selected items to finish saving.')
    if (ids.length === 1) return [calendar?.getEventById(ids[0])?.extendedProps.item]
    return ids.map(id => eventsById.get(id)?.extendedProps.item)
  }

  function finishBatch(savedItems, deletedIds) {
    for (const id of deletedIds) calendar?.removeEventById(id)
    if (deletedIds.length) tick().then(selection.prune)
    refreshRange()
    const move = ++lastMove
    if (savedItems.length) checkMovedDates(savedItems, move)
    onItemsChanged?.({ deletedIds })
  }

  async function checkMovedDates(savedItems, move) {
    try {
      const records = await loadItems()
      if (move !== lastMove) return
      const warnings = [...new Set(savedItems.flatMap(item => itemDateWarnings(item, records)))]
      if (warnings.length) showToast(warnings.join(' '), 'warning')
    } catch (error) {
      if (move === lastMove) showToast(`Saved the dates, but could not check the parent range. ${error.message}`, 'warning')
    }
  }

  async function persistEdit(info) {
    const { event, oldEvent, oldResource, newResource } = info
    movedPointer = true
    // A drag may have started before the connection was lost.
    if ($connection.offline) return info.revert()
    const move = ++lastMove
    // Several drags on one item can finish before their writes settle.
    const edit = pendingEdits.get(event.id) ?? { confirmed: oldEvent, count: 0 }
    pendingEdits.set(event.id, edit)
    edit.count++
    try {
      // Chain only our own successful receipts. An external change between drags still conflicts.
      const save = previous => 'startDelta' in info
        ? saveEventResize(info, previous)
        : saveEventPosition(monthSpanDropEvent(info, previous), oldResource, newResource, previous?.modifiedAt)
      edit.request = edit.request ? edit.request.then(save) : save()
      const saved = await edit.request
      edit.confirmed = toCalendarEvent(saved, tags)
      if (move === lastMove) checkMovedDates([saved], move)
      onItemsChanged?.()
    } catch (error) {
      if (edit.error !== error) showToast(`Could not save the event. ${error.message}`, 'error')
      edit.error = error
    } finally {
      if (--edit.count === 0) {
        // EventCalendar moves the bar optimistically but leaves its clipboard item unchanged.
        if (edit.confirmed) calendar?.updateEvent(edit.confirmed)
        else calendar?.removeEventById(event.id)
        pendingEdits.delete(event.id)
        refreshRange()
      }
    }
  }

  const options = {
    get date() { return resumeDate },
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
      timeGridWeek: { pointer: true, ...fullDayHours, titleFormat: formatWeekTitle, columnWidth: 'minmax(100px, 1fr)' },
      timeGridDay: { pointer: true, ...fullDayHours },
      resourceTimelineWeek: { pointer: true, filterResourcesWithEvents: true, titleFormat: formatWeekTitle },
      resourceTimelineMonth: { filterResourcesWithEvents: true },
    },
    datesSet({ view }) {
      hoveredWeek = ''
      answerDeletion(false)
      selection.clear()
      if (view.type === 'timeGridWeek') tick().then(revealToday)
    },
    viewDidMount({ view }) {
      selection.clear()
      const group = tabs.timeline.includes(view.type) ? 'timeline' : 'calendar'
      viewsBySection[group] = view.type
      rememberView(group, view.type)
      // List and Week can share a range, so switching between them skips datesSet.
      if (view.type === 'timeGridWeek') revealToday()
      ensureTagCoverage(view.type)
    },
    get resources() { return groupResources },
    nowIndicator: true,
    allDaySlot: false,
    // The interaction plugin's specific flags take precedence over editable.
    get editable() { return !$connection.offline },
    get eventStartEditable() { return !$connection.offline },
    get eventDurationEditable() { return !$connection.offline },
    eventResizableFromStart: true,
    get selectable() { return !$connection.offline },
    dateClick: openSlot,
    select: openSelection,
    eventClick: openExisting,
    get eventFilter() { return gridFilter },
    get noEventsContent() { return fullPeriodIds.size ? 'All items span this week.' : 'No events' },
    eventDrop: persistEdit,
    eventResize: persistEdit,
    loading(active) {
      loading = active
      // A saved visibility change can remove a selected item from this view.
      if (!active) tick().then(selection.prune)
    },
    eventSources: [rangeSource],
    dayMaxEvents: true,
    slotMinTime: '06:00',
    slotMaxTime: '22:00',
    scrollTime: '08:00',
  }
</script>

<svelte:document oncopy={commands.copyOrCut} oncut={commands.copyOrCut} onpaste={commands.paste} />
<svelte:window onblur={commands.forgetClipboard} onhashchange={() => answerDeletion(false)} />

<div class="hero-calendar calendar-panel" role="presentation" aria-busy={loading} bind:this={calendarSurface}
  {@attach visible && activeView === 'timeGridDay' ? trackCurrentHour : undefined}
  tabindex="-1"
  onpointerdowncapture={e => { movedPointer = false; commands.resetPasteKey(); selection.pointerDown(e) }}
  onpointermovecapture={selection.pointerMove} onpointerupcapture={selection.pointerUp}
  onpointercancelcapture={selection.pointerCancel} onlostpointercapture={selection.pointerCancel}
  onclickcapture={selection.click} onkeydowncapture={selectionKeydown}
  onkeydown={commands.keydown} onkeyup={commands.keyup}
  onpointermove={showHoveredWeek} onpointerleave={() => { hoveredWeek = '' }}>
  {#if retainRange}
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
        {@const { state, stateDescription, stateName, tags } = event.extendedProps}
        {@const accent = itemAccent(tags, excludedTagsFor(view.type))}
        {@const itemId = event.extendedProps.item.id}
        {@const titleWithId = `${event.title} (#${itemId})`}
        {@const titleAndState = titleWithId + ' · ' + stateDescription}
        {@const selectableId = !['preview', 'ghost', 'pointer'].includes(event.display)
          ? Number(event.id) : undefined}
        {@const selected = selection.ids.includes(selectableId)}
        {@const cut = supportsSelection(view.type) && commands.cutIds.includes(selectableId)}
        {#if view.type === 'dayGridMonth' || view.type.startsWith('resourceTimeline')}
          <div class="compact-event" class:spans-boundary={partialIds.has(itemId)}
            class:continues-before={event.extendedProps.monthClip === 'start'}
            class:continues-after={event.extendedProps.monthClip === 'end'}
            style:background-color={accent} style:color={contrastingTextColor(accent)}
            style:--item-id-color={contrastingTextColor(accent, true)}
            data-selection-id={selectableId} class:item-selected={selected} class:item-cut={cut}>
            <h4 class="ec-event-title item-heading" title={titleAndState} aria-label={titleAndState}>
              <ItemName name={event.title} id={itemId} icon={itemStates[state].icon} />
            </h4>
          </div>
        {:else}
          {@const sideState = view.type === 'timeGridDay' || view.type === 'listWeek'}
          {@const label = [titleAndState, ...tags.map(tag => tag.name)].join(' · ')}
          {@const displayTime = eventTimeLabel(event, view.type, timeText)}
          <div class="item-card" class:side-state={sideState} class:spans-boundary={partialIds.has(itemId)}
            data-selection-id={selectableId} class:item-selected={selected} class:item-cut={cut}
            style:--card-accent={accent} title={label}>
            <div class="item-content">
              <div class="item-summary">
                <h4 class="ec-event-title item-heading" aria-label={sideState ? titleWithId : titleAndState}>
                  <ItemName name={event.title} id={itemId} icon={sideState ? null : itemStates[state].icon} />
                </h4>
                {#if displayTime}<span class="ec-event-time">{displayTime}</span>{/if}
                {#if event.extendedProps.item.descriptionPreview}
                  <p class="item-preview">{event.extendedProps.item.descriptionPreview}</p>
                {/if}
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
              <button type="button" class="state-action" title={stateDescription}
                aria-label={'Cycle state for ' + titleAndState}
                disabled={$connection.offline || cyclingIds.has(event.id) || event.display === 'preview' || event.display === 'ghost'}
                aria-busy={cyclingIds.has(event.id)}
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
      {#if label === hoveredWeek || label === focusedWeek || weekHasEvents(date, selectedEvents)}
        <span class="week-number">{label}</span>
      {/if}
    {/snippet}
  </Calendar>
  {#if visible && period && (spanners.thisPeriod.length || spanners.allPeriod.length)}
    {#key range.type + range.currentStart.getTime()}
      <SpannerPopover {period} groups={spanners} excludedTagIds={excludedTagsFor(activeView)}
        selectedIds={selection.ids} onPick={openCalendarItem} />
    {/key}
  {/if}
  {/if}
  {#if selection.box}
    {@const box = selection.box}
    <div class="selection-box" aria-hidden="true"
      style:left={box.left + 'px'} style:top={box.top + 'px'}
      style:width={box.right - box.left + 'px'} style:height={box.bottom - box.top + 'px'}></div>
  {/if}
</div>

<dialog class="delete-prompt" bind:this={deleteDialog} aria-labelledby="calendar-delete-title"
  aria-describedby="calendar-delete-details" oncancel={e => { e.preventDefault(); answerDeletion(false) }}>
  {#if deletePrompt}
    <h2 id="calendar-delete-title">Delete {deletePrompt.title ? '“' + deletePrompt.title + '”' : deletePrompt.ids.length + ' selected items'}?</h2>
    <p id="calendar-delete-details">
      {#if deletePrompt.childCount === undefined}
        This deletion is permanent.
      {:else}
        {deletePrompt.changed ? 'The child list changed. ' : ''}{deletePrompt.childCount === 0
          ? 'There are no remaining children.' : deletePrompt.childCount === 1
            ? '1 child item will be kept with no parent.' : deletePrompt.childCount + ' child items will be kept with no parent.'}
      {/if}
    </p>
    <footer>
      <button type="button" onclick={() => answerDeletion(false)}>Cancel</button>
      <button type="button" class="delete" onclick={() => answerDeletion(true)}>
        Delete {deletePrompt.ids.length === 1 ? 'item' : 'items'}
      </button>
    </footer>
  {/if}
</dialog>

<style>
  .delete-prompt { box-sizing: border-box; width: min(24rem, calc(100% - 2rem)); padding: 16px; border: 1px solid var(--border-grid); border-radius: 8px; color: var(--text-primary); background: var(--bg-surface); box-shadow: var(--shadow-dialog); }
  .delete-prompt::backdrop { background: var(--bg-backdrop); }
  .delete-prompt h2 { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
  .delete-prompt p { margin: 8px 0 16px; font-size: 14px; }
  .delete-prompt footer { display: flex; justify-content: flex-end; gap: 8px; }
  .delete-prompt button { padding: 6px 12px; border: 1px solid var(--border-control); border-radius: 5px; color: var(--text-primary); background: var(--bg-surface); cursor: pointer; }
  .delete-prompt .delete { border-color: var(--bg-danger); color: var(--text-on-danger); background: var(--bg-danger); }
  .hero-calendar { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; container: calendar-panel / inline-size; }
  .hero-calendar > :global(.ec) { flex: 1; min-height: 0; }
  .hero-calendar :global(.ec-main) { flex-grow: 1; }
  .hero-calendar :global(.ec-list .ec-main) { align-content: start; grid-template-columns: minmax(0, 1fr); }

  .hero-calendar:focus { outline: none; }
  .hero-calendar :global(.ec-event:focus-visible) { outline: 2px solid var(--outline-focus); outline-offset: -2px; }
  .hero-calendar :global(.ec-event:has(.item-cut)) { opacity: .65; }
  .hero-calendar :global(.ec-day-grid .month-focused-date) {
    outline: 2px solid var(--ring-selected);
    outline-offset: -2px;
  }
  .hero-calendar :global(.ec-day-grid .month-focused-date:not(.ec-today)) {
    background-color: var(--bg-selection);
  }
  .hero-calendar :global(.focused-slot) { outline: none; }
  .hero-calendar :global(.focused-slot)::after {
    content: '';
    box-sizing: border-box;
    border: 2px solid var(--ring-selected);
    background: var(--bg-selection);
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
    border: 2px solid var(--ring-selected);
    padding: 0;
  }
  .hero-calendar :global(:is(.ec-month-view, .ec-timeline) .ec-event:has(.item-selected)) {
    box-shadow: inset 0 0 0 1px var(--bg-surface), var(--shadow-card);
  }
  .selection-box {
    position: fixed;
    z-index: 3;
    box-sizing: border-box;
    pointer-events: none;
    border: 1px solid var(--ring-selected);
    background: var(--bg-selection);
  }

  .hero-calendar :global(.ec-toolbar > .ec-start) { flex: 1 1 auto; min-width: 0; align-items: center; column-gap: inherit; }
  .hero-calendar :global(.ec-toolbar .ec-title) { margin-inline: auto; }
  .hero-calendar :global(.ec-toolbar .ec-title:first-child) { margin-inline-start: 0; }
  .hero-calendar :global(.ec-toolbar > .ec-end) { flex: 0 0 auto; margin-inline-start: auto; column-gap: inherit; }
  .hero-calendar :global(.ec-toolbar > .ec-end)::before {
    content: '';
    align-self: center;
    block-size: 22px;
    border-inline-start: 1px solid var(--border-control);
  }
  @container calendar-panel (max-width: 740px) {
    .hero-calendar :global(.ec-toolbar) { column-gap: 6px; }
  }

  .hero-calendar :global(.ec-col-head.ec-today > time),
  .hero-calendar :global(.ec-day.ec-today > .ec-day-head > time) {
    color: var(--text-today);
    text-decoration: underline 2px;
    text-underline-offset: .15em;
  }

  .hero-calendar :global(.ec-time-grid.ec-day-view) { --ec-today-bg-color: var(--ec-bg-color); }
  .hero-calendar :global(.ec-time-grid.ec-day-view .ec-body .ec-day.ec-today) {
    --hour-start: calc(var(--current-hour) * 100% / 24);
    --hour-end: calc((var(--current-hour) + 1) * 100% / 24);
    background-image: linear-gradient(to bottom, transparent var(--hour-start),
      var(--bg-today) var(--hour-start) var(--hour-end), transparent var(--hour-end));
  }

  .hero-calendar :global(.ec-timeline .ec-sidebar) { min-inline-size: 6rem; }
  .timeline-group {
    display: inline-flex;
    max-inline-size: min(12rem, 22vw);
    vertical-align: middle;
    text-align: center;
    --compact-tag-min-width: 2.5rem;
  }

  .hero-calendar :global(.ec-event.item-card-event) {
    box-shadow: var(--shadow-card);
    padding: 0;
    background-color: transparent;
  }
  .hero-calendar :global(.item-card-event .ec-event-body) { border-radius: inherit; }
  .compact-event {
    display: flex;
    flex: 1;
    min-width: 0;
    padding: 2px;
    border-radius: inherit;
  }
  .compact-event.item-selected { padding: 0; }
  :global(.ec-start-clipped) .compact-event.spans-boundary::before,
  .compact-event.continues-before::before { content: '‹'; }
  :global(.ec-end-clipped) .compact-event.spans-boundary::after,
  .compact-event.continues-after::after { content: '›'; margin-inline-start: auto; }
  .compact-event.spans-boundary::before, .compact-event.spans-boundary::after {
    align-self: center;
    padding-inline: 2px;
    font-weight: 700;
    line-height: 1;
  }
  .hero-calendar :global(:is(.ec-start-clipped:has(.spans-boundary), .ec-event:has(.continues-before)) > .ec-resizer.ec-start),
  .hero-calendar :global(:is(.ec-end-clipped:has(.spans-boundary), .ec-event:has(.continues-after)) > .ec-resizer:not(.ec-start)) { display: none; }
  .item-heading { display: flex; min-width: 0; }
  /* A sticky timeline heading can be much wider than the visible scroll area. */
  .hero-calendar :global(.ec-timeline .ec-main) { container-type: inline-size; }
  :global(.ec-timeline) .item-heading { max-inline-size: calc(100cqi - var(--ec-sidebar-width) - 1rem); }
  .hero-calendar :global(:is(.ec-time-grid, .ec-list) .ec-event.item-card-event) {
    border-radius: 0;
  }
  .hero-calendar :global(:is(.ec-time-grid, .ec-list) .item-card-event .ec-event-body) {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .hero-calendar :global(.ec-list .item-card-event) { margin-block: 2px; }
  .hero-calendar :global(.ec-time-grid .item-point) { min-block-size: 24px !important; }
  .hero-calendar :global(.ec-timeline.ec-week-view .item-point) { min-inline-size: 7rem; }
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
    background: color-mix(in srgb, var(--card-accent) 6%, var(--bg-card));
    color: var(--text-primary);
  }
  .item-card.side-state { gap: 5px; }
  :global(.ec-time-grid .ec-start-clipped) .item-card.spans-boundary::before,
  :global(.ec-time-grid .ec-end-clipped) .item-card.spans-boundary::after {
    position: absolute;
    inset-inline-end: 3px;
    color: var(--text-muted);
    font-size: 12px;
    line-height: 1;
    pointer-events: none;
  }
  :global(.ec-time-grid .ec-start-clipped) .item-card.spans-boundary::before { content: '↑'; inset-block-start: 1px; }
  :global(.ec-time-grid .ec-end-clipped) .item-card.spans-boundary::after { content: '↓'; inset-block-end: 1px; }
  .item-content { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; min-height: 0; }
  .item-summary { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .item-preview {
    min-height: 0;
    margin: 3px 0 0;
    overflow: hidden;
    overflow-wrap: anywhere;
    color: var(--text-muted);
    font-size: 12px;
    line-height: 1.35;
  }
  .item-card .ec-event-title, .item-card .ec-event-time {
    flex: none;
    position: static;
    min-block-size: 0;
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .item-card .ec-event-title { font-size: 13px; font-weight: 600; line-height: 1.3; }
  .item-card .ec-event-time { color: var(--text-muted); font-size: 11px; line-height: 1.3; }
  :global(.ec-list) .item-card .ec-event-time { white-space: normal; }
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
    color: var(--text-primary);
    background: transparent;
    font: inherit;
    font-size: 12px;
    line-height: 1.3;
    cursor: pointer;
  }
  .state-action:enabled:hover, .state-action:focus-visible { background: var(--bg-hover); }
  .state-action:disabled { cursor: default; }
  .state-action[aria-busy="true"] { cursor: wait; }
  .state-action:focus-visible { outline: 2px solid var(--outline-focus); outline-offset: -2px; }
  .state-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item-tags {
    display: flex;
    flex: none;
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
  @container time-slot (max-width: 64px) {
    .item-card { padding-inline: 1px; }
  }
  @container time-slot (max-height: 74px) {
    .item-preview { display: none; }
  }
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
    color: var(--text-action);
    font-size: 0.85em;
    font-weight: 600;
  }
</style>
