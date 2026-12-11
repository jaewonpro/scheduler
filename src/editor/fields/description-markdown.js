import { Editor } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import { StarterKit } from '@tiptap/starter-kit'
import { Marked } from 'marked'
import { normalizeLineEndings } from '../../../shared/line-endings.mjs'

// Tiptap registers its own tokenizers on the global Marked instance.
const verifier = new Marked()
const sourceOnly = new Set(['html', 'def', 'table', 'image', 'checkbox'])

function needsSource(tokens) {
  let unsupported = false
  verifier.walkTokens(tokens, token => {
    if (sourceOnly.has(token.type) || token.task) unsupported = true
  })
  return unsupported
}

function matchesWithCodeFences(source, output, before, after) {
  // Only replace blocks identified by the lexer, never indentation in prose or lists.
  if (before.map(token => token.raw).join('') !== source) return false
  // HTML alone can't distinguish code with and without a final newline.
  const original = before.filter(token => token.type === 'code')
  const written = after.filter(token => token.type === 'code')
  if (original.length !== written.length || original.some((token, i) => token.text !== written[i].text)) return false

  const fenced = before.map(token => {
    if (token.codeBlockStyle !== 'indented') return token.raw
    // Marked includes following blank lines in raw but excludes them from the code.
    const trailing = token.raw.split('\n').slice(token.text.split('\n').length)
    return ['```', token.text, '```', ...trailing].join('\n')
  }).join('')
  return onlyFormattingChanges(fenced, output)
}

function onlyFormattingChanges(source, output) {
  if (source.endsWith('\n') && !source.endsWith('\n\n') && !output.endsWith('\n')) {
    source = source.slice(0, -1)
  }
  const before = source.split('\n')
  const after = output.split('\n')
  let next = 0
  for (const [i, line] of before.entries()) {
    const written = after[next++]
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)
    if (line !== written) {
      const text = heading
        ? line.replace(/(\S)[ \t]+#+[ \t]*$/, '$1')
        : line.replace(/^([ \t]*)[+*](?=[ \t])/, '$1-')
      if (text.length !== written?.length) return false
      // Allow emphasis delimiters to change without replacing literal underscores.
      for (let j = 0; j < text.length; j++) {
        if (text[j] !== written[j] && !(text[j] === '_' && written[j] === '*')) return false
      }
    }
    if (heading && before[i + 1] && after[next] === '') next++
  }
  return next === after.length
}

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
    const markdown = normalizeLineEndings(source)
    // Definitions and comments can disappear without changing the rendered text.
    const tokens = /[<\[|]/.test(markdown) ? verifier.lexer(markdown) : null
    if (tokens && needsSource(tokens)) return false
    if (!editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false })) return false
    const output = normalizeLineEndings(editor.getMarkdown())
    if (markdown === output) return true
    const before = tokens ?? verifier.lexer(markdown)
    const after = verifier.lexer(output)
    const allowed = before.some(token => token.codeBlockStyle === 'indented')
      ? matchesWithCodeFences(markdown, output, before, after)
      : onlyFormattingChanges(markdown, output)
    // Even a change in bullet marker can merge two lists. Compare HTML as strings only.
    return allowed && verifier.parser(before) === verifier.parser(after)
  } catch {
    return false
  }
}
