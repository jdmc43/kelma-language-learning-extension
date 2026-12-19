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

test('while Kelma makes subtitles, the sheet shows the step, percent and time so far, and the panel button says so', () => {
  const sheet = readFileSync(new URL('../extension/study/subtitles-sheet.js', import.meta.url), 'utf8')
  const study = readFileSync(new URL('../extension/study/study.js', import.meta.url), 'utf8')
  assert.match(sheet, /\$\('subtitle-dialog-status'\)\.textContent = `\$\{making\.message\} · \$\{parts\.join\(' · '\)\}`/)
  assert.match(sheet, /clock = setInterval\(showProgress, 1000\)/)
  assert.match(sheet, /onMaking\(null\)/)
  assert.match(study, /\$\('open-subtitles'\)\.textContent = makingSubtitles \? `Making subtitles…/)
  assert.match(study, /\$\('open-subtitles'\)\.disabled = busy && !\$\('subtitles-dialog'\)\.open && !makingSubtitles/)
})
