import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

// The mechanical design tells in DESIGN-TELLS.md, in the extension's own pages and styles (not vendor/).
const dir = new URL('../extension/', import.meta.url)
const files = readdirSync(dir).filter((name) => /\.(css|html)$/.test(name))

test('the extension pages avoid the mechanical design tells', () => {
  assert.ok(files.includes('panel.css') && files.includes('panel.html'))
  for (const name of files) {
    const source = readFileSync(new URL(name, dir), 'utf8')
    const lines = source.split('\n')
    assert.equal(lines.some((line) => /text-transform:\s*uppercase/.test(line) && !/first-letter/.test(line)), false, `${name}: uppercase label`)
    assert.doesNotMatch(source, /cubic-bezier\(\s*\.?[0-9.]+,\s*1\.[1-9]/, `${name}: overshoot easing`)
    assert.doesNotMatch(source, /backdrop-filter/, `${name}: glass blur`)
    assert.doesNotMatch(source, /marquee|ticker|word-strip/i, `${name}: auto-scrolling strip`)
    assert.doesNotMatch(source, /ledBreath|class="[^"]*\bled\b/, `${name}: LED dot`)
    assert.doesNotMatch(source, /✨|✦/, `${name}: sparkle`)
    assert.doesNotMatch(source, /@font-face|Lexend|Atkinson|Space Grotesk|Plus Jakarta|Manrope|['"]Inter['"]/, `${name}: trendy web font`)
  }
})

test('a streak flame is grey until today is met, and only then takes its colour', () => {
  const css = readFileSync(new URL('../extension/panel.css', import.meta.url), 'utf8')
  assert.match(css, /\.flame \.ico \{[^}]*color: var\(--muted\)/)
  assert.match(css, /\.flame\[data-state='lit'\] \.ico \{ color: var\(--c\); opacity: 1; \}/)
  assert.doesNotMatch(css, /\.flame\[data-state='risk'\]/, 'a flame waiting on today is not tinted')
})
