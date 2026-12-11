<script module>
  import ItemId from './ItemId.svelte'

  // Share one observer across the calendar, virtualized task rows and board cards.
  let visibility
  function watchVisibility(node) {
    visibility ??= new IntersectionObserver(entries => {
      for (const entry of entries) entry.target.toggleAttribute('data-visible', entry.isIntersecting)
    })
    visibility.observe(node)
    return { destroy: () => visibility.unobserve(node) }
  }
</script>

<script>
  let { name, id, icon = null } = $props()
  let line = $state.raw()
  let viewport = $state.raw()
  let text = $state.raw()

  // A fixed icon and ID can consume the entire width of a phone's week cell.
  let tight = $derived(line?.width < 90)
  let overflow = $derived(viewport?.width && text ? Math.max(0, text.width - viewport.width) : 0)
  const hold = 1250
  const pixelsPerSecond = 16
  let duration = $derived(2 * hold + Math.max(1000, overflow * 1000 / pixelsPerSecond))
</script>

{#snippet statusIcon()}
  {#if icon}<span aria-hidden="true">{icon}</span>{/if}
{/snippet}

<span class="item-name" bind:contentRect={line} use:watchVisibility>
  {#if !tight}{@render statusIcon()}{/if}
  <span class="name-window" bind:contentRect={viewport}>
    <span class="name-track" bind:contentRect={text} class:scrolling={overflow > 0}
      style:--offset={-overflow + 'px'} style:--duration={duration + 'ms'}
      style:--hold={100 * hold / duration + '%'}>
      {#if tight}{@render statusIcon()}{/if}
      <span class="name-text">{name}</span>
      {#if tight}<ItemId {id} />{/if}
    </span>
  </span>
  {#if !tight}<ItemId {id} />{/if}
</span>

<style>
  .item-name, .name-track {
    display: flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
    text-decoration: inherit;
  }
  .item-name, .name-window { min-width: 0; overflow: clip; }
  .name-window { text-decoration: inherit; }
  .name-track { width: max-content; }
  .name-text { text-decoration: var(--name-decoration, inherit); }
  @media (prefers-reduced-motion: no-preference) {
    .item-name:global([data-visible]) .scrolling {
      animation: reveal-name var(--duration) linear infinite;
      animation-timing-function: linear(0, 0 var(--hold), 1 calc(100% - var(--hold)), 1);
    }
    @keyframes reveal-name { to { transform: translateX(var(--offset)); } }
  }
  @media (prefers-reduced-motion: reduce) {
    .name-track { max-width: 100%; }
    .name-text { overflow: hidden; text-overflow: ellipsis; }
  }
</style>
