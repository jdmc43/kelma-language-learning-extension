// The languages with a lexicon net: Kelma's names (and dialects) → lexicon codes, and where a
// net is downloaded: servers from the lexicon's GitHub release, browsers from jsDelivr (the
// release's nets, committed on the lexicon's nets branch and tagged nets-<version>; CORS open).

export const LEXICON_LANGUAGES = Object.freeze([
  { code: 'en', kelma: 'English' }, { code: 'es', kelma: 'Spanish' }, { code: 'fr', kelma: 'French' },
  { code: 'pt', kelma: 'Portuguese' }, { code: 'it', kelma: 'Italian' }, { code: 'de', kelma: 'German' },
  { code: 'nl', kelma: 'Dutch' }, { code: 'sv', kelma: 'Swedish' }, { code: 'da', kelma: 'Danish' },
  { code: 'nb', kelma: 'Norwegian' }, { code: 'ro', kelma: 'Romanian' }, { code: 'ru', kelma: 'Russian' },
  { code: 'uk', kelma: 'Ukrainian' }, { code: 'pl', kelma: 'Polish' }, { code: 'cs', kelma: 'Czech' },
  { code: 'el', kelma: 'Greek' }, { code: 'ar', kelma: 'Arabic' },
  { code: 'ary', kelma: 'Arabic', dialect: 'Moroccan', base: 'ar' },
  { code: 'zh', kelma: 'Chinese' }, { code: 'yue', kelma: 'Cantonese' }, { code: 'ja', kelma: 'Japanese' },
  { code: 'he', kelma: 'Hebrew' }, { code: 'fa', kelma: 'Persian' }, { code: 'ur', kelma: 'Urdu' },
  { code: 'th', kelma: 'Thai' }
])

const clean = (value) => String(value || '').trim().toLowerCase()

/**
 * The lexicon code for a Kelma language ("German", "Spanish (Mexico)", "Arabic" with the dialect
 * "Moroccan", "Darija", or a code: "de"), or '' when there is no net for it yet.
 */
export function lexiconCode(language, dialect = '') {
  const name = clean(language)
  const variety = clean(dialect)
  if (/^(darija|ary|moroccan( arabic| darija)?)$/.test(name) || ((name.startsWith('arabic') || name === 'ar') && /moroccan|darija|maghrebi/.test(variety))) return 'ary'
  if (LEXICON_LANGUAGES.some((entry) => entry.code === name)) return name
  const found = LEXICON_LANGUAGES.find((entry) => !entry.dialect && name.startsWith(clean(entry.kelma)))
  return found?.code || ''
}

/** A dialect's base language's code ('' for a language of its own). */
export const lexiconBase = (code) => LEXICON_LANGUAGES.find((entry) => entry.code === code)?.base || ''

export const LEXICON_CDN = 'https://cdn.jsdelivr.net/gh/jdmc43/kelma-lexicon'
export const LEXICON_RELEASES = 'https://github.com/jdmc43/kelma-lexicon/releases/download'
/** The lexicon version these rules were tested with (apps may pin another). */
export const LEXICON_VERSION = 'v2026.12.14-6'

/** A net for browsers (jsDelivr). */
export const netUrl = (code, version = LEXICON_VERSION, cdn = LEXICON_CDN) => `${cdn}@nets-${version}/${code}.json.gz`
/** A net for servers (the GitHub release's asset). */
export const releaseNetUrl = (code, version = LEXICON_VERSION, base = LEXICON_RELEASES) => `${base}/${version}/${code}.json.gz`
