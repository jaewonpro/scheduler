<script>
  import { connection } from '../items/connection.js'
  import Icon from '../ui/Icon.svelte'

  let { title, onNewTask, controls, children, footer } = $props()
  const headingId = $props.id()
</script>

<section class="calendar-panel management-panel" aria-labelledby={headingId}>
  <header class="toolbar">
    <h1 id={headingId}>{title}</h1>
    {@render controls?.()}
    <button type="button" class="new-task" disabled={$connection.offline} onclick={onNewTask}><Icon name="plus" size={14} /> New task</button>
  </header>
  <div class="frame">
    {@render children()}
    {#if footer}<footer>{@render footer()}</footer>{/if}
  </div>
</section>

<style>
  .calendar-panel.management-panel {
    --inset: clamp(9px, 1.25vw, 16px);
    container-type: inline-size;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 0;
    overflow: hidden;
    box-shadow: var(--popup-shadow);
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 18px;
    padding: 12px var(--inset);
    border-bottom: 1px solid var(--line);
  }
  h1 { margin: 0; font-size: 18px; font-weight: 630; letter-spacing: -.04em; }
  .toolbar :global(button) {
    display: inline-flex;
    align-items: center;
    min-height: 30px;
    padding: 5px 9px;
    border: 1px solid var(--control-border);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text-muted);
    font-size: 12px;
    font-weight: 550;
    line-height: 1.3;
    cursor: pointer;
  }
  .toolbar :global(button:enabled:hover) { background: var(--surface-hover); }
  .toolbar :global(button:not([aria-pressed="true"]):enabled:hover) { color: light-dark(var(--accent), var(--text-muted)); }
  .new-task { margin-inline-start: auto; gap: 4px; }
  .new-task:disabled { cursor: not-allowed; opacity: .6; }
  .frame { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; margin: var(--inset); border: 1px solid var(--line); }
  footer { padding: 6px 9px; background: var(--surface-muted); color: var(--text-muted); border-top: 1px solid var(--line); font-size: 12px; font-variant-numeric: tabular-nums; }
</style>
