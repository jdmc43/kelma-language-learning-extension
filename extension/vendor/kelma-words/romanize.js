// Romanization: a word written in a non-Latin script, in Latin letters, by fixed rules (no model: offline,
// free, the same in every app):
//
//   ru   Russian: BGN/PCGN (ж zh, х kh, ц ts, ч ch, ш sh, щ shch, ы y, ь ʹ, ъ ʺ, й y, ё yo, ю yu, я ya; е ye
//        at a word's start and after a vowel, ь or ъ); its stress marks kept (чита́ю chitáyu)
//   uk   Ukrainian: the national system (2010): г h, ґ g, и y, і i, х kh; є ї й ю я are ye yi y yu ya at a
//        word's start, ie i i iu ia after it; зг zgh; ь and the apostrophe aren't written; stress kept
//   el   Greek: ELOT 743 (η i, υ y, ου ou, αυ ευ ηυ av ev iv, or af ef if before a voiceless sound and at
//        the end; μπ ντ γκ b d g at a word's start, mp nt nk inside; γγ ng, γξ nx, γχ nch; θ th, χ ch, ψ ps);
//        its accents kept (καλημέρα kaliméra)
//   ar   Arabic: from its vowels (the marks): ALA-LC's letters (th kh dh sh gh; ḥ ṣ ḍ ṭ ẓ; ʿ ʾ), ā ī ū, the
//        article al- (its sun letters assimilated: ash-shams), tāʾ marbūṭa (madrasa, madrasatun), tanwīn
//        (kitābun, kitāban); a word written without marks has none (its vowels aren't known)
//   ary  Darija: the Darija chat alphabet the Darija Open Dataset writes (3 ع, 7 ح, 9 ق, 2 ء; ch kh gh; the
//        article assimilated: ddar), from the Arabic script as written (its marks when it has them; ا و ي as
//        a, ou or w, i or y between letters)
//
//   romanize('чита́ю', 'ru') → 'chitáyu'      romanize('كِتَابٌ', 'ar') → 'kitābun'      romanize('كتاب', 'ar') → null

import { romanizeScript, SCRIPT_LANGUAGES } from './romanize-scripts.js'

export const ROMANIZED_LANGUAGES = Object.freeze(['ru', 'uk', 'el', 'ar', 'ary'])
/** Every language a word can be romanized in by rules (romanize-scripts.mjs adds Korean, the Indic scripts…). */
export const RULE_LANGUAGES = Object.freeze([...ROMANIZED_LANGUAGES, ...SCRIPT_LANGUAGES])

const ACUTE = '\u0301'
const NOT_LATIN = /(?=\p{L})[^\u0000-\u02FF\u1E00-\u1EFF\u2C60-\u2C7F\uA720-\uA7FF]/u
const LATIN_VOWEL = /[aeiouyāīū]/i

/** A word's romanization in a language (its lexicon code), or null (a language not romanized, no vowels known). */
export function romanize(text, language) {
  const word = String(text ?? '').normalize('NFC')
  if (!word) return null
  switch (language) {
    case 'ru': return romanizeCyrillic(word, russian)
    case 'uk': return romanizeCyrillic(word, ukrainian)
    case 'el': return romanizeGreek(word)
    case 'ar': return romanizeArabic(word, false)
    case 'ary': return romanizeArabic(word, true)
    default: {
      const out = romanizeScript(word, language)
      // Letters the rules can't read (Japanese kanji: their reading is a word list's): none. Latin: the blocks of
      // Latin letters and of the modifier letters the systems use (ʼ ʹ ʻ).
      return out === undefined || NOT_LATIN.test(out) ? null : out.normalize('NFC') || null
    }
  }
}

// ---------------------------------------------------------------- Cyrillic

const CYRILLIC_VOWELS = 'аеёиоуыэюяєіїАЕЁИОУЫЭЮЯЄІЇ'
const RU = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: 'ʺ', ы: 'y', ь: 'ʹ', э: 'e', ю: 'yu', я: 'ya',
  // The old orthography's letters (dated forms: читаетъ, лѣсъ).
  ѣ: 'ě', і: 'i', ѳ: 'f', ѵ: 'i', ѝ: 'i', ѕ: 'z'
}
const UK = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'y', і: 'i', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ь: '', "'": '', 'ʼ': '', '’': '',
  // Russian letters in a Ukrainian word (a loan as written): read as Russian.
  ъ: '', ы: 'y', э: 'e', ё: 'yo'
}
// At a word's start, and after it.
const UK_IOTATED = { є: ['ye', 'ie'], ї: ['yi', 'i'], й: ['y', 'i'], ю: ['yu', 'iu'], я: ['ya', 'ia'] }

function russian(lower, previous) {
  if (lower === 'е' && (!previous || CYRILLIC_VOWELS.includes(previous) || 'ъьЪЬ'.includes(previous))) return 'ye'
  return RU[lower]
}

function ukrainian(lower, previous, start) {
  if (UK_IOTATED[lower]) return UK_IOTATED[lower][start ? 0 : 1]
  if (lower === 'г' && previous && previous.toLowerCase() === 'з') return 'gh'
  return UK[lower]
}

function romanizeCyrillic(word, letterOf) {
  let out = ''
  let previous = ''
  let start = true
  for (const char of word) {
    if (char === ACUTE) {
      out = withAcute(out)
      continue
    }
    const lower = char.toLowerCase()
    const latin = letterOf(lower, previous, start)
    if (latin === undefined) {
      out += char
      start = !/\p{L}/u.test(char)
      previous = start ? '' : char
      continue
    }
    out += char !== lower ? capitalised(latin, word) : latin
    previous = char
    start = false
  }
  return out.normalize('NFC')
}

function capitalised(latin, word) {
  if (!latin) return latin
  // A word in capitals (ЖУК) in capitals; else only the first letter (Жук: Zhuk).
  return word === word.toUpperCase() && word !== word.toLowerCase() ? latin.toUpperCase() : latin[0].toUpperCase() + latin.slice(1)
}

/** The acute on the last vowel written (а́ → á, я́ → yá). */
function withAcute(out) {
  for (let index = out.length - 1; index >= 0; index--) {
    if (LATIN_VOWEL.test(out[index])) return out.slice(0, index + 1) + ACUTE + out.slice(index + 1)
  }
  return out
}

// ---------------------------------------------------------------- Greek

const GREEK = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x',
  ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o'
}
const GREEK_VOICELESS = new Set(['θ', 'κ', 'ξ', 'π', 'σ', 'ς', 'τ', 'φ', 'χ', 'ψ'])

function romanizeGreek(word) {
  // Letters with their marks (NFD: ά is α and its accent; ϊ is ι and its diaeresis).
  const letters = []
  for (const char of word.normalize('NFD')) {
    if (/\p{M}/u.test(char) && letters.length) letters[letters.length - 1].marks += char
    else letters.push({ char, lower: char.toLowerCase(), marks: '' })
  }
  let out = ''
  let wordStart = true
  for (let index = 0; index < letters.length; index++) {
    const { char, lower, marks } = letters[index]
    const next = letters[index + 1]
    const after = letters[index + 2]
    const upper = char !== lower
    const accented = marks.includes(ACUTE) || marks.includes('\u0342')
    let latin
    let consumed = 1
    let accentOn = accented
    if (GREEK[lower] === undefined) {
      out += char + marks
      wordStart = !/\p{L}/u.test(char)
      continue
    }
    const nextLower = next?.lower
    const nextDiaeresis = next?.marks.includes('\u0308')
    if (lower === 'ο' && nextLower === 'υ' && !nextDiaeresis) {
      latin = 'ou'
      consumed = 2
      accentOn = accented || next.marks.includes(ACUTE)
    } else if ('αεη'.includes(lower) && nextLower === 'υ' && !nextDiaeresis) {
      const voiceless = !after || !GREEK[after.lower] || GREEK_VOICELESS.has(after.lower)
      latin = GREEK[lower] + (voiceless ? 'f' : 'v')
      consumed = 2
      accentOn = accented || next.marks.includes(ACUTE)
    } else if (lower === 'μ' && nextLower === 'π') {
      latin = wordStart ? 'b' : 'mp'
      consumed = 2
    } else if (lower === 'ν' && nextLower === 'τ') {
      latin = wordStart ? 'd' : 'nt'
      consumed = 2
    } else if (lower === 'γ' && nextLower === 'κ') {
      latin = wordStart ? 'g' : 'nk'
      consumed = 2
    } else if (lower === 'γ' && nextLower === 'γ') {
      latin = 'ng'
      consumed = 2
    } else if (lower === 'γ' && (nextLower === 'ξ' || nextLower === 'χ')) {
      latin = 'n'
    } else {
      latin = GREEK[lower]
    }
    if (accentOn) latin = withAcute(latin)
    out += upper ? latin[0].toUpperCase() + latin.slice(1) : latin
    index += consumed - 1
    wordStart = false
  }
  return out.normalize('NFC')
}

// ---------------------------------------------------------------- Arabic script

const FATHA = '\u064E'
const DAMMA = '\u064F'
const KASRA = '\u0650'
const FATHATAN = '\u064B'
const DAMMATAN = '\u064C'
const KASRATAN = '\u064D'
const SUKUN = '\u0652'
const SHADDA = '\u0651'
const DAGGER_ALIF = '\u0670'
const VOWEL_MARKS = new Set([FATHA, DAMMA, KASRA, FATHATAN, DAMMATAN, KASRATAN, SUKUN, SHADDA, DAGGER_ALIF])

// ALA-LC's consonants (Modern Standard Arabic); the Darija chat alphabet's.
const ARABIC = {
  ء: 'ʾ', أ: 'ʾ', إ: 'ʾ', ؤ: 'ʾ', ئ: 'ʾ', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'ḥ', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r',
  ز: 'z', س: 's', ش: 'sh', ص: 'ṣ', ض: 'ḍ', ط: 'ṭ', ظ: 'ẓ', ع: 'ʿ', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm',
  ن: 'n', ه: 'h', و: 'w', ي: 'y', پ: 'p', چ: 'ch', ژ: 'zh', گ: 'g', ڭ: 'g', ݣ: 'g', ڤ: 'v', ڥ: 'v', ک: 'k', ی: 'y'
}
const DARIJA = {
  ...ARABIC,
  ء: '2', أ: '2', إ: '2', ؤ: '2', ئ: '2', ث: 't', ح: '7', ذ: 'd', ش: 'ch', ص: 's', ض: 'd', ط: 't', ظ: 'd', ع: '3', ق: '9'
}
const SUN_LETTERS = new Set([...'تثدذرزسشصضطظلن'])
const ALIFS = new Set(['ا', 'ٱ', 'أ', 'إ', 'آ'])
const LONG = { a: 'ā', i: 'ī', u: 'ū' }

/**
 * One word in Arabic script. A word is read letter by letter with the marks after each letter: its vowel (or
 * none: sukun), shadda, tanwīn. Darija: chat letters, no long-vowel macrons, ا و ي read as vowels where no mark
 * says otherwise.
 */
function romanizeArabic(word, darija) {
  const letters = []
  for (const char of word.replace(/\u0640/g, '')) {
    if (VOWEL_MARKS.has(char) || /[\u0653-\u065F]/.test(char)) {
      if (letters.length) letters[letters.length - 1].marks += char
    } else {
      letters.push({ char, marks: '' })
    }
  }
  if (!letters.length) return null
  const marked = letters.some(({ marks }) => [...marks].some((mark) => VOWEL_MARKS.has(mark)))
  if (!darija && !marked) return null
  const table = darija ? DARIJA : ARABIC
  let out = ''
  let index = 0
  // The article: al- (its sun letter assimilated: ash-shams); Darija's l- (ddar, lktab).
  if (letters.length > 2 && (letters[0].char === 'ا' || letters[0].char === 'ٱ') && letters[1].char === 'ل') {
    const noun = letters[2]
    const sun = SUN_LETTERS.has(noun.char) && (noun.marks.includes(SHADDA) || (darija && !noun.marks))
    const consonant = table[noun.char] ?? ''
    if (sun && consonant) {
      out = darija ? consonant : `a${consonant}-`
      letters[2] = { ...noun, marks: noun.marks.replace(SHADDA, '') }
    } else {
      out = darija ? 'l' : 'al-'
    }
    index = 2
  }
  const vowelOf = (marks) => {
    if (marks.includes(FATHATAN)) return 'an'
    if (marks.includes(DAMMATAN)) return 'un'
    if (marks.includes(KASRATAN)) return 'in'
    if (marks.includes(FATHA)) return 'a'
    if (marks.includes(DAMMA)) return darija ? 'o' : 'u'
    if (marks.includes(KASRA)) return darija ? 'i' : 'i'
    if (marks.includes(DAGGER_ALIF)) return darija ? 'a' : 'ā'
    return ''
  }
  const endsWithVowel = () => /[aeiouāīū]$/.test(out)
  for (; index < letters.length; index++) {
    const { char, marks } = letters[index]
    const next = letters[index + 1]
    const first = index === 0
    const vowel = vowelOf(marks)
    const doubled = marks.includes(SHADDA)
    const silent = marks.includes(SUKUN)
    if (char === 'آ') {
      out += first ? (darija ? 'a' : 'ā') : (darija ? '2a' : 'ʾā')
      continue
    }
    if (ALIFS.has(char) && char !== 'آ') {
      const hamza = char === 'أ' || char === 'إ'
      if (first) {
        // A word's first alif: its vowel (initial hamza isn't written: akala, ibn).
        out += vowel || (char === 'إ' ? 'i' : 'a')
        continue
      }
      if (hamza) {
        // A word's initial hamza isn't written after the article either (al-ashyāʾu).
        out += (out === 'al-' ? '' : table[char]) + vowel
        continue
      }
      // A long ā after a (or after tanwīn's an: kitāban, the alif silent).
      if (/an$/.test(out) && letters[index - 1]?.marks.includes(FATHATAN)) continue
      if (darija) out += /a$/.test(out) ? '' : 'a'
      else out = /a$/.test(out) ? out.slice(0, -1) + 'ā' : out + 'ā'
      continue
    }
    if (char === 'ى') {
      if (/an$/.test(out)) continue
      if (darija) out += /a$/.test(out) ? '' : 'a'
      else out = /a$/.test(out) ? out.slice(0, -1) + 'ā' : out + 'ā'
      continue
    }
    if (char === 'ة') {
      // Pausal -a; with a case vowel or tanwīn, -at…
      out += vowel ? (darija ? 'a' : `t${vowel}`) : (/a$/.test(out) ? '' : 'a')
      continue
    }
    if ((char === 'و' || char === 'ي') && !vowel && !doubled) {
      const long = char === 'و' ? 'u' : 'i'
      if (!darija) {
        // A long vowel after its short one (ū after u, ī after i); else a diphthong (aw, ay) or a consonant.
        if (out.endsWith(long)) out = out.slice(0, -1) + LONG[long]
        else out += table[char]
        continue
      }
      // Darija: between letters a vowel (ou, i); beside a vowel or at a word's start a consonant (w, y).
      const nextIsVowelLetter = next && (ALIFS.has(next.char) || next.char === 'ى' || next.char === 'و' || next.char === 'ي')
      if (first || endsWithVowel() || nextIsVowelLetter || silent) out += char === 'و' ? 'w' : 'y'
      else out += char === 'و' ? 'ou' : 'i'
      continue
    }
    const consonant = table[char]
    if (consonant === undefined) {
      out += char
      continue
    }
    out += consonant + (doubled ? consonant : '') + vowel
  }
  return out.normalize('NFC') || null
}

// ---------------------------------------------------------------- a lemma's forms

const tagSet = (tags) => [...new Set(String(tags || '').split(' ').filter(Boolean))].sort().join(' ')

/**
 * A lemma's headword and forms romanized: { headword, forms: Map(form → romanization) }. A language romanized
 * from its dictionary (Chinese, Japanese, Hebrew…): the net's readings (net.romanOf), else the rules. Darija: a form the
 * Darija Open Dataset spells in Latin letters too (the same tags with `latin`: كليت and klit, past first-person
 * singular) has that spelling, the headword the Latin one tagged `latin` alone; every other form, the rules.
 * The Latin spellings themselves aren't romanized (they are already Latin).
 * @param {{ lemma: string, spelling?: string, forms: { form: string, tags: string[] }[] }} lemma (net.lemma(id))
 */
export function romanizationsOf(lemma, language, net = null) {
  const headword = lemma?.spelling || lemma?.lemma || ''
  const forms = new Map()
  const reading = (word) => net?.romanOf?.(word) || romanize(word, language)
  if (net?.romanOf && !ROMANIZED_LANGUAGES.includes(language)) {
    for (const { form } of lemma?.forms || []) {
      const roman = !forms.has(form) && reading(form)
      if (roman) forms.set(form, roman)
    }
    return { headword: reading(headword), forms }
  }
  if (!RULE_LANGUAGES.includes(language)) return { headword: null, forms }
  const latinByTags = new Map()
  let latinHeadword = null
  if (language === 'ary') {
    for (const { form, tags } of lemma?.forms || []) {
      if (!/[a-z]/i.test(form)) continue
      for (const tagging of tags) {
        const words = tagging.split(' ')
        if (!words.includes('latin')) continue
        const rest = tagSet(words.filter((word) => word !== 'latin').join(' '))
        if (!rest) latinHeadword ??= form
        else if (!latinByTags.has(rest)) latinByTags.set(rest, form)
      }
    }
  }
  for (const { form, tags } of lemma?.forms || []) {
    if (/[a-z]/i.test(form) || forms.has(form)) continue
    const paired = tags.map((tagging) => latinByTags.get(tagSet(tagging))).find(Boolean)
    const roman = paired || romanize(form, language)
    if (roman) forms.set(form, roman)
  }
  return { headword: latinHeadword || romanize(headword, language), forms }
}
