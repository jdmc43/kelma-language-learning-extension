const api = globalThis.browser ?? globalThis.chrome

// The languages Kelma's card maker knows, with their subtitle codes.
export const LANGUAGES = Object.freeze([
  ['English', 'en'], ['Spanish', 'es'], ['Chinese', 'zh'], ['Hindi', 'hi'], ['Arabic', 'ar'], ['French', 'fr'],
  ['Bengali', 'bn'], ['Portuguese', 'pt'], ['Russian', 'ru'], ['Japanese', 'ja'], ['German', 'de'], ['Korean', 'ko'],
  ['Turkish', 'tr'], ['Italian', 'it'], ['Vietnamese', 'vi'], ['Indonesian', 'id'], ['Urdu', 'ur'], ['Persian', 'fa'],
  ['Polish', 'pl'], ['Ukrainian', 'uk'], ['Dutch', 'nl'], ['Thai', 'th'], ['Greek', 'el'], ['Hebrew', 'he'],
  ['Romanian', 'ro'], ['Swedish', 'sv'], ['Tagalog', 'tl'], ['Tamil', 'ta'], ['Telugu', 'te'], ['Marathi', 'mr'],
  ['Malay', 'ms'], ['Hungarian', 'hu'], ['Czech', 'cs'], ['Cantonese', 'yue'], ['Swahili', 'sw'], ['Finnish', 'fi'],
  ['Danish', 'da'], ['Norwegian', 'no'], ['Latin', 'la'], ['Classical Greek', 'el']
].map(([name, code]) => Object.freeze({ name, code })))

// The dialects Kelma knows for a language (as kelma.tech's utils/dialect.js).
export const DIALECTS = Object.freeze({
  Arabic: ['Egyptian', 'Levantine', 'Gulf', 'Iraqi', 'Maghrebi', 'Tunisian', 'Moroccan', 'Sudanese'],
  German: ['Swiss German', 'Austrian German', 'Bavarian', 'Swabian', 'Low German'],
  Persian: ['Dari', 'Tajik'],
  Spanish: ['Rioplatense', 'Mexican', 'Caribbean', 'Andean'],
  Portuguese: ['Brazilian', 'European']
})
export const dialectsOf = language => DIALECTS[String(language || '').trim()] || []

const ALIASES = {
  classical: 'el', darija: 'ar', moroccan: 'ar', egyptian: 'ar', levantine: 'ar', gulf: 'ar', iw: 'he', nb: 'no', nn: 'no', fil: 'tl',
  // ISO 639-2 (Matroska, Jellyfin, Plex…)
  ger: 'de', deu: 'de', eng: 'en', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko', rus: 'ru',
  por: 'pt', ara: 'ar', dut: 'nl', nld: 'nl', pol: 'pl', tur: 'tr', swe: 'sv', nor: 'no', nob: 'no', dan: 'da', fin: 'fi', gre: 'el',
  ell: 'el', heb: 'he', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id', ukr: 'uk', cze: 'cs', ces: 'cs', hun: 'hu', rum: 'ro', ron: 'ro',
  per: 'fa', fas: 'fa', cat: 'ca', bul: 'bg', hrv: 'hr', srp: 'sr', slo: 'sk', slk: 'sk', msa: 'ms', tgl: 'tl', cmn: 'zh'
}

/** "German" → "de"; "de-AT" → "de"; "" when unknown. */
export function languageCode(name) {
  const value = String(name || '').trim().toLowerCase()
  if (!value) return ''
  if (/^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(value)) {
    const code = value.split('-')[0]
    return ALIASES[code] || code
  }
  const first = value.split(/[\s(]/)[0]
  return LANGUAGES.find(item => item.name.toLowerCase() === value)?.code || ALIASES[first] ||
    LANGUAGES.find(item => item.name.toLowerCase() === first)?.code || ''
}

const DISPLAY = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }) } catch { return null } })()

/** "de" → "German" (Kelma's name when it has one). */
export function languageName(code) {
  const clean = languageCode(code)
  if (!clean) return ''
  const known = LANGUAGES.find(item => item.code === clean && item.name !== 'Classical Greek')
  if (known) return known.name
  try { return DISPLAY?.of(clean) || '' } catch { return '' }
}

/** The language a text is written in (a code), when the browser is confident. */
export async function detectTextLanguage(text) {
  const sample = String(text || '').replace(/\s+/g, ' ').slice(0, 3000)
  if (sample.length < 20 || !api?.i18n?.detectLanguage) return ''
  try {
    const result = await api.i18n.detectLanguage(sample)
    const best = result?.languages?.[0]
    return best && (result.isReliable || best.percentage >= 70) ? languageCode(best.language) : ''
  } catch { return '' }
}

/** The learner's own language, from the browser ("English" for en-US). */
export function browserLanguage() {
  const code = languageCode(globalThis.navigator?.language || 'en')
  return languageName(code) || 'English'
}
