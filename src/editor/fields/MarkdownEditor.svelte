<script>
  import { onMount } from 'svelte'
  import { normalizeLineEndings } from '../../../shared/line-endings.mjs'
  import { createDescriptionEditor, loadRichMarkdown } from './description-markdown.js'

  let { value = $bindable(''), onEdit, label = 'Description', disabled = false, toolbar, fill = false } = $props()
  let element = $state()
  let editor = $state.raw(null)
  let active = $state({})
  let sourceMode = $state(false)
  let lastValue = ''
  let dirty = false

  // ProseMirror queues DOM mutations, including changes still pending after a blur.
  // Drain them while the view is editable, before saving or deciding a draft is clean.
  export function syncPendingInput() {
    if (editor?.isEditable) editor.view.domObserver.forceFlush(true)
  }

  // The rich document owns edits until a save or page change needs the Markdown.
  export function flush() {
    syncPendingInput()
    if (!dirty || !editor) return
    lastValue = normalizeLineEndings(editor.getMarkdown())
    value = lastValue
    dirty = false
  }

  const formats = [
    { key: 'bold', text: 'B', label: 'Bold', apply: chain => chain.toggleBold() },
    { key: 'italic', text: 'I', label: 'Italic', apply: chain => chain.toggleItalic() },
    { key: 'heading', text: 'H2', label: 'Heading 2', apply: chain => chain.toggleHeading({ level: 2 }) },
    { key: 'bulletList', text: '• List', label: 'Bullet list', apply: chain => chain.toggleBulletList() },
  ]

  onMount(() => {
    lastValue = value
    const instance = createDescriptionEditor({
      editable: !disabled,
      editorProps: {
        attributes: { role: 'textbox', 'aria-label': label, 'aria-multiline': 'true' },
      },
      onTransaction: ({ editor }) => {
        if (toolbar) return
        active = Object.fromEntries(formats.map(({ key }) => [
          key, key === 'heading' ? editor.isActive(key, { level: 2 }) : editor.isActive(key),
        ]))
      },
      onUpdate: () => {
        dirty = true
        onEdit()
      },
    })
    if (loadRichMarkdown(instance, value)) {
      instance.mount(element)
      editor = instance
    } else {
      instance.destroy()
      sourceMode = true
    }
    return () => editor?.destroy()
  })

  $effect(() => {
    if (editor && value !== lastValue) {
      dirty = false
      lastValue = value
      if (!loadRichMarkdown(editor, value)) {
        editor.destroy()
        editor = null
        sourceMode = true
      }
    }
  })

  $effect(() => {
    if (editor && editor.isEditable === disabled) {
      if (disabled) syncPendingInput()
      editor.setEditable(!disabled, false)
    }
  })
</script>

<div class="markdown-editor" class:fill>
  {#if toolbar}
    <div class="page-toolbar">{@render toolbar()}</div>
  {/if}
  {#if sourceMode}
    <span class="source-label">Markdown source</span>
    <textarea aria-label={label} {disabled} bind:value oninput={onEdit}></textarea>
  {:else}
    {#if !toolbar}
      <div class="formatting" role="group" aria-label={label + ' formatting'}>
        {#each formats as format (format.key)}
          <button type="button" class={format.key} aria-label={format.label} title={format.label}
            aria-pressed={Boolean(active[format.key])} disabled={disabled || !editor}
            onmousedown={event => event.preventDefault()}
            onclick={() => format.apply(editor.chain().focus()).run()}>{format.text}</button>
        {/each}
      </div>
    {/if}
    <div class="surface" bind:this={element}></div>
  {/if}
</div>

<style>
  .markdown-editor { border: 1px solid var(--border-control); border-radius: 6px; overflow: hidden; background: var(--bg-surface); }
  .markdown-editor:focus-within { border-color: var(--outline-focus); }
  .formatting, .source-label, .page-toolbar { display: flex; gap: 2px; padding: 4px 7px; background: var(--bg-canvas); border-bottom: 1px solid var(--border-grid); }
  .source-label { align-items: center; min-height: 26px; color: var(--text-muted); font-size: 12px; }
  .formatting button { cursor: pointer; min-width: 28px; height: 26px; padding: 0 5px; border: 0; border-radius: 3px; background: transparent; color: var(--text-muted); font: inherit; font-size: 12px; }
  .formatting .bold { font-weight: 750; }
  .formatting .italic { font-style: italic; }
  .formatting button:hover, .formatting button[aria-pressed=true] { background: var(--bg-active); color: var(--text-action); }
  .surface :global(.tiptap), textarea {
    min-height: 76px;
    max-height: min(32dvh, 260px);
    overflow-y: auto;
    padding: 10px 12px;
    color: var(--text-primary);
    font-size: 14px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  textarea { display: block; box-sizing: border-box; width: 100%; border: 0; resize: none; background: transparent; font-family: ui-monospace, monospace; }
  .fill, .fill .surface { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .fill .surface, .fill textarea { contain: size; }
  .fill .surface :global(.tiptap), .fill textarea { flex: 1; min-height: 0; max-height: none; }
  .surface :global(.tiptap:focus), textarea:focus { outline: none; }
  .surface :global(.tiptap > :first-child) { margin-top: 0; }
  .surface :global(.tiptap > :last-child) { margin-bottom: 0; }
  .surface :global(.tiptap p) { margin: .5em 0; }
  .surface :global(.tiptap :is(h1, h2, h3, h4, h5, h6)) { margin-block: 8px 2px; line-height: 1.25; }
  /* Keep the following block's default margin from widening the gap. */
  .surface :global(.tiptap :is(h1, h2, h3, h4, h5, h6) + :is(p, ul, ol, pre, blockquote)) { margin-block-start: 0; }
  .surface :global(.tiptap ul), .surface :global(.tiptap ol) { padding-inline-start: 1.5em; }
  .surface :global(.tiptap pre) { white-space: pre-wrap; }
</style>
