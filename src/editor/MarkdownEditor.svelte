<script>
  import { onMount } from 'svelte'
  import { Editor } from '@tiptap/core'
  import { StarterKit } from '@tiptap/starter-kit'
  import { Markdown } from '@tiptap/markdown'

  let { value = '', onChange, label = 'Description', disabled = false } = $props()
  let element
  let editor = $state.raw(null)
  let active = $state({})
  let lastValue = ''

  const formats = [
    { key: 'bold', text: 'B', label: 'Bold', apply: chain => chain.toggleBold() },
    { key: 'italic', text: 'I', label: 'Italic', apply: chain => chain.toggleItalic() },
    { key: 'heading', text: 'H2', label: 'Heading 2', apply: chain => chain.toggleHeading({ level: 2 }) },
    { key: 'bulletList', text: '• List', label: 'Bullet list', apply: chain => chain.toggleBulletList() },
  ]

  onMount(() => {
    lastValue = value
    const instance = new Editor({
      element,
      extensions: [StarterKit.configure({ link: { openOnClick: false } }), Markdown],
      contentType: 'markdown',
      content: value,
      editable: !disabled,
      editorProps: {
        attributes: { role: 'textbox', 'aria-label': label, 'aria-multiline': 'true' },
      },
      onTransaction: ({ editor }) => {
        active = Object.fromEntries(formats.map(({ key }) => [
          key, key === 'heading' ? editor.isActive(key, { level: 2 }) : editor.isActive(key),
        ]))
      },
      onUpdate: ({ editor }) => {
        lastValue = editor.getMarkdown()
        onChange(lastValue)
      },
    })
    editor = instance
    return () => instance.destroy()
  })

  $effect(() => {
    if (editor && value !== lastValue) {
      lastValue = value
      editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
    }
  })

  $effect(() => {
    if (editor && editor.isEditable === disabled) editor.setEditable(!disabled, false)
  })
</script>

<div class="markdown-editor">
  <div class="formatting" role="group" aria-label={label + ' formatting'}>
    {#each formats as format (format.key)}
      <button type="button" class={format.key} aria-label={format.label} title={format.label}
        aria-pressed={Boolean(active[format.key])} disabled={disabled || !editor}
        onmousedown={event => event.preventDefault()}
        onclick={() => format.apply(editor.chain().focus()).run()}>{format.text}</button>
    {/each}
  </div>
  <div class="surface" bind:this={element}></div>
</div>

<style>
  .markdown-editor { border: 1px solid var(--control-border); border-radius: 6px; overflow: hidden; background: var(--surface); }
  .markdown-editor:focus-within { border-color: var(--focus-ring); }
  .formatting { display: flex; gap: 2px; padding: 4px 7px; background: var(--surface-muted); border-bottom: 1px solid var(--line); }
  .formatting button { cursor: pointer; min-width: 28px; height: 26px; padding: 0 5px; border: 0; border-radius: 3px; background: transparent; color: var(--text-muted); font: inherit; font-size: 12px; }
  .formatting .bold { font-weight: 750; }
  .formatting .italic { font-style: italic; }
  .formatting button:hover, .formatting button[aria-pressed=true] { background: var(--accent-soft); color: var(--accent-text); }
  .surface :global(.tiptap) {
    min-height: var(--description-height, 76px);
    max-height: var(--description-height, min(32dvh, 260px));
    overflow-y: auto;
    padding: 10px 12px;
    color: var(--text);
    font-size: 14px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .surface :global(.tiptap:focus) { outline: none; }
  .surface :global(.tiptap > :first-child) { margin-top: 0; }
  .surface :global(.tiptap > :last-child) { margin-bottom: 0; }
  .surface :global(.tiptap p) { margin: .5em 0; }
  .surface :global(.tiptap ul), .surface :global(.tiptap ol) { padding-inline-start: 1.5em; }
  .surface :global(.tiptap pre) { white-space: pre-wrap; }
</style>
