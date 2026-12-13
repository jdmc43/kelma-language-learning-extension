// Finding a card to link a word to: kelma.tech's own card search, copied as is
// (src/utils/fuzzyCardSearch.js, cardSearchLines.js and linkDeckGroups.js), so the
// linker here finds the same cards in the same order as kelma.tech's.

export function normalizeCardSearchText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function stemVariants(value) {
  const word = normalizeCardSearchText(value)
  const variants = new Set([word])
  if (word.length < 4) return variants
  if (word.endsWith('ied') && word.length > 4) variants.add(`${word.slice(0, -3)}y`)
  if (word.endsWith('ies') && word.length > 4) variants.add(`${word.slice(0, -3)}y`)
  if (word.endsWith('ing') && word.length > 5) {
    const root = word.slice(0, -3)
    variants.add(root)
    variants.add(`${root}e`)
    if (root.at(-1) === root.at(-2)) variants.add(root.slice(0, -1))
  }
  if (word.endsWith('ed') && word.length > 4) {
    const root = word.slice(0, -2)
    variants.add(root)
    variants.add(`${root}e`)
    if (root.at(-1) === root.at(-2)) variants.add(root.slice(0, -1))
  }
  if (word.endsWith('es') && word.length > 4) variants.add(word.slice(0, -2))
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 4) variants.add(word.slice(0, -1))
  return variants
}

function editSimilarity(left, right) {
  if (left === right) return 1
  if (!left || !right) return 0
  const a = [...left]
  const b = [...right]
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  let beforePrevious = null
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      let distance = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
      if (beforePrevious && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        distance = Math.min(distance, beforePrevious[j - 2] + 1)
      }
      current.push(distance)
    }
    beforePrevious = previous
    previous = current
  }
  return Math.max(0, 1 - previous[b.length] / Math.max(a.length, b.length))
}

function ngramSimilarity(left, right) {
  const size = Math.min(left.length, right.length) < 5 ? 2 : 3
  const grams = (value) => value.length <= size
    ? [value]
    : Array.from({ length: value.length - size + 1 }, (_, index) => value.slice(index, index + size))
  const leftGrams = grams(left)
  const rightGrams = grams(right)
  const available = new Map()
  for (const gram of leftGrams) available.set(gram, (available.get(gram) || 0) + 1)
  let overlap = 0
  for (const gram of rightGrams) {
    const count = available.get(gram) || 0
    if (!count) continue
    overlap += 1
    available.set(gram, count - 1)
  }
  return (2 * overlap) / (leftGrams.length + rightGrams.length)
}

function tokenMatch(query, candidate) {
  if (query === candidate) return { score: 1, type: 'exact' }
  const queryStems = stemVariants(query)
  const candidateStems = stemVariants(candidate)
  if ([...queryStems].some((stem) => candidateStems.has(stem))) return { score: 0.95, type: 'related' }
  const shorter = Math.min(query.length, candidate.length)
  const longer = Math.max(query.length, candidate.length)
  const prefixScore = shorter >= 3 && (query.startsWith(candidate) || candidate.startsWith(query))
    ? 0.8 + (0.17 * shorter / longer)
    : 0
  const fuzzyScore = (0.65 * editSimilarity(query, candidate)) + (0.35 * ngramSimilarity(query, candidate))
  const score = Math.max(prefixScore, fuzzyScore)
  const threshold = query.length <= 2 ? 0.99 : query.length <= 4 ? 0.72 : 0.62
  if (score < threshold) return null
  return { score, type: prefixScore >= fuzzyScore ? 'prefix' : 'fuzzy' }
}

/** Build once when a mirrored deck is loaded; searches then scan unique words, not every card body. */
export function createCardSearchIndex(cards = []) {
  const list = Array.isArray(cards) ? cards : []
  const indexedCards = []
  const tokenCards = new Map()
  list.forEach((card, cardIndex) => {
    const text = normalizeCardSearchText(card?._search ?? card?.text)
    const tokens = [...new Set(text.split(' ').filter(Boolean))]
    indexedCards.push({ card, text })
    for (const token of tokens) {
      if (!tokenCards.has(token)) tokenCards.set(token, [])
      tokenCards.get(token).push(cardIndex)
    }
  })
  return { indexedCards, tokenCards, vocabulary: [...tokenCards.keys()] }
}

export function createCardSearchEngine(cards = []) {
  let index = createCardSearchIndex(cards)
  let matchTypeByCardId = new Map()
  return {
    replace(nextCards = []) {
      index = createCardSearchIndex(nextCards)
      matchTypeByCardId = new Map()
    },
    search(query, options) {
      const matches = searchCardIndex(index, query, options)
      matchTypeByCardId = new Map(matches
        .filter((match) => match.type === 'related' || match.type === 'fuzzy')
        .map((match) => [String(match.card?.cardId || ''), match.type]))
      return matches.map((match) => match.card)
    },
    matchLabel(card) {
      const type = matchTypeByCardId.get(String(card?.cardId || ''))
      return type === 'fuzzy' ? 'Fuzzy' : type === 'related' ? 'Related' : ''
    }
  }
}

export function searchCardIndex(index, query, { limit = 100, tokenLimit = 160 } = {}) {
  const normalizedQuery = normalizeCardSearchText(query)
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100))
  const indexedCards = Array.isArray(index?.indexedCards) ? index.indexedCards : []
  if (!normalizedQuery) return indexedCards.slice(0, safeLimit).map(({ card }) => ({ card, score: 0, type: 'browse' }))
  const terms = [...new Set(normalizedQuery.split(' ').filter(Boolean))]
  if (!terms.length) return []

  const scoresByTerm = terms.map((term) => {
    const tokenMatches = []
    for (const token of index?.vocabulary || []) {
      const match = tokenMatch(term, token)
      if (match) tokenMatches.push({ token, ...match })
    }
    tokenMatches.sort((left, right) => right.score - left.score || left.token.length - right.token.length)
    const cardScores = new Map()
    for (const match of tokenMatches.slice(0, tokenLimit)) {
      for (const cardIndex of index.tokenCards.get(match.token) || []) {
        const previous = cardScores.get(cardIndex)
        if (!previous || match.score > previous.score) cardScores.set(cardIndex, match)
      }
    }
    return cardScores
  })
  if (scoresByTerm.some((scores) => !scores.size)) return []

  const [smallest] = [...scoresByTerm].sort((left, right) => left.size - right.size)
  const results = []
  for (const cardIndex of smallest.keys()) {
    const matches = scoresByTerm.map((scores) => scores.get(cardIndex))
    if (matches.some((match) => !match)) continue
    const row = indexedCards[cardIndex]
    if (!row) continue
    const phrasePosition = row.text.indexOf(normalizedQuery)
    const exactPhrase = phrasePosition >= 0
    const averageScore = matches.reduce((sum, match) => sum + match.score, 0) / matches.length
    const type = exactPhrase
      ? 'exact'
      : matches.every((match) => match.type === 'exact')
        ? 'terms'
        : matches.every((match) => match.score >= 0.9)
          ? 'related'
          : 'fuzzy'
    results.push({
      card: row.card,
      score: exactPhrase ? 1 : averageScore,
      type,
      position: exactPhrase ? phrasePosition : Number.MAX_SAFE_INTEGER
    })
  }
  const typeRank = { exact: 0, terms: 1, related: 2, fuzzy: 3 }
  return results
    .sort((left, right) => (
      (typeRank[left.type] ?? 9) - (typeRank[right.type] ?? 9)
      || right.score - left.score
      || left.position - right.position
      || String(left.card?.cardId || '').localeCompare(String(right.card?.cardId || ''))
    ))
    .slice(0, safeLimit)
}

// ---- cardSearchLines.js ----
export const DEFAULT_CARD_SEARCH_LINE_LIMIT = 2
export const MAX_CARD_SEARCH_LINE_LIMIT = 20
export const CARD_SEARCH_LINE_LIMIT_STORAGE_KEY = 'kelma.linkerSearchLineLimit'

export function normalizeCardSearchLineLimit(value) {
  if (value == null || String(value).trim() === '') return DEFAULT_CARD_SEARCH_LINE_LIMIT
  const parsed = Math.floor(Number(value))
  return Number.isFinite(parsed)
    ? Math.max(1, Math.min(MAX_CARD_SEARCH_LINE_LIMIT, parsed))
    : DEFAULT_CARD_SEARCH_LINE_LIMIT
}

export function cardTextWithinLineLimit(value, lineLimit = DEFAULT_CARD_SEARCH_LINE_LIMIT) {
  return String(value || '')
    .split(/\r?\n|<br\s*\/?>/i)
    .slice(0, normalizeCardSearchLineLimit(lineLimit))
    .join('\n')
}

export function foldCardSearchText(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

export function cardMatchesExactLine(card, target, normalizeKey, lineLimit = DEFAULT_CARD_SEARCH_LINE_LIMIT) {
  const normalizedTarget = normalizeKey(target)
  if (!normalizedTarget) return false
  return cardTextWithinLineLimit(card?.text, lineLimit)
    .split(/\r?\n/)
    .some((line) => normalizeKey(line) === normalizedTarget)
}

export function indexCardSearchRows(cards, lineLimit = DEFAULT_CARD_SEARCH_LINE_LIMIT) {
  const safeLimit = normalizeCardSearchLineLimit(lineLimit)
  for (const card of Array.isArray(cards) ? cards : []) {
    card._search = foldCardSearchText(cardTextWithinLineLimit(card?.text, safeLimit))
  }
  return cards
}

export function prepareCardSearchRows(cards, lineLimit = DEFAULT_CARD_SEARCH_LINE_LIMIT) {
  const rows = (Array.isArray(cards) ? cards : []).map((card) => ({ ...card }))
  return indexCardSearchRows(rows, lineLimit)
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function rankCardSearchRows(cards, query, limit = 100) {
  const all = Array.isArray(cards) ? cards : []
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100))
  const terms = foldCardSearchText(query).split(/\s+/).filter(Boolean)
  if (!terms.length) return all.slice(0, safeLimit)

  const first = terms[0]
  const wordRe = new RegExp(`(^|[^\\p{L}])${escapeRegExp(first)}([^\\p{L}]|$)`, 'u')
  const scored = []
  for (const card of all) {
    const folded = card?._search || ''
    if (!terms.every((term) => folded.includes(term))) continue
    const score = (wordRe.test(folded) ? 0 : 100000) + Math.max(0, folded.indexOf(first))
    scored.push({ card, score })
  }
  scored.sort((left, right) => left.score - right.score)
  return scored.slice(0, safeLimit).map((row) => row.card)
}

export function loadCardSearchLineLimit(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(CARD_SEARCH_LINE_LIMIT_STORAGE_KEY)
    return saved == null ? DEFAULT_CARD_SEARCH_LINE_LIMIT : normalizeCardSearchLineLimit(saved)
  } catch {
    return DEFAULT_CARD_SEARCH_LINE_LIMIT
  }
}

export function saveCardSearchLineLimit(value, storage = globalThis.localStorage) {
  const normalized = normalizeCardSearchLineLimit(value)
  try {
    storage?.setItem(CARD_SEARCH_LINE_LIMIT_STORAGE_KEY, String(normalized))
  } catch { /* Browser storage may be unavailable in private/restricted contexts. */ }
  return normalized
}

// ---- linkDeckGroups.js ----
function sameLanguage(left, right) {
  return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase()
}

export function languageForLinkDeck(deckName, deckLanguageOptions) {
  const target = String(deckName || '').trim()
  if (!target) return ''
  const options = typeof deckLanguageOptions === 'function'
    ? deckLanguageOptions()
    : deckLanguageOptions
  let row = null
  if (Array.isArray(options)) {
    row = options.find((item) => String(item?.deck || '').trim() === target)
  } else if (options && typeof options === 'object') {
    row = options[target] || Object.values(options).find((item) => String(item?.deck || '').trim() === target)
  }
  return String(row?.fromLanguage || row?.from || '').trim()
}

export function buildLinkDeckGroups({ currentDeck, decks, currentLanguage, deckLanguageOptions }) {
  const current = String(currentDeck || '').trim()
  const language = String(currentLanguage || '').trim()
  const seen = new Set()
  const all = [current, ...(Array.isArray(decks) ? decks : [])]
    .map((deck) => String(deck || '').trim())
    .filter((deck) => deck && !seen.has(deck) && seen.add(deck))
  const same = []
  const unmarked = []
  const other = []
  for (const deck of all) {
    const deckLanguage = languageForLinkDeck(deck, deckLanguageOptions)
    const row = { deck, language: deckLanguage }
    if (deckLanguage && sameLanguage(deckLanguage, language)) same.push(row)
    else if (!deckLanguage) unmarked.push(row)
    else other.push(row)
  }
  const sortDecks = (rows) => rows.sort((left, right) => {
    if (left.deck === current) return -1
    if (right.deck === current) return 1
    return left.deck.localeCompare(right.deck)
  })
  return [
    { label: `Current language${language ? ` (${language})` : ''}`, decks: sortDecks(same) },
    { label: 'Unmarked decks', decks: sortDecks(unmarked) },
    { label: 'Other languages', decks: sortDecks(other) }
  ].filter((group) => group.decks.length)
}
