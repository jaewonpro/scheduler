import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeLineEndings } from '../shared/line-endings.mjs'
import { createDescriptionEditor, loadRichMarkdown } from '../src/editor/fields/description-markdown.js'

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
    const source = 'Original heading\r\n\r\n' + block
    assert.equal(loadRichMarkdown(editor, source), false, block)
    const edited = normalizeLineEndings(source).replace('Original', 'Updated')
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

test('CR, LF, CRLF and mixed line endings load as rich text without generating an edit', t => {
  const editor = createDescriptionEditor({ onUpdate: () => assert.fail('Loading must not trigger autosave') })
  t.after(() => editor.destroy())
  const expected = '## 수정사항\n\n- First\n- Second'
  for (const page of [expected, expected.replaceAll('\n', '\r'), expected.replaceAll('\n', '\r\n'),
    '## 수정사항\r\n\r- First\n- Second']) {
    assert.equal(loadRichMarkdown(editor, page), true)
    assert.equal(editor.getMarkdown(), expected)
  }
})

test('rich editing accepts safe Markdown spellings without publishing a rewrite on load', t => {
  const editor = createDescriptionEditor({ onUpdate: () => assert.fail('Loading must not trigger autosave') })
  t.after(() => editor.destroy())
  const fixtures = [
    ['Note\n', 'Note'],
    ['* First\n* Second', '- First\n- Second'],
    ['+ First\n+ Second', '- First\n- Second'],
    ['Read _this_ now', 'Read *this* now'],
    ['Read __this__ now', 'Read **this** now'],
    ['## Notes ###', '## Notes'],
    ['## Notes\nBody', '## Notes\n\nBody'],
    ['## Notes ###\r\nRead _this_ and __that__.\r\n\r\n+ First\r\n+ Second\r\n',
      '## Notes\n\nRead *this* and **that**.\n\n- First\n- Second'],
  ]
  for (const [source, expected] of fixtures) {
    assert.equal(loadRichMarkdown(editor, source), true, source)
    assert.equal(editor.getMarkdown(), expected, source)
  }
})

test('rich editing keeps hard breaks and literal Markdown in inline and fenced code', t => {
  const editor = createDescriptionEditor()
  t.after(() => editor.destroy())
  const code = '```md\n* item\n+ item\n_italic_\n__bold__\n## Notes ##\nBody\n```'
  const source = '_Read_  \n`__literal__`\n\n' + code
  assert.equal(loadRichMarkdown(editor, source), true)
  assert.equal(editor.getMarkdown(), '*Read*  \n`__literal__`\n\n' + code)
})

test('rich editing fences indented code without changing its contents or triggering autosave', t => {
  const editor = createDescriptionEditor({ onUpdate: () => assert.fail('Loading must not trigger autosave') })
  t.after(() => editor.destroy())
  const fixtures = [
    ['### Notes\n\n\tfirst line\n\n', '### Notes\n\n```\nfirst line\n```\n\n'],
    ['## Notes\n\tconst value = 1\n\n', '## Notes\n\n```\nconst value = 1\n```\n\n'],
    ['    _literal_\n        nested  \n\n    * item', '```\n_literal_\n    nested  \n\n* item\n```'],
    ['\tfirst\n\n## More\n\n    second', '```\nfirst\n```\n\n## More\n\n```\nsecond\n```'],
  ]
  for (const [source, expected] of fixtures) {
    assert.equal(loadRichMarkdown(editor, source), true, source)
    assert.equal(editor.getMarkdown(), expected, source)
  }
})

test('equivalent HTML cannot hide an extra newline inside the fenced code', () => {
  const editor = {
    commands: { setContent: () => true },
    getMarkdown: () => '```\n# Heading\n\n```',
  }
  assert.equal(loadRichMarkdown(editor, '    # Heading'), false)
})

test('indented code still requires source mode if fencing changes the rendering or hides other rewrites', t => {
  const editor = createDescriptionEditor({ onUpdate: () => assert.fail('Loading must not trigger autosave') })
  t.after(() => editor.destroy())
  for (const source of [
    '\tfirst\n\t```\n\tlast', // A literal fence would end the code block early.
    '    first\n\n\n',
    '    first\n\nTitle\n===',
    '    first\n\n~~~\nsecond\n~~~',
    '    first\n\n* First\n\n+ Second',
  ]) {
    assert.equal(loadRichMarkdown(editor, source), false, source)
  }
})

test('other Markdown changes still require source mode alongside an allowed heading rewrite', t => {
  const updates = []
  const editor = createDescriptionEditor({ onUpdate: ({ editor }) => updates.push(editor.getMarkdown()) })
  t.after(() => editor.destroy())
  for (const block of [
    'Text\n\n[unused]: https://example.org',
    '[Doc][id]\n\n[id]: https://example.org',
    '<!-- retain this comment -->',
    '* [x] Build\n* [ ] Ship',
    'First\\\nSecond',
    'Text\n\n\n',
    'Title\n===',
    '***',
    '1) First\n2) Second',
    'foo_bar_baz',
    '~~~\n_italic_\n~~~',
    '* First\n\n+ Second', // Replacing both markers with "-" would merge two separate lists.
  ]) {
    assert.equal(loadRichMarkdown(editor, '## Notes ##\n\n' + block), false, block)
  }
  assert.deepEqual(updates, [])
})

test('normalizing Markdown keeps blank lines, hard breaks and the final newline', () => {
  const source = 'Intro\r\n\r\n| A |\n| - |\r| B |  \r\n'
  const normalized = 'Intro\n\n| A |\n| - |\n| B |  \n'
  assert.equal(normalizeLineEndings(source), normalized)
  assert.equal(normalizeLineEndings(normalized), normalized)
})
