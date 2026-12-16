// Romanization rules for the scripts that write their sounds (romanize.mjs uses them): a word's Latin letters
// follow from its letters alone, no word list needed.
//
//   ko   Korean: the Revised Romanization (2000), with its sound changes across syllables (linking, nasalization,
//        ㄹ after ㄴ, aspiration with ㅎ): 한국어 hangugeo, 신라 silla
//   hi mr ne   Hindi, Marathi, Nepali (Devanagari): Wiktionary's transliteration (ā ī ū, ṭ ḍ ṇ, ś ṣ, ṃ for
//        anusvara, a nasal vowel with ̃ ); Hindi and Marathi drop the inherent a at a word's end and between a vowel
//        and another vowel's consonant (कमल kamal, समझना samajhnā)
//   bn   Bengali: the inherent vowel ô (dropped at a word's end), ISO-style consonants
//   ta te   Tamil, Telugu: ISO 15919 (Tamil's ḻ ḷ ṟ ṉ)
//   grc  Classical Greek: the scholarly romanization: η ē, ω ō, υ y (u in a diphthong), φ ph, χ kh, θ th, rough
//        breathing h, iota subscript i, accents kept (ἄνθρωπος ánthrōpos)
//   ja   Japanese kana (a word's reading): modified Hepburn: きゃ kya, っ doubles, ー and おう/うう a macron (ō ū),
//        ん n (n' before a vowel or y)
//   bg sr mk be kk   other Cyrillic: Bulgarian's official system (щ sht, ъ a), Serbian's own Latin alphabet,
//        Macedonian's official system, Belarusian BGN/PCGN, Kazakh BGN/PCGN
//   ka   Georgian: the national system (ejectives with ʼ)
//   hy   Armenian: Hübschmann-Meillet-style learner letters (ու u, ե ye at a word's start)

// ---------------------------------------------------------------- Korean

const KO_INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h']
const KO_MEDIAL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i']
// Finals by index (0: none): the jamo, as written at a word's end or before a consonant.
const KO_FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't']
// A final's sound carried onto a following vowel (linking): 먹어 meogeo.
const KO_FINAL_LINKED = ['', 'g', 'kk', 'ks', 'n', 'nj', 'nh', 'd', 'r', 'lg', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'b', 'ps', 's', 'ss', 'ng', 'j', 'ch', 'k', 't', 'p', 'h']

function romanizeKorean(word) {
  const syllables = []
  let out = ''
  const flush = () => {
    for (let index = 0; index < syllables.length; index++) {
      const { initial, medial, final } = syllables[index]
      const next = syllables[index + 1]
      let onset = KO_INITIAL[initial]
      const previous = syllables[index - 1]
      if (previous) {
        const before = previous.final
        // ㄴ+ㄹ, ㄹ+ㄴ, ㄹ+ㄹ: ll.
        if (initial === 5 && (before === 4 || before === 8)) onset = 'l'
        else if (initial === 2 && before === 8) onset = 'l'
        // ㅎ before ㄱ ㄷ ㅈ: their aspirated sound.
        else if (before === 27 && [0, 3, 12].includes(initial)) onset = { 0: 'k', 3: 't', 12: 'ch' }[initial]
        // ㄹ after a final that isn't ㄴ or ㄹ: n.
        else if (initial === 5 && before !== 0) onset = 'n'
      }
      let coda = KO_FINAL[final]
      if (next && final !== 0) {
        if (next.initial === 11 && final !== 21) coda = { nh: 'n', lh: 'r', h: '' }[KO_FINAL_LINKED[final]] ?? KO_FINAL_LINKED[final]
        else if ([2, 6].includes(next.initial) || (next.initial === 5 && final !== 8 && final !== 4)) {
          // Nasalization: k t p before n m (and before an r read n) become ng n m.
          coda = { k: 'ng', t: 'n', p: 'm' }[coda] || coda
        } else if (next.initial === 5 && final === 4) coda = 'l'
        else if (final === 27) coda = ''
      }
      out += onset + KO_MEDIAL[medial] + coda
    }
    syllables.length = 0
  }
  for (const char of word) {
    const code = char.codePointAt(0) - 0xac00
    if (code >= 0 && code < 11172) {
      syllables.push({ initial: Math.floor(code / 588), medial: Math.floor((code % 588) / 28), final: code % 28 })
    } else {
      flush()
      out += char
    }
  }
  flush()
  return out
}

// ---------------------------------------------------------------- Indic scripts (Devanagari, Bengali, Tamil, Telugu)

// Each script's block: consonants, independent vowels, vowel signs, and its virama, anusvara, visarga,
// candrabindu, nukta. Offsets within the block (they line up across the Brahmic blocks of Unicode).
const BRAHMIC_CONSONANTS = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'ṅ', 0x1a: 'c', 0x1b: 'ch', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'ñ',
  0x1f: 'ṭ', 0x20: 'ṭh', 0x21: 'ḍ', 0x22: 'ḍh', 0x23: 'ṇ', 0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n',
  0x29: 'ṉ', 0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm', 0x2f: 'y', 0x30: 'r', 0x31: 'ṟ', 0x32: 'l',
  0x33: 'ḷ', 0x34: 'ḻ', 0x35: 'v', 0x36: 'ś', 0x37: 'ṣ', 0x38: 's', 0x39: 'h'
}
// Devanagari's nukta letters (Persian and English sounds) and their precomposed forms.
const NUKTA = { k: 'q', kh: 'x', g: 'ġ', j: 'z', ph: 'f', ḍ: 'ṛ', ḍh: 'ṛh', y: 'ẏ' }
const DEVANAGARI_NUKTA_LETTERS = { 0x58: 'q', 0x59: 'x', 0x5a: 'ġ', 0x5b: 'z', 0x5c: 'ṛ', 0x5d: 'ṛh', 0x5e: 'f', 0x5f: 'ẏ' }
const BRAHMIC_VOWELS = {
  0x05: 'a', 0x06: 'ā', 0x07: 'i', 0x08: 'ī', 0x09: 'u', 0x0a: 'ū', 0x0b: 'r̥', 0x0c: 'l̥', 0x0e: 'e', 0x0f: 'e',
  0x10: 'ai', 0x12: 'o', 0x13: 'o', 0x14: 'au', 0x60: 'r̥̄', 0x0d: 'ê', 0x11: 'ô'
}
const BRAHMIC_SIGNS = {
  0x3e: 'ā', 0x3f: 'i', 0x40: 'ī', 0x41: 'u', 0x42: 'ū', 0x43: 'r̥', 0x44: 'r̥̄', 0x46: 'e', 0x47: 'e', 0x48: 'ai',
  0x4a: 'o', 0x4b: 'o', 0x4c: 'au', 0x45: 'ê', 0x49: 'ô', 0x62: 'l̥'
}
// Tamil and Telugu write short and long e o apart: ISO's e ē, o ō.
const SOUTH_VOWELS = { 0x0e: 'e', 0x0f: 'ē', 0x12: 'o', 0x13: 'ō' }
const SOUTH_SIGNS = { 0x46: 'e', 0x47: 'ē', 0x4a: 'o', 0x4b: 'ō' }
const SCRIPT_BASE = { hi: 0x0900, mr: 0x0900, ne: 0x0900, bn: 0x0980, ta: 0x0b80, te: 0x0c00 }

function romanizeBrahmic(word, language) {
  const base = SCRIPT_BASE[language]
  const south = language === 'ta' || language === 'te'
  const inherent = language === 'bn' ? 'o' : 'a'
  // Units: a consonant (with its vowel: inherent, a sign, or none), a vowel, or a mark.
  const units = []
  for (const char of word) {
    const offset = char.codePointAt(0) - base
    if (offset < 0 || offset > 0x7f) {
      units.push({ text: char, other: true })
      continue
    }
    const last = units[units.length - 1]
    if (BRAHMIC_CONSONANTS[offset] || (language !== 'bn' && DEVANAGARI_NUKTA_LETTERS[offset] && base === 0x0900)) {
      const consonant = BRAHMIC_CONSONANTS[offset] || DEVANAGARI_NUKTA_LETTERS[offset]
      units.push({ consonant, vowel: inherent, inherent: true })
    } else if (language === 'bn' && (offset === 0x5c || offset === 0x5d || offset === 0x5f)) {
      // Bengali's ড় ঢ় য়.
      units.push({ consonant: { 0x5c: 'ṛ', 0x5d: 'ṛh', 0x5f: 'ẏ' }[offset], vowel: inherent, inherent: true })
    } else if (offset === 0x3c && last?.consonant) {
      last.consonant = NUKTA[last.consonant] || last.consonant
    } else if (offset === 0x4d && last?.consonant) {
      last.vowel = ''
      last.inherent = false
    } else if ((BRAHMIC_SIGNS[offset] || (south && SOUTH_SIGNS[offset])) && last?.consonant) {
      last.vowel = (south && SOUTH_SIGNS[offset]) || BRAHMIC_SIGNS[offset]
      last.inherent = false
    } else if (BRAHMIC_VOWELS[offset] || (south && SOUTH_VOWELS[offset])) {
      units.push({ vowel: (south && SOUTH_VOWELS[offset]) || BRAHMIC_VOWELS[offset] })
    } else if (offset === 0x02) {
      units.push({ mark: language === 'ta' || language === 'te' ? 'ṁ' : 'ṃ' })
    } else if (offset === 0x01) {
      units.push({ mark: '\u0303' }) // candrabindu: the vowel before it nasal
    } else if (offset === 0x03) {
      units.push({ mark: 'ḥ' })
    } else if (offset === 0x70 && language === 'bn') {
      units.push({ consonant: 'r', vowel: inherent, inherent: true })
    } else if (offset === 0x71 && language === 'bn') {
      units.push({ consonant: 'r', vowel: inherent, inherent: true })
    } else if (offset === 0x4e && language === 'bn') {
      units.push({ consonant: 't', vowel: '', inherent: false }) // khanda ta
    } else {
      units.push({ text: char, other: true })
    }
  }
  // Schwa deletion: the inherent vowel isn't said at a word's end after one consonant (Hindi, Marathi, Nepali,
  // Bengali: कमल kamal; kept after a cluster: सत्य satya), nor (Hindi, Marathi) in V C a C V, read from the end
  // (समझना samajhnā, कमला kamlā).
  if (['hi', 'mr', 'ne', 'bn'].includes(language)) {
    const letters = units.filter((unit) => unit.consonant || unit.vowel !== undefined)
    const last = letters[letters.length - 1]
    const before = letters[letters.length - 2]
    if (last?.consonant && last.inherent && before && !(before.consonant && before.vowel === '')) last.vowel = ''
    if (language === 'hi' || language === 'mr') {
      for (let index = letters.length - 2; index >= 1; index--) {
        const unit = letters[index]
        const previous = letters[index - 1]
        const next = letters[index + 1]
        // Not after a cluster: a nasal (anusvara) or a consonant without its vowel before it (ज़िंदगी zindagī).
        const nasalBefore = ['ṃ', 'ṁ'].includes(units[units.indexOf(unit) - 1]?.mark)
        if (unit.consonant && unit.inherent && previous.vowel && next.consonant && next.vowel && !nasalBefore) {
          unit.vowel = ''
          index--
        }
      }
    }
  }
  // Anusvara: the nasal of the consonant after it (हिंदी hindī), ṃ before anything else (Bengali's ং: ṅ).
  const NASAL_OF = [[/^(k|g)/, 'ṅ'], [/^(c|j)/, 'ñ'], [/^(ṭ|ḍ)/, 'ṇ'], [/^(t|d|n)/, 'n'], [/^(p|b|m)/, 'm']]
  for (let index = 0; index < units.length; index++) {
    if (units[index].mark !== 'ṃ' && units[index].mark !== 'ṁ') continue
    const next = units[index + 1]?.consonant
    const nasal = language === 'bn' ? 'ṅ' : next && NASAL_OF.find(([pattern]) => pattern.test(next))?.[1]
    if (nasal) units[index].mark = nasal
  }
  let out = ''
  for (const unit of units) {
    if (unit.other) out += unit.text
    else if (unit.mark === '\u0303') out = /[aeiouāīūêô]$/.test(out) ? out + '\u0303' : out + 'ṃ'
    else if (unit.mark) out += unit.mark
    else out += (unit.consonant || '') + (unit.vowel ?? '')
  }
  // Bengali has no long vowels to tell apart: a i u, and its diphthongs oi ou.
  if (language === 'bn') out = out.replace(/ā/g, 'a').replace(/ī/g, 'i').replace(/ū/g, 'u').replace(/ai/g, 'oi').replace(/au/g, 'ou')
  return out.normalize('NFC')
}

// ---------------------------------------------------------------- Classical Greek

const GRC_LETTERS = {
  α: 'a', β: 'b', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'ē', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x',
  ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'ph', χ: 'kh', ψ: 'ps', ω: 'ō', ϝ: 'w'
}
const GRC_VOWELS = new Set([...'αεηιουω'])

function romanizeClassicalGreek(word) {
  const letters = []
  for (const char of word.normalize('NFD')) {
    if (/\p{M}/u.test(char) && letters.length) letters[letters.length - 1].marks += char
    else letters.push({ char, lower: char.toLowerCase(), marks: '' })
  }
  let out = ''
  let rough = false
  let start = true
  for (let index = 0; index < letters.length; index++) {
    const letter = letters[index]
    const latin = GRC_LETTERS[letter.lower]
    if (latin === undefined) {
      out += letter.char + letter.marks
      start = !/\p{L}/u.test(letter.char)
      continue
    }
    const next = letters[index + 1]
    let text = latin
    let marks = letter.marks
    // Diphthongs: υ is u in αυ ευ ηυ ου υι… (its breathing and accent sit on the second letter).
    if (next && next.lower === 'υ' && 'αεηο'.includes(letter.lower) && !next.marks.includes('\u0308')) {
      text = latin + 'u'
      marks += next.marks
      index++
    } else if (next && next.lower === 'ι' && 'αεου'.includes(letter.lower) && !next.marks.includes('\u0308')) {
      text = latin + 'i'
      marks += next.marks
      index++
    }
    if (marks.includes('\u0314')) rough = true // rough breathing: h before the word's first sound
    if (letter.lower === 'ρ' && start) rough = false
    let accent = ''
    if (marks.includes('\u0301')) accent = '\u0301'
    else if (marks.includes('\u0300')) accent = '\u0300'
    else if (marks.includes('\u0342')) accent = '\u0302'
    // The accent on the last vowel written; a circumflex replaces a macron (ῶ ô).
    const at = text.search(/[aeiouyēō][^aeiouyēō]*$/u)
    if (accent && at >= 0) {
      const vowel = accent === '\u0302' ? ({ ē: 'e', ō: 'o' }[text[at]] || text[at]) : text[at]
      text = text.slice(0, at) + vowel + accent + text.slice(at + 1)
    }
    if (marks.includes('\u0345')) text += 'i' // iota subscript
    // ῥ: a word's first rho is breathed (rh).
    if (letter.lower === 'ρ' && (marks.includes('\u0314') || start)) text = 'rh'
    if (start && rough && GRC_VOWELS.has(letter.lower)) {
      text = 'h' + text
      rough = false
    }
    if (letter.lower === 'γ' && next && 'γκξχ'.includes(next.lower)) text = 'n'
    out += letter.char !== letter.lower ? text[0].toUpperCase() + text.slice(1) : text
    start = false
  }
  return out.normalize('NFC')
}

// ---------------------------------------------------------------- Japanese kana

const KANA = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', さ: 'sa', し: 'shi',
  す: 'su', せ: 'se', そ: 'so', た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', な: 'na', に: 'ni', ぬ: 'nu',
  ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ま: 'ma', み: 'mi', む: 'mu', め: 'me',
  も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo', ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', ゐ: 'i',
  ゑ: 'e', を: 'o', ん: 'n', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go', ざ: 'za', じ: 'ji', ず: 'zu',
  ぜ: 'ze', ぞ: 'zo', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be',
  ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po', ゔ: 'vu', ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o'
}
const SMALL_Y = { ゃ: 'ya', ゅ: 'yu', ょ: 'yo' }
const MACRON = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' }

/** Katakana as hiragana (the same sounds), so one table reads both. */
const toHiragana = (text) => text.replace(/[\u30a1-\u30f6]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60))

// Particles said otherwise than written, as words of their own (Hepburn writes them as said): は wa, へ e; and in
// the greetings that end with one.
const PARTICLES = { は: 'wa', へ: 'e', こんにちは: 'konnichiwa', こんばんは: 'konbanwa' }

export function romanizeKana(word) {
  if (PARTICLES[word]) return PARTICLES[word]
  const text = toHiragana(word)
  let out = ''
  let double = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    const next = text[index + 1]
    if (char === 'っ') {
      double = true
      continue
    }
    if (char === 'ー') {
      out = out.replace(/[aeiou]$/, (vowel) => MACRON[vowel])
      continue
    }
    let syllable = KANA[char]
    if (syllable === undefined) {
      out += char
      double = false
      continue
    }
    if (next && SMALL_Y[next] && /i$/.test(syllable) && syllable.length > 1) {
      // きゃ kya, しゃ sha, ちゃ cha, じゃ ja.
      const stem = syllable.slice(0, -1)
      syllable = (/(sh|ch|j)$/.test(stem) ? stem : stem + 'y') + SMALL_Y[next].slice(1)
      index++
    } else if (next && 'ぁぃぅぇぉ'.includes(next)) {
      // ファ fa, ティ ti, チェ che, ヴァ va, ウェ we: the small vowel replaces the syllable's.
      syllable = (char === 'う' ? 'w' : syllable.replace(/[aiueo]$/, '')) + KANA[next]
      index++
    }
    if (double) {
      syllable = (syllable.startsWith('ch') ? 't' : syllable[0]) + syllable
      double = false
    }
    if (char === 'ん' && next && (/[あいうえおやゆよ]/.test(toHiragana(next)))) syllable = "n'"
    // Long vowels: おう and おお ō, うう ū (a word's kana as written: とうきょう tōkyō).
    if ((char === 'う' && /[ou]$/.test(out)) || (char === 'お' && /o$/.test(out))) {
      out = out.slice(0, -1) + MACRON[out.slice(-1)]
      continue
    }
    out += syllable
  }
  return out
}

// ---------------------------------------------------------------- other Cyrillic, Georgian, Armenian

const CYRILLIC_COMMON = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', ю: 'yu', я: 'ya'
}
const CYRILLIC = {
  bg: { ...CYRILLIC_COMMON, х: 'h', щ: 'sht', ъ: 'a', ь: 'y', ѝ: 'i' },
  sr: { ...CYRILLIC_COMMON, ђ: 'đ', ж: 'ž', ј: 'j', љ: 'lj', њ: 'nj', ћ: 'ć', х: 'h', ц: 'c', ч: 'č', џ: 'dž', ш: 'š' },
  mk: { ...CYRILLIC_COMMON, ѓ: 'gj', ѕ: 'dz', ј: 'j', љ: 'lj', њ: 'nj', ќ: 'kj', х: 'h', ц: 'c', џ: 'dž', ж: 'zh' },
  be: { ...CYRILLIC_COMMON, г: 'h', ґ: 'g', ё: 'yo', і: 'i', ў: 'w', ы: 'y', ь: 'ʹ', э: 'e', '\'': '', 'ʼ': '' },
  kk: {
    ...CYRILLIC_COMMON, ә: 'ä', ғ: 'gh', қ: 'q', ң: 'ng', ө: 'ö', ұ: 'ū', ү: 'ü', һ: 'h', і: 'i', ы: 'y', ё: 'yo',
    щ: 'shch', ъ: 'ʺ', ь: 'ʹ', э: 'e'
  }
}
const GEORGIAN = {
  ა: 'a', ბ: 'b', გ: 'g', დ: 'd', ე: 'e', ვ: 'v', ზ: 'z', თ: 't', ი: 'i', კ: 'kʼ', ლ: 'l', მ: 'm', ნ: 'n', ო: 'o',
  პ: 'pʼ', ჟ: 'zh', რ: 'r', ს: 's', ტ: 'tʼ', უ: 'u', ფ: 'p', ქ: 'k', ღ: 'gh', ყ: 'qʼ', შ: 'sh', ჩ: 'ch', ც: 'ts',
  ძ: 'dz', წ: 'tsʼ', ჭ: 'chʼ', ხ: 'kh', ჯ: 'j', ჰ: 'h'
}
const ARMENIAN = {
  ա: 'a', բ: 'b', գ: 'g', դ: 'd', ե: 'e', զ: 'z', է: 'ē', ը: 'ə', թ: 'tʻ', ժ: 'zh', ի: 'i', լ: 'l', խ: 'kh', ծ: 'ts',
  կ: 'k', հ: 'h', ձ: 'dz', ղ: 'gh', ճ: 'ch', մ: 'm', յ: 'y', ն: 'n', շ: 'sh', ո: 'o', չ: 'chʻ', պ: 'p', ջ: 'j',
  ռ: 'ṙ', ս: 's', վ: 'v', տ: 't', ր: 'r', ց: 'tsʻ', փ: 'pʻ', ք: 'kʻ', օ: 'ō', ֆ: 'f', և: 'ev'
}

function byTable(word, table, { initialE = false } = {}) {
  let out = ''
  let start = true
  const chars = [...word]
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index]
    const lower = char.toLowerCase()
    let latin = table[lower]
    if (latin === undefined) {
      out += char
      start = !/\p{L}/u.test(char)
      continue
    }
    // Armenian: ու u; ե ye at a word's start.
    if (table === ARMENIAN && lower === 'ո' && chars[index + 1]?.toLowerCase() === 'ւ') {
      latin = 'u'
      index++
    } else if (initialE && lower === 'ե' && start) latin = 'ye'
    out += char !== lower && latin ? latin[0].toUpperCase() + latin.slice(1) : latin
    start = false
  }
  return out
}

/** A word in one of these scripts in Latin letters; undefined: not one of their languages. */
export function romanizeScript(word, language) {
  switch (language) {
    case 'ko': return romanizeKorean(word)
    case 'hi': case 'mr': case 'ne': case 'bn': case 'ta': case 'te': return romanizeBrahmic(word, language)
    case 'grc': return romanizeClassicalGreek(word)
    case 'ja': return romanizeKana(word)
    case 'bg': case 'sr': case 'mk': case 'be': case 'kk': return byTable(word, CYRILLIC[language])
    case 'ka': return byTable(word, GEORGIAN)
    case 'hy': return byTable(word, ARMENIAN, { initialE: true })
    default: return undefined
  }
}

export const SCRIPT_LANGUAGES = Object.freeze(['ko', 'hi', 'mr', 'ne', 'bn', 'ta', 'te', 'grc', 'ja', 'bg', 'sr', 'mk', 'be', 'kk', 'ka', 'hy'])
