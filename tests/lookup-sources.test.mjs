import assert from 'node:assert/strict'
import test from 'node:test'
import { activeSource, definitionLines, glossChips, lookupPreference, structuredText, wiktionaryEntries, wiktionaryLookup, yomitanEntries } from '../extension/lib/lookup-sources.js'

test('the source in use: the chosen one when it works, else Kelma or OpenRouter', () => {
  assert.equal(activeSource(lookupPreference({}), { kelma: true }), 'kelma')
  assert.equal(activeSource(lookupPreference({}), { kelma: false }), 'wiktionary')
  assert.equal(activeSource(lookupPreference({ source: 'kelma' }), { kelma: false, openRouter: true }), 'openrouter')
  assert.equal(activeSource(lookupPreference({ source: 'yomitan' }), { kelma: true }), 'yomitan')
  assert.equal(lookupPreference({ source: 'nope' }).source, '')
  assert.equal(lookupPreference({}).yomitanUrl, 'http://127.0.0.1:19633')
})

test('Yomitan’s structured content as lines: lists, line breaks, no furigana or pictures', () => {
  const content = [{ tag: 'ul', content: [
    { tag: 'li', content: ['to ', { tag: 'span', content: 'understand' }] },
    { tag: 'li', content: [{ tag: 'ruby', content: ['分', { tag: 'rt', content: 'わ' }] }, 'かる; to know', { tag: 'img', path: 'x.png' }] }
  ] }, { tag: 'div', content: ['line one', { tag: 'br' }, 'line two'] }]
  assert.equal(structuredText(content).replace(/\n+/g, '|'), '|• to understand|• 分かる; to know|line one|line two|')
  assert.deepEqual(definitionLines(['plain gloss', { type: 'text', text: 'text gloss' }, { type: 'structured-content', content }, { type: 'image' }]),
    ['plain gloss', 'text gloss', '• to understand', '• 分かる; to know', 'line one', 'line two'])
})

test('Yomitan’s entries: one per headword, senses by dictionary, the best rank-based frequency, pitch', () => {
  const answer = { index: 0, dictionaryEntries: [
    { headwords: [{ term: '分かる', reading: 'わかる', wordClasses: ['v5'] }], definitions: [{ dictionary: 'Jitendex', entries: ['to understand; to comprehend', 'to know'] }],
      frequencies: [{ frequencyMode: 'rank-based', frequency: 465 }, { frequencyMode: 'rank-based', frequency: 85 }, { frequencyMode: 'occurrence-based', frequency: 3 }],
      pronunciations: [{ pronunciations: [{ type: 'pitch-accent', positions: 2 }] }] },
    { headwords: [{ term: '分かる', reading: 'わかる' }], definitions: [{ dictionaryAlias: 'JMdict', entries: [{ type: 'text', text: 'to be found out' }] }], frequencies: [], pronunciations: [] },
    { headwords: [{ term: '分', reading: 'ぶん' }], definitions: [], frequencies: [] }
  ] }
  const entries = yomitanEntries(answer)
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0], {
    term: '分かる', reading: 'わかる', frequency: 85, pitch: [2], tags: ['v5'],
    senses: [{ dictionary: 'Jitendex', glosses: ['to understand; to comprehend', 'to know'] }, { dictionary: 'JMdict', glosses: ['to be found out'] }]
  })
  assert.deepEqual(glossChips(entries), ['to understand', 'to be found out'])
})

test('Wiktionary: the language’s entries; a lower-case miss tries the capitalized title', async () => {
  const answer = { de: [{ partOfSpeech: 'Noun', definitions: [{ definition: '<a href="/wiki/house">house</a>, building' }, { definition: '' }] }], en: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'x' }] }] }
  assert.deepEqual(wiktionaryEntries(answer, 'de', 'Haus'), [{ term: 'Haus', reading: '', senses: [{ dictionary: 'Wiktionary · Noun', glosses: ['house, building'] }], frequency: null, pitch: [], tags: [] }])
  const asked = []
  const fetcher = async url => {
    asked.push(decodeURIComponent(url.split('/').pop()))
    if (url.endsWith('/haus')) return { ok: true, status: 200, json: async () => ({ en: [] }) }
    if (url.endsWith('/Haus')) return { ok: true, status: 200, json: async () => answer }
    return { ok: false, status: 404 }
  }
  const entries = await wiktionaryLookup('haus', 'de', fetcher)
  assert.deepEqual(asked, ['haus', 'Haus'])
  assert.equal(entries[0].senses[0].glosses[0], 'house, building')
})

test('Wiktionary: a form’s headword is looked up too', async () => {
  const { formOf, wiktionaryLookup } = await import('../extension/lib/lookup-sources.js')
  assert.equal(formOf('dative singular of Haus'), 'Haus')
  assert.equal(formOf('first-person singular present indicative of gehen'), 'gehen')
  assert.equal(formOf('house, building'), '')
  const pages = {
    Hause: { de: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'dative singular of <a>Haus</a>' }] }] },
    Haus: { de: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'house' }] }] }
  }
  const fetcher = async url => {
    const page = pages[decodeURIComponent(url.split('/').pop())]
    return page ? { ok: true, status: 200, json: async () => page } : { ok: false, status: 404 }
  }
  const entries = await wiktionaryLookup('Hause', 'de', fetcher)
  assert.deepEqual(entries.map(entry => [entry.term, entry.senses[0].glosses[0]]), [['Hause', 'dative singular of Haus'], ['Haus', 'house']])
})

test('Arabic: the forms a dictionary may have; Wiktionary is the open default', async () => {
  const { activeSource, lookupForms, lookupPreference, wiktionaryLookup } = await import('../extension/lib/lookup-sources.js')
  assert.equal(activeSource(lookupPreference({}), {}), 'wiktionary')
  assert.equal(activeSource(lookupPreference({}), { openRouter: true }), 'openrouter')
  assert.equal(activeSource(lookupPreference({ source: 'kelma' }), {}), 'wiktionary')
  const forms = lookupForms('وقلبكِ', 'ar')
  assert.equal(forms[0], 'وقلبكِ')
  assert.ok(forms.includes('قلبك') && forms.includes('قلب'))
  assert.ok(lookupForms('ساعتك', 'ar').includes('ساعة'))
  assert.deepEqual(lookupForms('Haus', 'de'), ['Haus'])
  const asked = []
  const fetcher = async url => {
    const title = decodeURIComponent(url.split('/').pop())
    asked.push(title)
    return title === 'قلب' ? { ok: true, status: 200, json: async () => ({ ar: [{ partOfSpeech: 'Noun', definitions: [{ definition: '<a>heart</a>' }] }] }) } : { ok: false, status: 404 }
  }
  const entries = await wiktionaryLookup('قلبك', 'ar', fetcher)
  assert.equal(entries[0].senses[0].glosses[0], 'heart')
  assert.equal(asked.at(-1), 'قلب')
})

test('chips: real meanings before a form’s pointer', async () => {
  const { glossChips } = await import('../extension/lib/lookup-sources.js')
  const entries = [
    { term: 'بحر', senses: [{ dictionary: 'Wiktionary · Noun', glosses: ['verbal noun of بَحَرَ (baḥara)', 'sea', 'large river'] }] },
    { term: 'بحر', senses: [{ dictionary: 'Wiktionary · Verb', glosses: ['to travel by sea, to make a voyage'] }] },
    { term: 'بحر', senses: [{ dictionary: 'Wiktionary · Noun', glosses: ['verbal noun of بَحِرَ (baḥira)'] }] }
  ]
  assert.deepEqual(glossChips(entries), ['sea', 'to travel by sea, to make a voyage'])
  assert.deepEqual(glossChips([{ senses: [{ glosses: ['dative singular of Haus'] }] }]), ['dative singular of Haus'])
})
