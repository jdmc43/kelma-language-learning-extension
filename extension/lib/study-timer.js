// Kelma's study timer (as kelma.tech's useStudyTimer): today's study time for
// the deck, from Kelma; counted while the learner is active (a playing video,
// taps, the panel in use); paused after 30 s without activity; logged once a
// minute, which earns XP for the streak and today's goal. A stop keeps it from
// starting again by itself until it's released.

export const INACTIVITY_LIMIT_MS = 30_000
// A streak day starts at 3:30 in the morning (Kelma's server counts the same).
export const DAY_START_MINUTES = 210

export function studyDay(now = Date.now()) {
  const offset = -new Date(now).getTimezoneOffset()
  return new Date(now + (offset - DAY_START_MINUTES) * 60_000).toISOString().slice(0, 10)
}

const entrySeconds = entry => Math.max(0, Number(entry?.hours || 0) * 3600 + Number(entry?.minutes || 0) * 60 + Number(entry?.seconds || 0))

/** Today's logged seconds among Kelma's study-time entries for a deck. */
export function todaysSeconds(entries, now = Date.now()) {
  const today = studyDay(now)
  return (Array.isArray(entries) ? entries : []).filter(entry => String(entry?.day || '') === today)
    .reduce((max, entry) => Math.max(max, entrySeconds(entry)), 0)
}

export function formatTimer(ms) {
  const total = Math.floor(Math.max(0, Number(ms) || 0) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/**
 * @param {object} options
 * @param {(deck: string) => Promise<object[]>} options.load the deck's study-time entries
 * @param {(deck: string, seconds: number) => Promise<void>} options.log today's running total for the deck
 * @param {(state: object) => void} [options.onChange] the timer's state changed (each second while it runs)
 * @param {(text: string) => void} [options.onNotice] a short notice for the learner
 * @param {() => number} [options.now]
 * @param {typeof setInterval} [options.every]
 */
export function createStudyTimer({ load, log, onChange = () => {}, onNotice = () => {}, now = Date.now, every = setInterval, stopEvery = clearInterval }) {
  let deck = ''
  let elapsed = 0
  let running = false
  let stopped = false // the learner's stop: no starting by itself
  let held = false // a review break: nothing starts the timer until it ends
  let ready = false
  let lastActivity = now()
  let lastLoggedMinute = -1
  let startedAt = 0
  let day = ''
  let tick = null
  let generation = 0

  const state = () => ({ deck, elapsed, running, stopped, ready, text: formatTimer(elapsed) })
  const changed = () => onChange(state())

  function newDay() {
    const today = studyDay(now())
    if (!day || day === today) { day = today; return }
    day = today
    elapsed = 0
    lastLoggedMinute = -1
    startedAt = now()
  }

  const send = () => (deck ? log(deck, Math.floor(elapsed / 1000)).catch(() => {}) : Promise.resolve())

  function step() {
    newDay()
    elapsed = now() - startedAt
    const seconds = Math.floor(elapsed / 1000)
    const minute = Math.floor(seconds / 60)
    if (seconds >= 60 && minute !== lastLoggedMinute) {
      lastLoggedMinute = minute
      void send()
    }
    if (now() - lastActivity >= INACTIVITY_LIMIT_MS) {
      pause()
      onNotice('The study timer paused after 30 seconds without activity.')
    }
    changed()
  }

  function start() {
    if (running || !deck || !ready) return
    newDay()
    running = true
    startedAt = now() - elapsed
    lastActivity = now()
    lastLoggedMinute = Math.floor(elapsed / 60_000)
    tick = every(step, 1000)
    changed()
  }

  function pause() {
    if (!running) return
    running = false
    stopEvery(tick)
    tick = null
    elapsed = now() - startedAt
    changed()
  }

  return {
    get state() { return state() },

    /** The deck time counts for: today's total from Kelma, then counting there. */
    async setDeck(next) {
      next = String(next || '')
      if (next === deck && ready) return
      const wasRunning = running
      pause()
      if (deck && elapsed >= 1000) void send()
      const ticket = ++generation
      deck = next
      ready = false
      elapsed = 0
      day = studyDay(now())
      changed()
      if (!deck) return
      const entries = await load(deck).catch(() => [])
      if (ticket !== generation) return
      elapsed = todaysSeconds(entries, now()) * 1000
      ready = true
      changed()
      if (wasRunning && !stopped) start()
    },

    /** The learner is studying: the timer starts unless they stopped it. */
    activity() {
      lastActivity = now()
      if (!stopped && !held) start()
    },

    /** The play/pause button. */
    toggle() {
      if (stopped) { onNotice('The timer is stopped. Release the stop to use it.'); return }
      if (held) { onNotice('The timer waits for the review break.'); return }
      if (running) pause()
      else { lastActivity = now(); start() }
    },

    /** The stop: off until released, and it doesn't start by itself meanwhile. */
    toggleStop() {
      stopped = !stopped
      if (stopped) { pause(); onNotice('Timer stopped. It won’t start by itself until you release the stop.') }
      else onNotice('Stop released. The timer starts again when you study.')
      changed()
    },

    /** Paused for a while (a review break), resumed after if it ran. */
    hold() {
      const was = running
      held = true
      pause()
      return () => {
        held = false
        if (was && !stopped) { lastActivity = now(); start() }
      }
    },

    /** Logs now (the panel is closing, or the deck is about to change). */
    flush: () => (running ? send() : Promise.resolve()),

    dispose() {
      generation++
      pause()
      deck = ''
      ready = false
    }
  }
}
