import assert from 'node:assert/strict'
import test from 'node:test'
import { badgeFor, badgeState, dayBefore } from '../extension/lib/progress-badge.js'
import { createStudyTimer, formatTimer, studyDay, todaysSeconds } from '../extension/lib/study-timer.js'

function clock(start = Date.parse('2026-12-10T15:00:00')) {
  let now = start
  let ticks = []
  return {
    now: () => now,
    every: fn => { ticks.push(fn); return fn },
    stopEvery: fn => { ticks = ticks.filter(tick => tick !== fn) },
    advance(seconds) { for (let i = 0; i < seconds; i++) { now += 1000; ticks.forEach(tick => tick()) } },
    get running() { return ticks.length }
  }
}

test('today starts at 3:30 in the morning, as Kelma counts it', () => {
  const late = new Date(2026, 11, 11, 2, 0).getTime()
  const morning = new Date(2026, 11, 11, 4, 0).getTime()
  assert.equal(studyDay(late), '2026-12-10')
  assert.equal(studyDay(morning), '2026-12-11')
  assert.equal(todaysSeconds([{ day: studyDay(morning), minutes: 2, seconds: 5 }, { day: '2020-01-01', hours: 9 }], morning), 125)
  assert.equal(formatTimer(65_000), '1:05')
  assert.equal(formatTimer(3_725_000), '1:02:05')
})

test('the timer counts while the learner studies, logs each minute and pauses when idle', async () => {
  const time = clock()
  const logged = []
  const notices = []
  const timer = createStudyTimer({
    load: async () => [{ day: studyDay(time.now()), minutes: 1, seconds: 30 }],
    log: async (deck, seconds) => { logged.push([deck, seconds]) },
    onNotice: text => notices.push(text),
    now: time.now, every: time.every, stopEvery: time.stopEvery
  })
  timer.activity()
  assert.equal(timer.state.running, false, 'no deck yet')
  await timer.setDeck('Vocabulary')
  assert.equal(timer.state.text, '1:30', 'today’s time so far')
  timer.activity()
  assert.equal(timer.state.running, true)
  time.advance(29)
  timer.activity()
  time.advance(29)
  assert.deepEqual(logged, [['Vocabulary', 120]], 'the minute mark is logged')
  time.advance(30)
  assert.equal(timer.state.running, false, '30 s without activity')
  assert.match(notices.at(-1), /paused/)
  assert.equal(time.running, 0)
})

test('the stop keeps the timer from starting by itself', async () => {
  const time = clock()
  const timer = createStudyTimer({ load: async () => [], log: async () => {}, now: time.now, every: time.every, stopEvery: time.stopEvery })
  await timer.setDeck('Vocabulary')
  timer.toggleStop()
  timer.activity()
  assert.equal(timer.state.running, false)
  timer.toggleStop()
  timer.activity()
  assert.equal(timer.state.running, true)
  const resume = timer.hold()
  assert.equal(timer.state.running, false)
  timer.activity()
  assert.equal(timer.state.running, false, 'activity during a review break doesn’t start it')
  resume()
  assert.equal(timer.state.running, true)
})

test('a new deck logs the old one and loads its own time', async () => {
  const time = clock()
  const logged = []
  const timer = createStudyTimer({
    load: async deck => (deck === 'Arabic' ? [{ day: studyDay(time.now()), minutes: 10 }] : []),
    log: async (deck, seconds) => { logged.push([deck, seconds]) },
    now: time.now, every: time.every, stopEvery: time.stopEvery
  })
  await timer.setDeck('Vocabulary')
  timer.activity()
  time.advance(20)
  await timer.setDeck('Arabic')
  assert.deepEqual(logged, [['Vocabulary', 20]])
  assert.equal(timer.state.text, '10:00')
  assert.equal(timer.state.running, true, 'it keeps running for the new deck')
})

test('the toolbar streak: orange when today’s goal is met, grey until then, gone after a missed day', () => {
  const today = '2026-12-10'
  const state = badgeState({ today, streak: { current: 12, todayMet: true }, todayXp: 140, goal: { xp: 100 } })
  assert.deepEqual(badgeFor(state, today), { text: '12', color: '#f97316', title: 'Kelma: 12-day streak · today’s goal reached' })
  assert.equal(badgeFor({ ...state, todayMet: false, xp: 40 }, today).title, 'Kelma: 12-day streak · 60 XP to go today')
  assert.equal(badgeFor(state, '2026-12-11').color, '#6b7280', 'yesterday’s streak is alive today')
  assert.equal(badgeFor(state, '2026-12-12').text, '', 'a missed day ends it')
  assert.equal(badgeFor({ ...state, enabled: false }, today).text, '')
  assert.equal(dayBefore('2026-03-01'), '2026-02-28')
})

test('the progress rules are kelma.tech’s, line for line', async () => {
  const { readFile } = await import('node:fs/promises')
  const ours = await readFile(new URL('../extension/lib/progress.js', import.meta.url), 'utf8')
  const site = await readFile(new URL('../../anki_ai_frontend/src/utils/progress.js', import.meta.url), 'utf8').catch(() => null)
  if (site === null) return // kelma.tech's repository isn't beside this one
  assert.equal(ours.slice(ours.indexOf('\n') + 1), site)
})
