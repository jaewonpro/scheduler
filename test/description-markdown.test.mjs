import assert from 'node:assert/strict'
import test from 'node:test'
import { createDescriptionEditor, editMarkdownSource, loadRichMarkdown, textareaValue } from '../src/editor/fields/description-markdown.js'

test('unsupported Markdown uses editable source without publishing the lossy conversion', t => {
  const updates = []
  const editor = createDescriptionEditor({ onUpdate: ({ editor }) => updates.push(editor.getMarkdown()) })
  t.after(() => editor.destroy())
  const fixtures = [
    '| Name | State |\n| --- | --- |\n| Alpha | WIP |',
    '![Diagram](chart.png "Plan")',
    '- [x] Build\n- [ ] Ship',
    '<custom-widget data-id="42">Private note</custom-widget>',
    '<!-- retain this comment -->',
  ]
  for (const block of fixtures) {
    const source = 'Original heading\n\n' + block
    assert.equal(loadRichMarkdown(editor, source), false, block)
    const edited = editMarkdownSource(source, textareaValue(source).replace('Original', 'Updated'))
    assert.equal(edited, 'Updated heading\n\n' + block)
    assert.equal(loadRichMarkdown(editor, edited), false)
  }
  assert.deepEqual(updates, [])
})

test('plain and formatted pages retain rich editing across description changes', t => {
  const updates = []
  const editor = createDescriptionEditor({ onUpdate: ({ editor }) => updates.push(editor.getMarkdown()) })
  t.after(() => editor.destroy())
  for (const page of ['', 'Plain text', '# Notes\n\n- First\n- Second', '## Heading\n\n**Bold**']) {
    assert.equal(loadRichMarkdown(editor, page), true)
    assert.equal(editor.getMarkdown(), page)
  }
  assert.deepEqual(updates, [])
  assert.equal(loadRichMarkdown(editor, '**Hello**'), true)
  editor.commands.insertContentAt(editor.state.doc.content.size - 1, { type: 'text', text: '!' })
  assert.deepEqual(updates, ['**Hello!**'])
})

test('source edits retain line endings and trailing whitespace outside the change', () => {
  const source = 'Intro\r\n\r\n| A |\n| - |\r| B |  \r\n'
  assert.equal(editMarkdownSource(source, textareaValue(source)), source)
  assert.equal(editMarkdownSource(source, textareaValue(source).replace('B', 'Changed')), source.replace('B', 'Changed'))
  assert.equal(editMarkdownSource(source, 'New line\n' + textareaValue(source)), 'New line\r\n' + source)
})
