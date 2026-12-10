<script>
  import TagBadge from '../../ui/TagBadge.svelte'

  let { row } = $props()
</script>

{#if row.tags?.length}
  <div class="tags" role="group" aria-label={'Tags: ' + row.tagNames} title={row.tagNames}>
    {#each row.tags.slice(0, 3) as tag (tag.id)}
      <TagBadge {tag} compact />
    {/each}
    {#if row.tags.length > 3}<span class="count">+{row.tags.length - 3}</span>{/if}
  </div>
{/if}

<style>
  .tags { display: flex; align-items: center; gap: 3px; min-width: 0; overflow: hidden; }
  .count { flex: none; color: var(--text-muted); font-size: 10px; }
</style>
