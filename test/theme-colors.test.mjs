import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function declarations(file) {
  const css = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const variables = css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)
  return new Map(Array.from(variables, ([, name, value]) => [name, value.trim()]))
}

const theme = declarations('../src/theme.css')

function color(name, mode, seen = new Set()) {
  assert.ok(theme.has(name) && !seen.has(name), 'Missing or circular color ' + name)
  seen.add(name)
  const value = theme.get(name)
  const pair = value.match(/^light-dark\(\s*([^,]+),\s*(.+)\)$/)
  const selected = pair ? pair[mode + 1].trim() : value
  const alias = selected.match(/^var\((--[\w-]+)\)$/)
  if (alias) return color(alias[1], mode, seen)
  assert.match(selected, /^#(?:[\da-f]{3}|[\da-f]{6})$/i, name)
  const hex = selected.slice(1).toLowerCase()
  return hex.length === 3 ? hex.replace(/./g, '$&$&') : hex
}

function luminance(hex) {
  const [r, g, b] = hex.match(/../g).map(byte => {
    const c = parseInt(byte, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

for (const [mode, scheme] of ['light', 'dark'].entries()) {
  test(scheme + ' theme distinguishes today from ordinary and active surfaces', () => {
    const today = color('--bg-today', mode)
    assert.notEqual(today, color('--bg-surface', mode))
    assert.notEqual(today, color('--bg-active', mode))
  })

  test(scheme + ' theme maintains a text contrast ratio of at least 4.5:1', () => {
    for (const [text, background] of [
      ['--text-today', '--bg-today'],
      ['--text-primary', '--bg-surface'],
      ['--text-on-brand', '--bg-brand'],
      ['--text-action', '--bg-active'],
      ['--text-muted', '--bg-card'],
      ['--text-on-danger', '--bg-danger'],
      ['--text-toast', '--bg-toast'],
    ]) {
      const a = luminance(color(text, mode))
      const b = luminance(color(background, mode))
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      assert.ok(ratio >= 4.5, text + ' on ' + background + ' has contrast ' + ratio)
    }
  })
}

test('EventCalendar uses the theme background for today', () => {
  const app = declarations('../src/app.css')
  assert.equal(app.get('--ec-today-bg-color'), 'var(--bg-today)')
})
