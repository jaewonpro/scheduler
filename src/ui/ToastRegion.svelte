<script>
  import { dismissToast, toasts } from './toasts.js'

  // Keep a toast inside the active modal's focus boundary. The popover lifts it
  // above the dialog and prevents small, scrollable editors from clipping it.
  function placeRegion(node) {
    const root = node.parentNode
    function place() {
      const dialog = document.activeElement?.closest('dialog:modal') ?? [...document.querySelectorAll('dialog:modal')].at(-1)
      const parent = dialog ?? root
      if (node.parentNode !== parent) parent.append(node)
      if (node.showPopover && !node.matches(':popover-open')) node.showPopover()
    }
    place()
    const observer = new MutationObserver(place)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    return { destroy() { observer.disconnect(); node.remove() } }
  }

  function runAction(notice) {
    dismissToast(notice.id)
    notice.action.run()
  }
</script>

{#if $toasts.length}
  <div class="toast-region" popover="manual" use:placeRegion>
    {#each $toasts as notice (notice.id)}
      <div class="toast" class:error={notice.kind === 'error'} class:warning={notice.kind === 'warning'}>
        <span role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.message}</span>
        {#if notice.action}
          <button type="button" class="action" onclick={() => runAction(notice)}>{notice.action.label}</button>
        {/if}
        <button type="button" class="dismiss" aria-label="Dismiss notification" onclick={() => dismissToast(notice.id)}>×</button>
      </div>
    {/each}
  </div>
{/if}

<style>
  .toast-region {
    position: fixed;
    inset: auto auto max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
    z-index: 10;
    box-sizing: border-box;
    width: max-content;
    max-width: min(34rem, calc(100vw - 32px));
    max-height: 60dvh;
    margin: 0;
    padding: 2px;
    border: 0;
    overflow: auto;
    background: transparent;
    pointer-events: none;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px 8px 14px;
    border-radius: 6px;
    background: var(--bg-toast);
    color: var(--text-toast);
    box-shadow: var(--shadow-popup);
    font: 13px/1.4 Inter, 'Segoe UI', system-ui, sans-serif;
    pointer-events: auto;
  }
  .toast + .toast { margin-block-start: 6px; }
  .toast span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .error { background: var(--bg-danger); color: var(--text-on-danger); }
  .warning { background: var(--bg-warning); color: var(--text-warning); border: 1px solid var(--border-warning); }
  button { flex: none; border: 0; padding: 2px 4px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: 0; }
  .action { font-weight: 600; text-decoration: underline; }
  .dismiss { font-size: 18px; line-height: 1; }
</style>
