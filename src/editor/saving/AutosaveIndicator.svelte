<script>
  let { pending } = $props()
</script>

<span class="status" role="status" aria-atomic="true">
  {#if pending}
    <span class="spinner" aria-hidden="true"></span>
    <span class="sr-only">Changes pending</span>
  {/if}
</span>

<style>
  .status { display: inline-grid; flex: none; place-items: center; width: 2rem; height: 2rem; }
  .spinner {
    box-sizing: border-box;
    width: 1rem;
    height: 1rem;
    border: 2px solid var(--control-border);
    border-top-color: var(--accent-text);
    border-radius: 50%;
    animation: spin .8s linear infinite;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @keyframes spin { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) {
    .spinner { animation: none; }
  }
</style>
