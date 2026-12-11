// Kelma's rules for when two written words are the same word of the learner's
// (from Kelma's shared knownWordKeys.js, used by the API, kelma.tech and the apps).
// When two written words are the same word of the learner's: one definition for
// the API (word lists, lemmas, the subtitles' new-lemma dots), the website (the
// subtitles, the reader, the Media Helper) and the Immersion app.
// Keep this file byte-identical in:
//   anki_ai_fastify   utils/knownWordKeys.js
//   anki_ai_frontend  src/utils/knownWordKeys.js (and its classic-script copy,
//                     browser-extension/kelma-media-helper/known-word-keys.js)
//   kelma-immersion   src/utils/knownWordKeys.js
// Each repository runs tests/fixtures/known-word-keys.json (also byte-identical)
// against its copy and its own word keys.
//
// 1. Every language: Arabic's optional marks — short vowels, tanween, shadda,
//    sukun, the dagger alef, Quranic marks — and the tatweel are not part of a
//    word's key. A card's word is often vowelled (المُفَضَّل), a subtitle's isn't.
// 2. Arabic and its dialects only (Persian, Urdu… keep these letters apart):
//    a. Spellings of one word: أ إ آ ٱ → ا, ى → ي, ة → ه (Darija and everyday
//       writing put ه for ة and mix ى and ي at the end of a word).
//    b. A word with clitics is a form of a word already in the learner's list,
//       never a word of its own making: the article and the conjunctions and
//       prepositions in front (ال و ف ب ل ك, and their combinations), pronoun and
//       negation endings (ها هم كم نا ني ه ك ي و ش, Darija's ما…ش), the ة that
//       becomes ت before an ending, the ى that becomes ا (معناها → معنى).
//       What is left has three letters at least; two after the article (النص →
//       نص) unless a function word (اللي isn't ال + لي, الآن isn't ال + أن), and
//       after و or ف only a function word (ومن, فهي; not فهم as ف + هم).
//       Grammar narrows it: a word with the article takes no possessive ending
//       (العالمي isn't العالم + ي); a feminine ending — ة, or ه on a word with the
//       article — comes off adjectives only (المفضلة, Darija المفضله → المفضل,
//       كبيرة → كبير, تونسية → تونسي; not شهرة → شهر, درجة → درج). A few frequent
//       words that only look built this way stay whole (هناك, فيلم, لديك…).
//       A text's word also matches the learner's word written with the article
//       (مفضل ↔ المفضل). Counting lemmas uses arabicBases alone: of two of the
//       learner's own words one joins the shorter, never both each other.
//    Measured on a learner's real list and 30,000 words of Arabic and Darija
//    subtitles before shipping (see the fixture's notes).

const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640]/g

/** Text without Arabic's optional marks and the tatweel (every language). */
export function stripArabicMarks(text) {
    return String(text ?? '').replace(ARABIC_MARKS, '')
}

const ARABIC_FAMILY = /^(arabic|darija|moroccan|egyptian|levantine|gulf|msa)/i

/** Whether a language (by name: "Arabic", "Darija", "Arabic (Egypt)") gets the Arabic rules. */
export function isArabicFamily(language) {
    return ARABIC_FAMILY.test(String(language ?? '').trim())
}

/** An Arabic word's spelling-free key: no marks, one alef, ى as ي, ة as ه. */
export function arabicKey(word) {
    return stripArabicMarks(String(word ?? '').normalize('NFC'))
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .trim()
}

const PREFIXES = ['وبال', 'فبال', 'وال', 'فال', 'بال', 'كال', 'ولل', 'فلل', 'لل', 'ال', 'وب', 'فب', 'ول', 'فل', 'و', 'ف', 'ب', 'ل', 'ك']
const SUFFIXES = ['كما', 'هما', 'ها', 'هم', 'كم', 'نا', 'ني', 'ه', 'ك', 'ي', 'و', 'ش']
// Function words: never the base the article leaves (اللي, الآن).
const SHORT_STOP = new Set(['لي', 'له', 'لك', 'لا', 'ان', 'ما', 'من', 'هم', 'هو', 'هي', 'ها', 'كم', 'في', 'لو', 'يا', 'ني', 'نا', 'ذي', 'مع', 'او', 'عن'])
// The only two-letter bases after a lone و or ف (ومن, فهي, ونص).
const AFTER_CONJUNCTION = new Set(['من', 'ما', 'هي', 'هو', 'مع', 'كل', 'عن', 'في', 'لا', 'لن', 'ان', 'او', 'لو', 'شي', 'نص'])
// The two-letter words an ending can be taken off (منه → من, كلهم → كل).
const BEFORE_ENDING = new Set(['كل', 'عن', 'من', 'في', 'مع'])
// Frequent words that only look like clitics on a word (هناك isn't هنا + ك, فيلم isn't ف + يلم,
// Darija's علاش and علاه, "why", aren't على + ش or ه).
const WHOLE = new Set(['هناك', 'هنالك', 'فيلم', 'فلم', 'فكره', 'بطاقه', 'بطوله', 'لعنه', 'لدي', 'لديك', 'لديه', 'لديها', 'لدينا', 'لديكم', 'لديهم', 'كلاهما', 'كلام', 'فعلا', 'لحظه', 'علاش', 'علاه'])
// God's name and its forms (الله, والله, بالله, لله, اللهم) are one word, not ال + له.
const GOD = /^[وفبت]?ا?لله(م?)$/
// Adjectives, whose feminine ة is an ending (not a word of its own as in شهرة, درجة):
// nisba (تونسي), participles (مفضل, مشهور), فعيل (كبير), فعلان (عطشان).
const adjectiveLike = (stem) => (stem.length >= 3 && stem.endsWith('ي'))
    || (stem.length >= 4 && stem.startsWith('م'))
    || (stem.length === 4 && stem[2] === 'ي')
    || (stem.length >= 5 && stem.endsWith('ان'))

/**
 * A word's possible bases, the closest first: itself (as arabicKey), then
 * without clitics (see 2b above), fewer letters taken off first.
 * @param {string} word
 * @returns {string[]}
 */
export function arabicBases(word) {
    const plain = stripArabicMarks(String(word ?? '').normalize('NFC')).trim()
    const key = arabicKey(plain)
    if (!key) return []
    const god = key.match(GOD)
    if (god) return [...new Set([key, `الله${god[1]}`])]
    const out = [key]
    const add = (base, least = 3) => {
        if (base.length >= least && !out.includes(base)) out.push(base)
    }
    // A base left by an ending: three letters, or a two-letter word that takes one;
    // ة was written ت and ى was written ا before the ending (عطاني → عطى). Past three
    // letters -اني is an adjective's ending (ألماني, عقلاني), not ى + ني.
    const addEnding = (base, suffix) => {
        if (suffix === 'ني' && base.endsWith('ا') && base.length > 3) return
        if (base.length >= 3 && base.endsWith('ا') && suffix !== 'ي') add(`${base.slice(0, -1)}ي`)
        add(base, BEFORE_ENDING.has(base) ? 2 : 3)
        if (base.length >= 3 && base.endsWith('ت')) add(`${base.slice(0, -1)}ه`)
    }
    // Prefixes as written (إليه has no article); the folds keep every letter in its place.
    // A lone ك is Darija's present (كيقول → يقول) before a verb's ي ت ن ا, or "as" before أ إ (كأنها);
    // not كبير, كلهم.
    let prefixes = WHOLE.has(key) ? [] : PREFIXES.filter((prefix) => plain.startsWith(prefix) && (prefix !== 'ك' || /^ك[يتناأإ]/.test(plain)))
    // Nothing comes off a whole word under its prefix (ولديك: لديك, not ديك).
    const wholeAt = prefixes.find((prefix) => WHOLE.has(key.slice(prefix.length)))
    if (wholeAt) prefixes = prefixes.filter((prefix) => prefix.length <= wholeAt.length)
    const fronts = [key, ...prefixes.map((prefix) => key.slice(prefix.length))]
    prefixes.forEach((prefix, index) => {
        const front = fronts[index + 1]
        if (/ال|لل/.test(prefix)) {
            if (front.length >= 3 || (front.length === 2 && !SHORT_STOP.has(front))) add(front, 2)
        } else if (front.length >= 3 || AFTER_CONJUNCTION.has(front)) {
            add(front, /^[وف]$/.test(prefix) ? 2 : 3)
        }
    })
    // Darija's negation around a verb: ما…ش (ماكلاش → كلا).
    if (key.startsWith('ما') && key.endsWith('ش')) add(key.slice(2, -1))
    // The article (in front, or carried by a prefix) rules out a possessive ending.
    const definite = prefixes.some((prefix) => /ال|لل/.test(prefix)) || plain.startsWith('ال')
    const feminineOnly = definite || /ة$/.test(plain)
    for (const front of fronts.some((front) => WHOLE.has(front)) ? [] : fronts) {
        const stem = front.startsWith('ال') ? front.slice(2) : front
        if (feminineOnly) {
            if (front.endsWith('ه') && adjectiveLike(stem.slice(0, -1))) add(front.slice(0, -1))
            continue
        }
        for (const suffix of SUFFIXES) {
            if (front.endsWith(suffix)) addEnding(front.slice(0, -suffix.length), suffix)
        }
    }
    return [key, ...out.slice(1).sort((a, b) => b.length - a.length)]
}

/**
 * Looks a text's words up in the learner's list with the Arabic rules: the value
 * of the first of a word's bases (arabicBases) that is in the list, else of the
 * first base (three letters or more) that is in the list with the article
 * (the learner's word written ال…, not أل…: مفضل → المفضل, but بأن is no ألبان).
 * Other languages: never a match (look the word's own key up first).
 * @template T
 * @param {Iterable<[string, T]>} entries the learner's words: [key, value], single words only
 *   (phrases are skipped); entries without a value are skipped (the first entry of a spelling wins)
 * @param {string} language
 * @returns {(word: string) => T | undefined}
 */
export function arabicMatcher(entries, language) {
    if (!isArabicFamily(language)) return () => undefined
    const index = new Map()
    const articled = new Map()
    for (const [key, value] of entries || []) {
        if (value == null || value === '' || /\s/.test(String(key || '').trim())) continue
        const folded = arabicKey(key)
        if (folded && !index.has(folded)) index.set(folded, value)
        if (stripArabicMarks(String(key).normalize('NFC')).trim().startsWith('ال') && folded.length >= 5 && !articled.has(folded.slice(2))) {
            articled.set(folded.slice(2), value)
        }
    }
    if (!index.size) return () => undefined
    return (word) => {
        const bases = arabicBases(word)
        for (const base of bases) {
            if (index.has(base)) return index.get(base)
        }
        for (const base of bases) {
            if (base.length >= 3 && articled.has(base)) return articled.get(base)
        }
        return undefined
    }
}
