<script>
  import { MediaQuery } from 'svelte/reactivity'
  import CalendarPage from './CalendarPage.svelte'
  import Icon from './Icon.svelte'
  import './app.css'

  const pages = [
    { id: 'calendar', title: 'Calendar', href: '#/' },
    { id: 'timeline', title: 'Timeline', href: '#/timeline' },
  ]
  function currentPage() {
    return pages.find(page => page.href === window.location.hash) ?? pages[0]
  }
  let page = $state.raw(currentPage())
  let mainContent

  function skipToContent(event) {
    event.preventDefault()
    mainContent.focus()
  }

  let theme = $state(document.documentElement.dataset.theme || 'system')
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
<svelte:window onstorage={syncPreferences} onhashchange={() => { page = currentPage() }} />

<a class="skip-link" href="#calendar-content" onclick={skipToContent}>Skip to {page.title.toLowerCase()}</a>
<header class="topbar">
  <button class="sidebar-toggle" type="button" bind:this={sidebarButton}
    aria-controls="app-sidebar" aria-expanded={sidebarOpen} aria-label={sidebarLabel} title={sidebarLabel}
    onclick={toggleSidebar} onkeydown={handleSidebarKey}>
    <Icon name={sidebarOpen ? 'panel-close' : 'panel-open'} size={21} />
  </button>
  {#if false} 
  <label class="theme-picker">
    Theme
    <select value={theme} onchange={changeTheme}>
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </label>
  {/if}
</header>

<div class="workspace" class:sidebar-collapsed={!sidebarOpen} class:ec-dark={theme === 'dark'} class:ec-auto-dark={theme === 'system'}>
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
  <main id="calendar-content" aria-label={page.title} bind:this={mainContent} tabindex="-1">
    <CalendarPage section={page.id} />
  </main>
</div>
