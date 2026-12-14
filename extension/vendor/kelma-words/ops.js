// A learner's word operations applied to their tables, as KelmaSync applies them (its POST
// /v2/words/ops), for apps that keep the tables themselves (the extension without an account):
//   mark/unmark      the later at wins (an older mark or unmark changes nothing)
//   link/unlink      a note teaches a word
//   addForm/removeForm/clearForm, addLemma/removeLemma
//   setMeaning/clearMeaning   the learner's meaning (you) is never replaced by Kelma's (kelma)
// Removed rows stay with deleted: true (so changes since a cursor carry them); tablesData gives the
// live ones. `now` stamps a changed row's modified (the tables' clock: strictly increasing).

export const emptyTables = () => ({ marks: {}, links: {}, forms: {}, userLemmas: {}, meanings: {} })

// What KelmaSync accepts (its validateWordOperation), so a store of the app's own takes the same.
export const WORD_STATES = ['unreviewed', 'inreview', 'memorizing', 'stable', 'ignored']
export const LINK_HOWS = ['card-maker', 'linker', 'import', 'auto', 'migration']
export const MEANING_SOURCES = ['you', 'kelma']
// KelmaSync's limits, in UTF-8 bytes as it counts them (300 bytes: about 150 Arabic letters).
const MAX_TEXT = 300
const MAX_MEANING = 2000
const MAX_FORMS = 200
const utf8Length = (text) => new TextEncoder().encode(text).length
const text = (value, max = MAX_TEXT) => {
  const clean = String(value ?? '').trim()
  return clean !== '' && utf8Length(clean) <= max && !/[\u0000\n\r]/.test(clean)
}

/** Why an operation would be refused ('' when it is fine). */
export function operationError(op) {
  if (!op || typeof op !== 'object') return 'not an operation'
  if (!text(op.lemma)) return 'lemma is required'
  const at = Number(op.at) > 0
  switch (op.op) {
    case 'mark': return WORD_STATES.includes(op.state) && at ? '' : 'mark needs a state and at'
    case 'unmark': return at ? '' : 'unmark needs at'
    case 'link': return text(op.note) && LINK_HOWS.includes(op.how) && at ? '' : 'link needs a note, how and at'
    case 'unlink': return text(op.note) ? '' : 'unlink needs a note'
    case 'addForm': case 'removeForm': case 'clearForm': return text(op.form) ? '' : `${op.op} needs a form`
    case 'addLemma':
      return String(op.lemma).startsWith('user:') && text(op.headword) && utf8Length(String(op.pos || '')) <= 40 && (op.forms || []).length <= MAX_FORMS && (op.forms || []).every((form) => text(form))
        ? '' : 'addLemma needs a user: lemma and a headword'
    case 'removeLemma': return String(op.lemma).startsWith('user:') ? '' : 'removeLemma needs a user: lemma'
    case 'setMeaning': return text(op.meaning, MAX_MEANING) && MEANING_SOURCES.includes(op.source) ? '' : 'setMeaning needs a meaning and a source'
    case 'clearMeaning': return ''
    default: return `unknown op ${op.op}`
  }
}

const key = (...parts) => parts.join('\u0000')

/** Applies one operation; returns whether it changed anything. (tables: emptyTables' shape, changed in place.) */
export function applyOperation(tables, op, now = Date.now()) {
  const lemma = String(op.lemma || '').trim()
  if (!lemma) return false
  switch (op.op) {
    case 'mark': {
      const had = tables.marks[lemma]
      if (had && had.at > op.at) return false
      tables.marks[lemma] = { lemma, state: op.state, at: op.at, modified: now }
      return true
    }
    case 'unmark': {
      const had = tables.marks[lemma]
      if (!had || had.deleted || had.at > op.at) return false
      tables.marks[lemma] = { ...had, deleted: true, at: op.at, modified: now }
      return true
    }
    case 'link': {
      const id = key(lemma, op.note)
      const had = tables.links[id]
      if (had && !had.deleted && had.how === op.how) return false
      tables.links[id] = { lemma, note: String(op.note).trim(), how: op.how, at: op.at, modified: now }
      return true
    }
    case 'unlink': {
      const id = key(lemma, op.note)
      if (!tables.links[id] || tables.links[id].deleted) return false
      tables.links[id] = { ...tables.links[id], deleted: true, modified: now }
      return true
    }
    case 'addForm':
    case 'removeForm': {
      const id = key(op.form, lemma)
      const action = op.op === 'addForm' ? 'add' : 'remove'
      const had = tables.forms[id]
      if (had && !had.deleted && had.action === action) return false
      tables.forms[id] = { form: String(op.form).trim(), lemma, action, modified: now }
      return true
    }
    case 'clearForm': {
      const id = key(op.form, lemma)
      if (!tables.forms[id] || tables.forms[id].deleted) return false
      tables.forms[id] = { ...tables.forms[id], deleted: true, modified: now }
      return true
    }
    case 'addLemma':
      tables.userLemmas[lemma] = { lemma, headword: String(op.headword).trim(), pos: String(op.pos || '').trim(), forms: [...(op.forms || [])], modified: now }
      return true
    case 'removeLemma':
      if (!tables.userLemmas[lemma] || tables.userLemmas[lemma].deleted) return false
      tables.userLemmas[lemma] = { ...tables.userLemmas[lemma], deleted: true, modified: now }
      return true
    case 'setMeaning': {
      const had = tables.meanings[lemma]
      if (had && !had.deleted && had.source === 'you' && op.source === 'kelma') return false
      tables.meanings[lemma] = { lemma, meaning: String(op.meaning).trim(), source: op.source, modified: now }
      return true
    }
    case 'clearMeaning':
      if (!tables.meanings[lemma] || tables.meanings[lemma].deleted) return false
      tables.meanings[lemma] = { ...tables.meanings[lemma], deleted: true, modified: now }
      return true
    default:
      return false
  }
}

/** The live rows, in the data shape (KelmaSync's /v2/words/data, without cards). */
export function tablesData(tables) {
  const live = (rows) => Object.values(rows || {}).filter((row) => !row.deleted)
  return {
    marks: live(tables.marks).map(({ lemma, state, at }) => ({ lemma, state, at })),
    links: live(tables.links).map(({ lemma, note, how, at }) => ({ lemma, note, how, at })),
    forms: live(tables.forms).map(({ form, lemma, action }) => ({ form, lemma, action })),
    userLemmas: live(tables.userLemmas).map(({ lemma, headword, pos, forms }) => ({ lemma, headword, pos, forms })),
    meanings: live(tables.meanings).map(({ lemma, meaning, source }) => ({ lemma, meaning, source }))
  }
}
