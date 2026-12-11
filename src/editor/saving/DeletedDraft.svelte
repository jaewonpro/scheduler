<script>
  import { connection } from '../../items/connection.js'

  let { kind, saving, onRecover, onDiscard } = $props()
</script>

<div class="recovery">
  <p role="alert">This {kind} was deleted. Your edits are still here.</p>
  <div class="actions">
    <button type="button" class="primary" disabled={saving || $connection.offline} onclick={onRecover}>Save as new {kind}</button>
    <button type="button" disabled={saving} onclick={onDiscard}>Discard draft</button>
  </div>
</div>

<style>
  .recovery { flex: none; padding: 8px 12px; border-block-end: 1px solid var(--border-warning); background: var(--bg-warning); color: var(--text-warning); }
  p { margin: 0 0 6px; font-size: .85rem; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  button { padding: .4rem .75rem; border: 1px solid var(--border-control); border-radius: 5px; background: var(--bg-surface); color: var(--text-primary); font: inherit; font-size: .85rem; font-weight: 600; cursor: pointer; }
  .primary { border-color: var(--bg-brand); background: var(--bg-brand); color: var(--text-on-brand); }
  button:disabled { cursor: wait; opacity: .7; }
</style>
