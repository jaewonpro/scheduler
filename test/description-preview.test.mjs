import assert from 'node:assert/strict'
import test from 'node:test'
import { descriptionPreview } from '../server/items/descriptions/preview.mjs'

const preview = markdown => descriptionPreview([{ id: 'notes', markdown }])

test('uses the last page, including an empty or formatting-only last page', () => {
  const first = { id: 'first', markdown: 'Earlier notes' }
  assert.equal(descriptionPreview([]), '')
  assert.equal(descriptionPreview([first, { id: 'second', markdown: '**Last**' }]), 'Last')
  for (const markdown of ['', ' \t\n', '---\n\n#\n\n<!-- comment -->\n\n[unused]: https://example.org']) {
    assert.equal(descriptionPreview([first, { id: 'second', markdown }]), '')
  }
})

test('renders headings, marks, lists, links, images, and code as visible text', () => {
  assert.equal(preview('# Heading\n\n- **One**\n- _Two_\n\n> [Read **more**][link] ![alt](photo.jpg)\n\n[link]: https://example.org'),
    'Heading One Two Read more alt')
  assert.equal(preview('Use `<em>&amp;</em>`\n\n```js\n**plain code**\n```'), 'Use <em>&amp;</em> **plain code**')
  assert.equal(preview('~~old~~ and \\*literal\\*'), 'old and *literal*')
})

test('tables and HTML preserve separation, escaped entities, and inline adjacency', () => {
  assert.equal(preview('| Name | Status |\n| --- | --- |\n| A | Ready |'), 'Name Status A Ready')
  assert.equal(preview('<div>R&amp;D &#x1F680; &eacute; <b>Go</b>al<br>Next</div><style>hidden</style>'), 'R&D 🚀 é Goal Next')
  assert.equal(preview('Before <span hidden>private</span> <img alt="Test &amp; run"> after.'), 'Before Test & run after.')
})

test('returns at most 80 complete grapheme clusters after collapsing whitespace', () => {
  const compound = '👩🏽‍💻'
  const combinedAccent = 'e\u0301'
  const eighty = 'a'.repeat(77) + ' ' + compound + combinedAccent
  assert.equal(preview('a'.repeat(77) + '\n  ' + compound + combinedAccent + 'x'), eighty)
  assert.equal(preview(compound.repeat(80)), compound.repeat(80))
})

test('a description exceeding the Markdown parser nesting limit can still be listed', () => {
  const text = preview('>'.repeat(5000) + 'note')
  assert.ok(text === '' || text === 'note')
})
