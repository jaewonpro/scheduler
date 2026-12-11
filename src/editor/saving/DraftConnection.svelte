<script>
  import { connection } from '../../items/connection.js'

  let { interrupted, disabled, onRetry } = $props()
</script>

{#if $connection.offline || interrupted}
  <div class="notice" role="status">
    {#if $connection.offline}
      <span>Offline · {interrupted ? 'Unsaved changes' : 'Read only'}</span>
      <button type="button" disabled={$connection.checking} onclick={() => connection.check()}>
        {$connection.checking ? 'Checking…' : 'Recheck connection'}
      </button>
    {:else}
      <span>Unsaved changes</span>
      <button type="button" {disabled} onclick={onRetry}>Retry save</button>
    {/if}
  </div>
{/if}

<style>
  .notice { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; padding: 6px 12px; background: var(--warning-fill); color: var(--warning-text); font-size: 13px; }
  button { padding: 4px 8px; border: 1px solid var(--control-border); border-radius: 5px; background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
  button:disabled { opacity: .7; cursor: default; }
</style>
