<script>
  import { contrastingTextColor } from '../items/tag-colors.js'
  let { tag, compact = false } = $props()
</script>

<span class="badge" class:compact style:background-color={tag.color} style:color={contrastingTextColor(tag.color)}>{tag.name}</span>

<style>
  .badge {
    box-sizing: border-box;
    max-width: 100%;
    padding: 2px 6px;
    border-radius: 2px;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 12%);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .compact {
    display: inline-block;
    min-inline-size: var(--compact-tag-min-width, 0);
    padding: 1px 4px;
    border-radius: var(--compact-tag-radius, 0);
    font-size: 10px;
    line-height: 1.15;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  @media (forced-colors: active) {
    .badge { outline: 1px solid CanvasText; outline-offset: -1px; }
  }
</style>
