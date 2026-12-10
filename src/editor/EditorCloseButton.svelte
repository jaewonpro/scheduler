<script>
  let { label, disabled, onClose } = $props()
</script>

<button type="button" aria-label={label} {disabled} onclick={() => onClose()}>&times;</button>

<style>
  button { flex: none; width: 2rem; height: 2rem; padding: 0; border: none; border-radius: 6px; background: transparent; color: var(--text-muted); font-size: 1.6rem; line-height: 1; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
  button:enabled:hover { background: var(--surface-hover); }
  :global(.workspace.light) button:enabled:hover { color: var(--light-accent); }
</style>
