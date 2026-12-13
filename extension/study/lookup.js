import { languageCode, languageName } from '../lib/languages.js'
import { LOOKUP_KEY, YOMITAN_DEFAULT_URL, activeSource, createYomitan, glossChips, lookupPreference, wiktionaryLookup } from '../lib/lookup-sources.js'
import { sitePattern } from '../lib/overlay-bridge.js'
import { storeGet, storeSet } from '../lib/store.js'
import { explainWord } from '../lib/study-ai.js'

const api = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)

const access = async pattern => (await api.permissions.contains({ origins: [pattern] }).catch(() => false)) ||
  api.permissions.request({ origins: [pattern] }).catch(() => false)

// The word panel's source: Kelma, the learner's OpenRouter key (and their own
// prompt), Yomitan's dictionaries, or Wiktionary. Also the pronunciation the
// browser can give when Kelma's isn't there.
const SOURCE_NAMES = { kelma: 'Kelma', openrouter: 'Your OpenRouter key', yomitan: 'Yomitan', wiktionary: 'Wiktionary' }

export function createLookup({ kelma, study, words, openRouterSuggest, openRouter, openRouterReady = () => false, onRender = () => {} }) {
  let preference = lookupPreference(null)
  const source = () => activeSource(preference, { kelma: Boolean(kelma()), openRouter: openRouterReady() })
  const save = async patch => {
    preference = lookupPreference({ ...preference, ...patch })
    await storeSet({ [LOOKUP_KEY]: preference })
    render()
  }

  /** { chips, entries, text, source, link, empty } for a word in its line (dialect: a card's, for OpenRouter). */
  async function lookup(word, context, { dialect = '' } = {}) {
    const code = languageCode(study().from)
    const using = source()
    if (using === 'yomitan') {
      const entries = await createYomitan({ url: preference.yomitanUrl }).lookup(word)
      return { chips: glossChips(entries), entries, source: 'Your Yomitan dictionaries', empty: 'Not in your Yomitan dictionaries.' }
    }
    // Wiktionary: open, free, no AI (Wikimedia lets any page read it).
    const wiktionary = async (hint = '') => {
      const entries = await wiktionaryLookup(word, code)
      const term = entries[0]?.term || word
      const language = languageName(code) || study().from || ''
      return {
        chips: glossChips(entries), entries, source: `Wiktionary (CC BY-SA)${hint ? ` · ${hint}` : ''}`,
        link: `https://en.wiktionary.org/wiki/${encodeURIComponent(term.replace(/ /g, '_'))}${language ? `#${encodeURIComponent(language.replace(/ /g, '_'))}` : ''}`,
        empty: `Not on Wiktionary in ${language || 'this language'}.${hint ? ` ${hint}.` : ''}`
      }
    }
    if (using === 'wiktionary') return wiktionary()
    if (using === 'openrouter') {
      const { token, model } = await openRouter()
      // (Chosen, but the key is locked or there's no model: Wiktionary meanwhile.)
      if (!token || !model) return wiktionary(token ? 'add a model in Settings → Your OpenRouter key for AI meanings' : 'unlock your OpenRouter key in Settings for AI meanings')
      const { from, to } = study()
      const [chips, text] = await Promise.all([
        openRouterSuggest(word, context, dialect).catch(() => []),
        preference.prompt.trim() ? explainWord({ token, model, prompt: preference.prompt, text: word, context, from, to }) : Promise.resolve('')
      ])
      return { chips, text, source: text ? 'Your prompt on OpenRouter' : '', empty: 'No suggestions for this one.' }
    }
    const chips = await words().suggestions(word, context)
    return { chips, empty: 'No suggestions for this one.' }
  }

  // ---- The browser's own voices, for a word's pronunciation without Kelma ----
  const voiceFor = code => {
    if (!globalThis.speechSynthesis || !code) return null
    const voices = speechSynthesis.getVoices()
    return voices.find(voice => voice.lang?.toLowerCase().startsWith(`${code}-`) && voice.localService) ||
      voices.find(voice => voice.lang?.toLowerCase().split('-')[0] === code) || null
  }
  globalThis.speechSynthesis?.addEventListener?.('voiceschanged', () => {})
  function speak(text) {
    const voice = voiceFor(languageCode(study().from))
    if (!voice) throw new Error('This browser has no voice for this language.')
    speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.voice = voice
    utterance.lang = voice.lang
    utterance.rate = 0.9
    speechSynthesis.speak(utterance)
  }

  // ---- Settings ----
  function render() {
    const using = source()
    $('lookup-kelma-option').hidden = !kelma()
    for (const input of document.querySelectorAll('input[name="lookup-source"]')) input.checked = input.value === using
    $('lookup-yomitan').hidden = using !== 'yomitan'
    $('lookup-prompt').hidden = using !== 'openrouter'
    if (document.activeElement !== $('yomitan-url')) $('yomitan-url').value = preference.yomitanUrl
    if (document.activeElement !== $('lookup-prompt-text')) $('lookup-prompt-text').value = preference.prompt
    $('lookup-prompt-text').placeholder = 'e.g. Give the dictionary form of “{word}”, its meaning in this line, and one more example. Line: {line}'
    $('lookup-summary').textContent = SOURCE_NAMES[using]
    onRender()
  }
  const say = text => { $('lookup-status').textContent = text }
  for (const input of document.querySelectorAll('input[name="lookup-source"]')) {
    input.addEventListener('change', async () => {
      if (!input.checked) return
      const next = input.value
      say('')
      if (next === 'yomitan' && !(await access(sitePattern(new URL(preference.yomitanUrl).origin)))) { say('Kelma needs your permission to reach Yomitan on this computer.'); render(); return }
      await save({ source: next })
      if (next === 'yomitan') void checkYomitan()
    })
  }
  async function checkYomitan() {
    say('Checking Yomitan…')
    try {
      await createYomitan({ url: preference.yomitanUrl }).version()
      say('Yomitan answers. Tap a word to see your dictionaries.')
    } catch (err) {
      say(err.message)
    }
  }
  $('yomitan-url').addEventListener('change', async () => {
    let url = $('yomitan-url').value.trim() || YOMITAN_DEFAULT_URL
    try { url = new URL(/^[a-z]+:\/\//i.test(url) ? url : `http://${url}`).origin } catch { say('That isn’t an address.'); return }
    if (!(await access(sitePattern(url)))) { say('Kelma needs your permission to reach that address.'); return }
    await save({ yomitanUrl: url })
  })
  $('yomitan-check').addEventListener('click', async () => {
    if (!(await access(sitePattern(new URL(preference.yomitanUrl).origin)))) { say('Kelma needs your permission to reach Yomitan on this computer.'); return }
    void checkYomitan()
  })
  $('lookup-prompt-text').addEventListener('change', () => void save({ prompt: $('lookup-prompt-text').value }))

  return {
    async load() {
      preference = lookupPreference((await storeGet(LOOKUP_KEY))[LOOKUP_KEY])
      render()
    },
    render,
    source,
    lookup,
    canSpeak: () => Boolean(voiceFor(languageCode(study().from))),
    speak,
    /** The word panel's source's name (source(): 'kelma' | 'openrouter' | 'yomitan' | 'wiktionary'). */
    sourceName: () => SOURCE_NAMES[source()]
  }
}
