<script>
  import { Kanban, Willow, WillowDark } from '@svar-ui/svelte-kanban'
  import { setContext, tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import BoardCard from './BoardCard.svelte'
  import ManagementPanel from '../ManagementPanel.svelte'
  import { connection } from '../../items/connection.js'
  import { itemStates, makeDraft } from '../../items/item-model.js'
  import { showToast } from '../../ui/toasts.js'

  let { items, tags, selectedItemId, onOpenItem, onMove, dark } = $props()
  let Theme = $derived(dark ? WillowDark : Willow)
  const columns = Object.entries(itemStates).map(([id, state]) => ({ id, label: state.label }))
  const render = { fixedColumnWidth: false, virtualizeCards: true, estimatedCardHeight: 48 }
  let tagsById = $derived(new Map(tags.map(tag => [tag.id, tag])))
  // SVAR caches measured card heights by object identity. A single state change
  // should keep the measurements for all the other cards.
  const cardCache = new WeakMap()
  function asCard(item) {
    if (!cardCache.has(item)) {
      cardCache.set(item, { id: item.id, label: item.title, column: item.state ?? 'todo', item })
    }
    return cardCache.get(item)
  }
  let cards = $derived(items.map(asCard).sort((a, b) => a.id - b.id))
  const moving = new SvelteSet()
  let board
  setContext('board-state', { moving, changeState, get tags() { return tagsById } })

  function preventTouchDrag(event) {
    // Keep native scrolling and taps while skipping SVAR's drag listener.
    if (event.pointerType === 'touch' && event.target.closest('[data-kanban-card-id]')) {
      event.stopPropagation()
    }
  }

  async function focusState(id) {
    await tick()
    const card = cards.find(card => card.id === id)
    const column = board?.querySelector(`[data-kanban-column-cards=":${card?.column}"]`)
    if (!column) return
    const selector = `[data-state-for="${id}"]`
    const index = cards.filter(other => other.column === card.column && other.id < id).length
    const count = Number(column.dataset.kanbanCardCount)
    // Follow the keyboard across columns even if the destination is outside the
    // mounted rows. Each spacer represents the current measured/estimated height
    // of its hidden rows, so a second seek can refine an uneven first estimate.
    for (let attempt = 0; attempt <= Math.ceil(Math.log2(count + 1)) + 1; attempt++) {
      if (!column.isConnected || document.activeElement !== document.body) return
      const button = column.querySelector(selector)
      if (button) {
        button.focus()
        return
      }
      const first = Number(column.dataset.kanbanRenderStart), last = Number(column.dataset.kanbanRenderEnd)
      const before = index < first
      const spacer = before ? column.firstElementChild : column.lastElementChild
      if (spacer?.classList.contains('wx-virtual-spacer') && (before || index > last)) {
        const fraction = before ? (index + 0.5) / first : (index - last - 0.5) / (count - last - 1)
        const rect = spacer.getBoundingClientRect()
        column.scrollTop += rect.top - column.getBoundingClientRect().top + rect.height * fraction - column.clientHeight / 2
      }
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  }

  async function changeState(item, state, keepFocus = false) {
    const id = item.id
    if ($connection.offline || moving.has(id)) return
    moving.add(id)
    try {
      await onMove(item, state)
    } catch (cause) {
      const action = state ? 'move the task' : 'change the state'
      showToast('Could not ' + action + '. ' + (cause.message || 'Try again.'), 'error')
    } finally {
      moving.delete(id)
      if (keepFocus) await focusState(id)
    }
  }

  function init(api) {
    api.intercept('select-card', ({ id }) => {
      if (id != null) onOpenItem({ id })
      return false
    })
    api.intercept('add-card', ({ card }) => {
      if (!$connection.offline) onOpenItem(makeDraft(null, null, null, card.column))
      return false
    })
    api.intercept('move-card', async ({ id, column }) => {
      const item = items.find(entry => entry.id === id)
      if (item && Object.hasOwn(itemStates, column) && item.state !== column) await changeState(item, column)
      // The saved items supply both the column and its stable ID order.
      return false
    })
  }
</script>

<ManagementPanel title="Board" onNewTask={() => onOpenItem(makeDraft())}>
  <div class="board-view" role="presentation" bind:this={board} onpointerdowncapture={preventTouchDrag}>
    <Theme fonts={false}>
      <Kanban {cards} {columns} {init} {render} readonly={$connection.offline} cardContent={BoardCard}
        cardCss={card => card.id === selectedItemId ? 'item-selected' : ''} />
    </Theme>
  </div>
</ManagementPanel>

<style>
  .board-view { flex: 1; min-height: 0; min-width: 0; overflow: hidden; }
  .board-view :global(.wx-theme) {
    --wx-background: var(--surface);
    --wx-background-hover: var(--surface-hover);
    --wx-kanban-bg: var(--surface);
    --wx-kanban-column-bg: var(--surface);
    --wx-kanban-border-color: var(--line);
    --wx-color-font: var(--text);
    --wx-color-font-alt: var(--text-muted);
    --wx-kanban-drop-placeholder-bg: light-dark(color-mix(in srgb, var(--selection) 8%, transparent), color-mix(in srgb, var(--selection) 16%, transparent));
  }
  .board-view :global(.wx-willow-theme .wx-column-header button:hover),
  .board-view :global(.wx-willow-theme .wx-expand:hover) { color: var(--accent); }
  .board-view :global(.wx-card) { padding: 0; border: 0; border-radius: 0; box-shadow: var(--card-shadow); touch-action: auto; }
  .board-view :global(.wx-card.item-selected) { outline: 2px solid var(--selection); outline-offset: -2px; }
  /* Keep the stock board controls visible without loading SVAR's CDN icon font. */
  .board-view :global(.wx-column .wx-icon) { margin: 0; font: 19px/1 system-ui, sans-serif; }
  .board-view :global(.wxi-plus)::before { content: '+'; }
  .board-view :global(.wxi-angle-left)::before { content: '‹'; }
  .board-view :global(.wxi-angle-right)::before { content: '›'; }
  .board-view :global(.wx-column button:focus-visible) { outline: 2px solid var(--focus-ring); }
</style>
