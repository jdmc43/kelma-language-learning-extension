// Subtitles in both scripts. Kelma's Arabic subtitles (and many learning channels') carry each line twice: in
// Arabic script, and under it the same line in Latin letters ("وكاين لي كتبدل حياتو ف عام" over
// "U kayn lli katbeddel Hyatu f 3am"). A cue keeps them apart: `text` is the line in the language's script (its words
// are looked up and counted), `roman` the one in Latin letters, which romanizes its words where the two line up.

const LATIN = /\p{Script=Latin}/u
const LETTER = /\p{L}/u

// A line in Latin letters only (digits and punctuation allowed: Arabizi's 3 and 7).
export const isRoman = line => LATIN.test(line) && ![...String(line)].some(char => LETTER.test(char) && !LATIN.test(char))

// A cue's text -> { text, roman }: for a language written in another script, its lines in Latin letters are its
// romanization when it also has a line in the script; otherwise the text stays as it is.
export function cueScripts(text, nonLatin) {
  const value = String(text || '')
  if (!nonLatin) return { text: value, roman: '' }
  const lines = value.split('\n').map(line => line.trim()).filter(Boolean)
  const script = lines.filter(line => !isRoman(line))
  if (!script.length || script.length === lines.length) return { text: value, roman: '' }
  return { text: script.join('\n'), roman: lines.filter(isRoman).join(' ') }
}

// The cues with their romanization kept apart (unchanged for a language written in Latin letters).
export function withRomanLines(cues, nonLatin) {
  if (!nonLatin) return cues
  return cues.map(cue => {
    const { text, roman } = cueScripts(cue.text, true)
    return roman ? { ...cue, text, roman } : cue
  })
}

// A cue as an SRT entry's text: the line, then its romanization.
export const cueLines = cue => [cue?.text, cue?.roman].map(value => String(value || '').trim()).filter(Boolean).join('\n')

// Arabic conjunctions and articles written onto the next word that a romanization writes apart.
const ATTACHED = [
  { prefix: /^و/u, roman: /^(u|w|wa|ou|o)$/i },
  { prefix: /^(ال|ل)/u, roman: /^(l|el|al|il|ul)$/i }
]

// Each word's romanization when the line and its romanization line up word for word (a conjunction or article
// written apart joins its word); null when they don't.
export function alignRoman(words, roman) {
  const romanWords = String(roman || '').split(/\s+/).filter(Boolean)
  if (!words.length || romanWords.length < words.length) return null
  if (romanWords.length === words.length) return romanWords
  const out = []
  let extra = romanWords.length - words.length
  let j = 0
  for (const word of words) {
    let value = romanWords[j++]
    while (extra > 0 && j < romanWords.length && ATTACHED.some(rule => rule.prefix.test(word) && rule.roman.test(value.split(/\s+/).pop()))) {
      value = `${value} ${romanWords[j++]}`
      extra -= 1
    }
    out.push(value)
  }
  return extra === 0 && j === romanWords.length ? out : null
}

// The video's own romanization of its words: { key: roman } from the cues whose lines line up. keyOf(word) is the
// word's key ('' for none).
export function ownRomanizations(cues, keyOf) {
  const out = {}
  for (const cue of cues) {
    if (!cue.roman) continue
    const words = cue.text.split(/\s+/).filter(Boolean)
    const romans = alignRoman(words, cue.roman)
    if (!romans) continue
    words.forEach((word, index) => {
      const key = keyOf(word)
      const roman = romans[index].replace(/^[\p{P}]+|[\p{P}]+$/gu, '')
      if (key && roman && !(key in out)) out[key] = roman
    })
  }
  return out
}
