import { marked } from 'marked'
import { parseFragment } from 'parse5'

const blocks = new Set('address article aside blockquote br dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table td th tr ul'.split(' '))
const hidden = new Set(['head', 'noscript', 'script', 'style', 'template', 'title'])
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const previewLength = 80

function visibleText(fragment) {
  const pieces = []
  const pending = [fragment]
  while (pending.length) {
    const node = pending.pop()
    if (node === ' ' || node.nodeName === '#text') {
      pieces.push(node === ' ' ? node : node.value)
      continue
    }
    if (hidden.has(node.tagName) || node.attrs?.some(attr => attr.name === 'hidden')) continue
    if (node.tagName === 'img') pieces.push(node.attrs.find(attr => attr.name === 'alt')?.value ?? '')
    if (blocks.has(node.tagName)) {
      pieces.push(' ')
      pending.push(' ')
    }
    for (let i = (node.childNodes?.length ?? 0) - 1; i >= 0; i--) pending.push(node.childNodes[i])
  }
  return pieces.join('').replace(/\s+/gu, ' ').trim()
}

export function descriptionPreview(descriptionPages) {
  const markdown = descriptionPages?.at(-1)?.markdown
  if (typeof markdown !== 'string' || !markdown.trim()) return ''
  let html
  try {
    html = marked.parse(markdown, { async: false })
  } catch (error) {
    // Deeply nested Markdown can exhaust the parser stack. Other items can still be listed.
    if (error instanceof RangeError) return ''
    throw error
  }
  const text = visibleText(parseFragment(html))
  if (text.length <= previewLength) return text
  let count = 0
  for (const { index } of graphemes.segment(text)) {
    if (count++ === previewLength) return text.slice(0, index)
  }
  return text
}
