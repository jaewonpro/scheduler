<script>
  import { onMount } from 'svelte'
  import { connection } from '../items/connection.js'
  import { cycleItemState, loadSummaries, retainSummaries, setItemState } from '../items/events-api.js'
  import { dismissToast, showToast } from '../ui/toasts.js'

  let { section, dark, selectedItemId, onOpenItem, onStateChanged, beforeStateChange } = $props()
  let items = $state.raw([])
  let tags = $state.raw([])
  let ready = $state(false)
  let loading = $state(true)
  let loadErrorToast
  let lifetime
  let revision = 0
  let View = $state.raw(null)
  let loadingView = $state(true)

  $effect(() => {
    const load = section === 'tasks' ? () => import('./tasks/TasksView.svelte') : () => import('./board/BoardView.svelte')
    let active = true
    let viewErrorToast
    View = null
    async function openView(retrying = false) {
      if (!active) return
      if (viewErrorToast != null) dismissToast(viewErrorToast)
      loadingView = true
      try {
        const module = await load()
        if (active) View = module.default
      } catch (cause) {
        if (active) {
          // A browser can cache a failed import, including an old build's missing chunk.
          const action = retrying
            ? { label: 'Reload', run: () => window.location.reload() }
            : { label: 'Retry', run: () => openView(true) }
          viewErrorToast = showToast('Could not open this view. ' + cause.message, 'error', action)
        }
      } finally {
        if (active) loadingView = false
      }
    }
    openView()
    return () => {
      active = false
      if (viewErrorToast != null) dismissToast(viewErrorToast)
    }
  })

  export async function refresh(reload = true) {
    if (!lifetime || $connection.offline) {
      loading = false
      return
    }
    const current = ++revision
    if (loadErrorToast != null) dismissToast(loadErrorToast)
    loading = true
    try {
      const snapshot = await loadSummaries(lifetime.signal, reload)
      if (current === revision) {
        items = snapshot.items
        tags = snapshot.tags
        ready = true
      }
    } catch (cause) {
      if (current === revision && !$connection.offline) {
        loadErrorToast = showToast('Could not load tasks. ' + cause.message, 'error', { label: 'Retry', run: refresh })
      }
    } finally {
      if (current === revision) loading = false
    }
  }

  onMount(() => {
    lifetime = new AbortController()
    retainSummaries(lifetime.signal)
    refresh(false)
    return () => {
      revision++
      lifetime.abort()
      lifetime = undefined
      if (loadErrorToast != null) dismissToast(loadErrorToast)
    }
  })

  export function applySavedItem(saved) {
    items = items.map(item => item.id === saved.id ? saved : item)
  }

  async function move(item, state) {
    const prior = await beforeStateChange(item.id)
    const expected = prior?.saved && prior.previousModifiedAt === item.modifiedAt ? prior.saved.modifiedAt : item.modifiedAt
    try {
      const saved = state === undefined
        ? await cycleItemState(item.id, expected)
        : await setItemState(item.id, state, undefined, expected)
      applySavedItem(saved)
      onStateChanged(saved, expected)
    } catch (error) {
      if (error?.status === 409 || error?.status === 404) await refresh()
      throw error
    }
  }
</script>

{#if ready}
  {#if View}
    <View {items} {tags} {selectedItemId} {onOpenItem} onMove={move} {dark} />
  {:else if loadingView}
    <p role="status">Loading view…</p>
  {/if}
{:else if $connection.offline}
  <p role="status">Reconnect to load tasks.</p>
{:else if loading}
  <p role="status">Loading tasks…</p>
{/if}
