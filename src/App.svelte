<script>
  import { onMount, setContext } from 'svelte'
  import { MediaQuery, SvelteMap, SvelteSet } from 'svelte/reactivity'

  import CalendarPage from './calendar/CalendarPage.svelte'
  import ManagementView from './management/ManagementView.svelte'
  import ItemEditorHost from './editor/ItemEditorHost.svelte'
  import ToastRegion from './ui/ToastRegion.svelte'
  import Icon from './ui/Icon.svelte'
  import { lastView, rememberView } from './ui/view-preferences.js'

  import { forgetTagFilter } from './calendar/view-filters.js'
  import { connection } from './items/connection.js'
  import { invalidateSummaries, setItemPage } from './items/events-api.js'
  import { createTaskStateChanges } from './management/tasks/task-state-changes.js'
  import { showToast } from './ui/toasts.js'
  
  import './app.css'

  const pages = [
    { id: 'calendar', title: 'Calendar', href: '#/' },
    { id: 'timeline', title: 'Timeline', href: '#/timeline' },
    { id: 'tasks', title: 'Tasks', href: '#/tasks' },
    { id: 'board', title: 'Board', href: '#/board' },
  ]

  function currentPage() {
    return pages.find(page => page.href === window.location.hash) ?? pages[0]
  }

  // Restore only on a bare launch. Explicit links and Back/Forward use the URL.
  if (!window.location.hash) {
    const href = lastView('page', pages.map(page => page.href))
    if (href) history.replaceState(history.state, '', href)
  }
  const initialPage = currentPage()
  let page = $state.raw(initialPage)
  let calendarSection = $state(calendarRoute(initialPage.id))
  $effect(() => rememberView('page', page.href))
  let managing = $derived(!calendarRoute(page.id))
  let contentWidth = $state(0)
  let calendarPage = $state()
  let managementView = $state()
  let selectedItemId = $state(null)
  let itemEditor
  let mainContent
  let leavingPage = false
  const previews = new SvelteMap()
  const saving = new SvelteSet()
  const changes = createTaskStateChanges({
    preview(id, step) {
      if (step === null) previews.delete(id)
      else previews.set(id, step)
    },
    async save(id, pageId, expectedModifiedAt) {
      saving.add(id)
      try {
        const saved = await setItemPage(id, pageId, expectedModifiedAt)
        managementView?.applySavedItem(saved)
        boardStateChanged(saved, expectedModifiedAt)
        return saved
      } finally {
        saving.delete(id)
      }
    },
    failed(id, error) {
      showToast(`Could not change the state of item #${id}. ${error?.message || 'Try again.'}`, 'error')
      if (error?.status === 409 || error?.status === 404) editorChanged()
    },
    resync: () => editorChanged(),
    leaving: () => leavingPage,
    storageFailed: () => showToast('Browser storage is unavailable. Keep the page open until the state saves.', 'warning'),
  })
  setContext('task-state-changes', { changes, previews, saving })
  onMount(() => {
    const stop = connection.start({
      onOffline() {
        const cancelled = changes.cancelPending()
        showToast(cancelled
          ? 'Disconnected. Pending state changes were canceled. Calendar is read-only.'
          : 'Disconnected. Calendar is read-only. Retrying every 30 seconds.', 'warning')
      },
      onRefresh(recovered) {
        if (recovered) showToast('Connection restored.')
        invalidateSummaries()
        editorChanged()
      },
    })
    changes.restore()
    return stop
  })

  async function recheck() {
    const wasOffline = $connection.offline
    const reachable = await connection.check()
    if (reachable && !wasOffline) showToast('Connected to the calendar server.')
    if (!reachable && wasOffline) showToast('Still disconnected. Calendar is read-only.', 'warning')
  }

  function calendarRoute(id) {
    return id === 'calendar' || id === 'timeline' ? id : null
  }

  function navigate() {
    const destination = currentPage()
    if (destination.id !== page.id) changes.flushAll()
    page = destination
    if (calendarRoute(page.id)) calendarSection = page.id
  }

  function editorChanged(change) {
    if (change?.recoveredId != null) selectedItemId = change.recoveredId
    if (calendarPage) calendarPage.refresh(change)
    else if (change?.deletedTagId) forgetTagFilter({}, change.deletedTagId)
    managementView?.refresh()
  }

  function calendarChanged({ deletedIds = [], updatedState, previousModifiedAt } = {}) {
    itemEditor?.closeDeleted(deletedIds)
    if (updatedState) itemEditor?.applyExternalState(updatedState, previousModifiedAt)
    managementView?.refresh()
  }

  function boardStateChanged(saved, previousModifiedAt) {
    itemEditor?.applyExternalState(saved, previousModifiedAt)
    calendarPage?.refresh()
  }

  function openItem(item, selectInView) {
    return itemEditor.open(item, () => {
      selectedItemId = item.id ?? null
      if (item.id != null) changes.flush(item.id)
      selectInView?.()
    })
  }

  function skipToContent(event) {
    event.preventDefault()
    mainContent.focus()
  }

  let theme = $state(document.documentElement.dataset.theme || 'system')
  const systemDark = new MediaQuery('(prefers-color-scheme: dark)')
  let dark = $derived(theme === 'dark' || (theme === 'system' && systemDark.current))
  const narrowScreen = new MediaQuery('(max-width: 760px)')
  const sidebarKey = 'calendar.sidebarCollapsed'
  let desktopCollapsed = $state(false)
  let mobileOpen = $state(false)
  let sidebarButton
  let sidebarOpen = $derived(narrowScreen.current ? mobileOpen : !desktopCollapsed)
  let sidebarLabel = $derived(sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar')

  try {
    desktopCollapsed = localStorage.getItem(sidebarKey) === 'true'
  } catch {
    // Keep the default layout if storage is unavailable.
  }

  function toggleSidebar() {
    if (narrowScreen.current) {
      mobileOpen = !mobileOpen
      return
    }
    desktopCollapsed = !desktopCollapsed
    try {
      if (desktopCollapsed) localStorage.setItem(sidebarKey, 'true')
      else localStorage.removeItem(sidebarKey)
    } catch {
      // The toggle still works for the current page.
    }
  }

  function closeMobileSidebar() {
    if (narrowScreen.current && mobileOpen) {
      mobileOpen = false
      sidebarButton.focus()
    }
  }

  function handleSidebarKey(event) {
    if (event.key === 'Escape') closeMobileSidebar()
  }

  function applyTheme(value) {
    theme = value === 'light' || value === 'dark' ? value : 'system'
    document.documentElement.dataset.theme = theme
  }

  function changeTheme(event) {
    applyTheme(event.currentTarget.value)
    try {
      if (theme === 'system') localStorage.removeItem('calendar.theme')
      else localStorage.setItem('calendar.theme', theme)
    } catch {
      // The selected mode still applies for this page when storage is unavailable.
    }
  }

  function syncPreferences(event) {
    if (event.key === 'calendar.theme' || event.key === null) applyTheme(event.newValue)
    if (event.key === sidebarKey || event.key === null) desktopCollapsed = event.newValue === 'true'
  }
</script>

<svelte:head><title>{page.title}</title></svelte:head>
<svelte:window onstorage={syncPreferences} onhashchange={navigate}
  onpagehide={() => { leavingPage = true }} onpageshow={() => { leavingPage = false; if (!$connection.offline) changes.restore() }} />

<a class="skip-link" href="#calendar-content" onclick={skipToContent}>Skip to {page.title.toLowerCase()}</a>
<header class="topbar">
  <button class="sidebar-toggle" type="button" bind:this={sidebarButton}
    aria-controls="app-sidebar" aria-expanded={sidebarOpen} aria-label={sidebarLabel} title={sidebarLabel}
    onclick={toggleSidebar} onkeydown={handleSidebarKey}>
    <Icon name={sidebarOpen ? 'panel-close' : 'panel-open'} size={21} />
  </button>
  <label class="theme-picker">
    Theme
    <select class:dark value={theme} onchange={changeTheme}>
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </label>
  <button type="button" class="connection-check" aria-label="Recheck connection now"
    title={($connection.offline ? 'Disconnected. Read-only.' : 'Connected.') + ' Recheck connection now'}
    aria-busy={$connection.checking} disabled={$connection.checking} onclick={recheck}>
    <Icon name={$connection.offline ? 'cloud-off' : 'cloud-check'} size={21} />
    {#if $connection.offline}Read-only{/if}
  </button>
</header>

<div class="workspace" class:light={!dark} class:sidebar-collapsed={!sidebarOpen} class:ec-dark={theme === 'dark'} class:ec-auto-dark={theme === 'system'}>
  <aside class="app-sidebar" id="app-sidebar" hidden={!sidebarOpen}>
    <nav aria-label="Main navigation">
      {#each pages as link (link.id)}
        <a href={link.href} aria-current={page.id === link.id ? 'page' : undefined}
          onclick={closeMobileSidebar} onkeydown={handleSidebarKey}>
          <Icon name={link.id} size={16} /> {link.title}
        </a>
      {/each}
    </nav>
  </aside>

  <div class="workspace-content" bind:clientWidth={contentWidth}>
    <main id="calendar-content" aria-label={page.title} bind:this={mainContent} tabindex="-1">
      {#if calendarSection}
        <div class="calendar-pages" hidden={managing}>
          <CalendarPage bind:this={calendarPage} section={calendarSection} visible={!managing} onOpenItem={openItem} onItemsChanged={calendarChanged}
            beforeStateChange={changes.flush} />
        </div>
      {/if}
      
      {#if managing}
        <ManagementView bind:this={managementView} section={page.id} {dark} {selectedItemId} onOpenItem={openItem}
          onStateChanged={boardStateChanged} beforeStateChange={changes.flush} />
      {/if}
    </main>

    <ItemEditorHost bind:this={itemEditor} docked={contentWidth >= 960} onChange={editorChanged}
      beforeItemWrite={changes.flush} />
  </div>
</div>
<ToastRegion />
