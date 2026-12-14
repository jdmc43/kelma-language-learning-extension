import { confirmAction } from '../lib/panel-dialog.js'
import { DEFAULT_SERVER } from '../lib/server-url.js'
import { KEYS, storeGet, storeRemove, storeSet } from '../lib/store.js'
import { generateStudyAi } from '../lib/study-ai.js'
import { createStudyCard } from '../lib/study-card.js'
import { kelmaNotes, kelmaSyncCard } from '../lib/kelma-note.js'
import { syncStudyCard } from '../lib/sync-client.js'

const $ = id => document.getElementById(id)
const PENDING = 'lle.pendingStudyCard'
const AI_ACTIONS = { translation: 'Translate the front', image: 'Make a picture', speech: 'Read it aloud' }

// A card written (or prefilled from the inspector) and saved straight to the
// learner's KelmaSync server, with optional media and AI on their own key.
export function createCardEditor({ account, getStudy, getOpenRouterKey, openKeySettings, run, status }) {
  let scene = {}
  let generated = {}
  let pending = false
  let aiRequest
  const aiModels = new Map()

  function renderAttachments() {
    const captured = [scene.image && 'the scene’s picture', scene.audio && 'the line’s audio'].filter(Boolean)
    const ai = [generated.image && 'an AI picture', generated.speech && 'AI audio'].filter(Boolean)
    const items = [...captured, ...ai]
    $('media-summary').textContent = items.length ? `With ${items.join(' and ').replace(/ and (?=.* and )/, ', ')}.` : 'No picture or audio.'
    $('remove-capture').hidden = !captured.length
    $('remove-generated').hidden = !ai.length
  }

  function updateAiControls() {
    const kind = $('study-ai-task').value
    const ownKey = $('study-provider').value === 'openrouter'
    const needsKey = ownKey && !getOpenRouterKey()
    $('ai-model-settings').hidden = !ownKey
    $('ai-voice').hidden = kind !== 'speech'
    $('ai-key-settings').hidden = !needsKey
    $('study-generate').disabled = needsKey
    $('study-generate').textContent = AI_ACTIONS[kind]
    $('study-provider-status').textContent = needsKey ? 'Your OpenRouter key is locked or not added yet.'
      : ownKey ? 'Billed to your OpenRouter key.' : 'Uses your Kelma plan’s AI allowance.'
  }

  function render(busy) {
    $('save-card').disabled = busy || pending
    $('study-ai-controls').disabled = busy
    $('retry-card').disabled = $('discard-card').disabled = busy
    $('remove-capture').disabled = $('remove-generated').disabled = busy
    $('save-card').textContent = `Save to ${getStudy().deck || 'your deck'}`
    renderAttachments()
  }

  async function refreshPending() {
    const row = (await storeGet(PENDING))[PENDING]
    pending = Boolean(row)
    $('pending-card').hidden = !pending
    if (!row) return
    const current = await account().catch(() => null)
    const own = row.owner === current?.owner
    $('pending-summary').textContent = own
      ? `It’s kept on this device for ${row.card.deck_name}. Trying again won’t make a duplicate.`
      : 'It belongs to another account. Sign in to that account to send or discard it.'
    $('retry-card').hidden = $('discard-card').hidden = !own
  }

  async function sendPending(row, session) {
    if (row.owner !== session.owner) throw new Error('This card belongs to another sync account.')
    status('Saving your card…')
    const result = await syncStudyCard(session.server, session.token, row.card)
    await storeRemove(PENDING)
    status(`Saved to ${result.deck_name || row.card.deck_name}.`)
    return result
  }

  const withPendingLock = work => navigator.locks.request(PENDING, async () => {
    const session = await account()
    return work((await storeGet(PENDING))[PENDING], session)
  })

  async function generate(kind) {
    const provider = $('study-provider').value
    const session = await account()
    const stored = await storeGet([KEYS.kelmaToken])
    // Never a hosted credential on a third-party server.
    const token = provider === 'kelma'
      ? (session.server === DEFAULT_SERVER ? stored[KEYS.kelmaToken] : undefined)
      : getOpenRouterKey()
    const source = $('study-front').value
    const originalBack = $('study-back').value
    const ai = new AbortController()
    aiRequest = ai
    let result
    try {
      $('study-generate').textContent = 'Working…'
      status('Generating…')
      const { from, to } = getStudy()
      result = await generateStudyAi({
        kind, provider, token, text: source, from, to,
        model: $('study-model').value, voice: $('study-voice').value, signal: ai.signal
      })
    } finally {
      aiRequest = undefined
      updateAiControls()
    }
    if (ai.signal.aborted || (await account()).token !== session.token || $('study-front').value !== source ||
        (kind === 'translation' && $('study-back').value !== originalBack)) {
      throw new Error('Generation was canceled or the card changed. Output was not attached.')
    }
    if (result.kind === 'translation') {
      $('study-back').value = result.text
      status('Translation added to the back. Review it before saving.')
    } else {
      generated[result.kind] = result
      status('Generated media added to the card.')
    }
  }

  $('study-provider').addEventListener('change', updateAiControls)
  $('study-ai-task').addEventListener('change', () => {
    $('study-model').value = aiModels.get($('study-ai-task').value) || ''
    updateAiControls()
  })
  $('study-model').addEventListener('input', () => aiModels.set($('study-ai-task').value, $('study-model').value))
  $('ai-key-settings').addEventListener('click', openKeySettings)
  $('study-generate').addEventListener('click', async () => {
    const kind = $('study-ai-task').value
    if (kind === 'translation' && $('study-back').value.trim() && !await confirmAction({
      title: 'Replace the card back?', detail: 'The translation will replace what you’ve entered on the back.', action: 'Translate'
    })) return
    void run(() => generate(kind))
  })
  $('remove-capture').addEventListener('click', () => { scene = {}; renderAttachments() })
  $('remove-generated').addEventListener('click', () => { generated = {}; renderAttachments() })

  $('study-form').addEventListener('submit', event => {
    event.preventDefault()
    void run(() => withPendingLock(async (row, session) => {
      if (row) throw new Error('Try again or discard the card that’s waiting to sync first.')
      const card = createStudyCard({ deck: getStudy().deck, front: $('study-front').value, back: $('study-back').value, scene, generated })
      const entry = { owner: session.owner, card }
      await storeSet({ [PENDING]: entry })
      scene = {}
      generated = {}
      $('study-form').reset()
      await sendPending(entry, session)
    }))
  })
  $('retry-card').addEventListener('click', () => void run(() => withPendingLock(async (row, session) => {
    if (row) await sendPending(row, session)
  })))
  $('discard-card').addEventListener('click', async () => {
    if (!await confirmAction({ title: 'Discard the waiting card?', detail: 'This removes the local retry. If KelmaSync already received the card, it won’t be deleted there.', action: 'Discard', danger: true })) return
    void run(() => withPendingLock(async (row, session) => {
      if (row?.owner === session.owner) await storeRemove(PENDING)
    }))
  })

  return {
    /** A card saved at once (no checking): front and back, with the scene. */
    async saveNow({ front, back, captured }) {
      const media = {}
      const image = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(String(captured?.image || ''))?.[1]
      if (image) media.image = image
      if (captured?.audio && /^audio\/wav/.test(captured.audioMime || '')) Object.assign(media, { audio: captured.audio, audioExt: 'wav' })
      await withPendingLock(async (row, session) => {
        if (row) throw new Error('A card is still waiting to sync: try it again or discard it in Cards first.')
        const card = createStudyCard({ deck: getStudy().deck, front, back, scene: media })
        const entry = { owner: session.owner, card }
        await storeSet({ [PENDING]: entry })
        await sendPending(entry, session)
      })
    },
    /**
     * Kelma's card, as Kelma adds it to KelmaSync: its note in Kelma's note type with
     * its files, and the reverse card when the deck is studied both ways. The cards' ids.
     */
    async saveKelmaCard({ card, files, bothSides = true }) {
      const notes = kelmaNotes(card, files, { bothSides })
      const deck = getStudy().deck
      if (!deck) throw new Error('Choose a deck at the top first.')
      const bodies = [notes.front, notes.reverse].filter(Boolean).map(note => kelmaSyncCard({ deck, note, createdAt: card.date }))
      return withPendingLock(async (row, session) => {
        if (row) throw new Error('A card is still waiting to sync: try it again or discard it in Cards first.')
        const ids = []
        for (const body of bodies) {
          const entry = { owner: session.owner, card: body }
          await storeSet({ [PENDING]: entry })
          ids.push((await sendPending(entry, session))?.card_id ?? null)
        }
        // The cards' ids, and the word's note (the front's).
        return { cardIds: ids, noteGuid: bodies[0]?.note?.guid || '' }
      })
    },
    render,
    refreshPending,
    updateAiControls,
    cancelAi: () => aiRequest?.abort(),
    /** A new session: Kelma's AI only with a Kelma account on Kelma's server. */
    reset({ kelmaAi }) {
      scene = {}
      generated = {}
      aiRequest?.abort()
      $('study-form').reset()
      const kelmaOption = $('study-provider').options[0]
      kelmaOption.hidden = kelmaOption.disabled = !kelmaAi
      $('study-provider').value = kelmaAi ? 'kelma' : 'openrouter'
      updateAiControls()
      renderAttachments()
    },
    /** Prefill from the inspector: the line, the word and its scene. */
    fill({ front, back, captured }) {
      $('study-front').value = front.slice(0, 4000)
      $('study-back').value = back.slice(0, 4000)
      generated = {}
      scene = {}
      const image = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(String(captured?.image || ''))?.[1]
      if (image) scene.image = image
      if (captured?.audio && /^audio\/wav/.test(captured.audioMime || '')) Object.assign(scene, { audio: captured.audio, audioExt: 'wav' })
      $('write-card').open = true
      renderAttachments()
    }
  }
}
