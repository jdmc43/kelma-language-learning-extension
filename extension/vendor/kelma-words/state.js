// A learner's word states, worked out from their data (as KelmaSync returns it; nothing
// here is stored):
//
//   marks  [{ lemma, state, at }]   the learner said so: a stage ('unreviewed', 'inreview',
//                                   'memorizing', 'stable') or 'ignored'; at: when (ms)
//   links  [{ lemma, note }]        this note teaches this word (many to many)
//   cards  [{ note, card, phase, scheduledDays, suspended, lastReview }]
//                                   the schedule of every card of a linked note
//
// A lemma's state:
//   1. 'ignored' when the learner ignored it (always);
//   2. else the learner's mark when it is newer than the last review of its cards, or when
//      it has no card that counts;
//   3. else the furthest stage among the cards of its linked notes (suspended cards don't
//      count);
//   4. else none: not the learner's word (absent from the result).
import { cardStage, furtherStage } from './stages.js'

/**
 * @returns {Map<string, { state: string, from: 'mark'|'cards', cards: number, lastReview: number|null, notes: string[] }>}
 */
export function lemmaStates({ marks = [], links = [], cards = [] } = {}) {
  const cardsByNote = new Map()
  for (const card of cards) {
    const list = cardsByNote.get(card.note)
    if (list) list.push(card)
    else cardsByNote.set(card.note, [card])
  }
  const notesByLemma = new Map()
  for (const link of links) {
    const list = notesByLemma.get(link.lemma)
    if (!list) notesByLemma.set(link.lemma, [link.note])
    else if (!list.includes(link.note)) list.push(link.note)
  }
  const markByLemma = new Map()
  for (const mark of marks) {
    const had = markByLemma.get(mark.lemma)
    if (!had || (Number(mark.at) || 0) >= (Number(had.at) || 0)) markByLemma.set(mark.lemma, mark)
  }

  const out = new Map()
  for (const lemma of new Set([...notesByLemma.keys(), ...markByLemma.keys()])) {
    const notes = notesByLemma.get(lemma) || []
    let stage = null
    let counted = 0
    let lastReview = null
    for (const note of notes) {
      for (const card of cardsByNote.get(note) || []) {
        if (card.suspended) continue
        counted++
        stage = furtherStage(stage, cardStage(card))
        const reviewed = Number(card.lastReview) || 0
        if (reviewed && (lastReview === null || reviewed > lastReview)) lastReview = reviewed
      }
    }
    const mark = markByLemma.get(lemma)
    let state = stage
    let from = 'cards'
    if (mark && (mark.state === 'ignored' || !counted || (Number(mark.at) || 0) > (lastReview || 0))) {
      state = mark.state
      from = 'mark'
    }
    if (state) out.set(lemma, { state, from, cards: counted, lastReview, notes })
  }
  return out
}
