<script>
  let { name, size = 18 } = $props()
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if name === 'calendar'}
    <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" />
  {:else if name === 'timeline'}
    <path d="M3 3v18h18M6 7h7m-3 5h9m-5 5h6" />
  {:else if name === 'layers'}
    <path d="m3 7 9-4.5L21 7l-9 4.5L3 7Zm0 5 9 4.5 9-4.5M3 17l9 4.5 9-4.5" />
  {:else if name === 'tasks'}
    <path d="m3 6 1.5 1.5L7.5 4m-4.5 9 1.5 1.5 3-3.5M11 6h10M11 13h10M11 19h10" />
  {:else if name === 'board'}
    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v11m6-11v7" />
  {:else if name === 'panel-open' || name === 'panel-close'}
    <rect x="2.5" y="4" width="19" height="16" rx="2" /><path d="M9 4v16" />
    <path d={name === 'panel-open' ? 'm14 9 3 3-3 3' : 'm17 9-3 3 3 3'} />
  {:else if name === 'cloud-check'}
    <path d="M7 19a5.5 5.5 0 1 1-1.2-10.9A7 7 0 0 1 19 10a4.6 4.6 0 0 1-1.5 9H7Z" />
    <path d="m9 12 2.2 2.2L15.5 10" />
  {:else if name === 'cloud-off'}
    <path d="M3 3l18 18M8.7 5a7 7 0 0 1 10.3 5 4.6 4.6 0 0 1 2 7.3M17 19H7a5.5 5.5 0 0 1-1.2-10.9L6.4 7" />
  {:else if name === 'search'}
    <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" />
  {:else if name === 'chevron'}
    <path d="m6 9 6 6 6-6" />
  {:else if name === 'previous'}
    <path d="m15 6-6 6 6 6" />
  {:else if name === 'next'}
    <path d="m9 6 6 6-6 6" />
  {:else if name === 'plus'}
    <path d="M12 5v14M5 12h14" />
  {:else if name === 'trash'}
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10.5v6M14 10.5v6" />
  {:else if name === 'pencil'}
    <path d="m15 5 4 4M4 20l4.7-1L20 7.7a1.8 1.8 0 0 0 0-2.5l-1.2-1.2a1.8 1.8 0 0 0-2.5 0L5 15.3Z" />
  {/if}
</svg>
