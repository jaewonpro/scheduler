<script>
  let { id } = $props()
</script>

<small>(#{id})</small>

<style>
  small { flex: none; white-space: nowrap; color: var(--item-id-color, var(--text-muted)); font-size: .85em; font-weight: 400; font-variant-numeric: tabular-nums; }
</style>
