import { Editor } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import { StarterKit } from '@tiptap/starter-kit'

export function createDescriptionEditor(options = {}) {
  return new Editor({
    ...options,
    element: null,
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Markdown],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  })
}

export function loadRichMarkdown(editor, source) {
  try {
    // Some Markdown tokens have no matching node in the editor's schema.
    // Check the actual document before allowing an edit to replace its source.
    return editor.commands.setContent(source, { contentType: 'markdown', emitUpdate: false })
      && editor.getMarkdown() === source
  } catch {
    return false
  }
}

export function textareaValue(source) {
  return source.replace(/\r\n?/g, '\n')
}

export function editMarkdownSource(source, input) {
  if (!source.includes('\r')) return input
  // Textarea values always use LF. Keep the original line endings on either
  // side of the edit, including notes that use more than one convention.
  const shown = textareaValue(source)
  let start = 0
  while (start < shown.length && start < input.length && shown[start] === input[start]) start++
  let beforeEnd = shown.length
  let afterEnd = input.length
  while (beforeEnd > start && afterEnd > start && shown[beforeEnd - 1] === input[afterEnd - 1]) {
    beforeEnd--
    afterEnd--
  }
  function sourceOffset(position) {
    let offset = position
    for (const match of source.matchAll(/\r\n/g)) {
      if (match.index >= offset) break
      offset++
    }
    return offset
  }
  const ending = source.match(/\r\n|\r|\n/)[0]
  return source.slice(0, sourceOffset(start)) + input.slice(start, afterEnd).replaceAll('\n', ending)
    + source.slice(sourceOffset(beforeEnd))
}
