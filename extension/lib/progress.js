// From kelma.tech (anki_ai_frontend src/utils/progress.js); keep the rules the same.
// Kelma progress on the web and in the Media Helper's Study: what the server's
// /user/progress returns, put into words, plus how much of a video the learner
// understands (comprehension) from the word states Kelma already shows.
// See KELMA_GAMIFICATION_RESEARCH.md for why each mechanic is here.

// Share of a video's word occurrences the learner knows, and how it feels to
// watch. Known: young and mature words, and ignored ones (names, sounds).
// For TV, 95% coverage gives adequate comprehension and 80% the minimum
// (Lexical coverage in L1 and L2 viewing comprehension, SSLA 2024).
export const COMPREHENSION_LEVELS = Object.freeze([
  { min: 95, key: 'comfortable', label: 'Comfortable', hint: 'You can follow this with ease.' },
  { min: 80, key: 'stretch', label: 'Stretch', hint: 'The sweet spot: enough to follow, plenty to learn.' },
  { min: 0, key: 'challenging', label: 'Challenging', hint: 'Many new words: try something easier, or make cards as you go.' }
])
export const COMPREHENSION_MIN_WORDS = 30

export function coverageComprehension(coverage) {
  const known = (Number(coverage?.mature) || 0) + (Number(coverage?.young) || 0) + (Number(coverage?.ignore) || 0)
  return knownShareComprehension({ total: coverage?.total, known, learning: coverage?.learning })
}

// The same from counted words (utils/comprehension.js comprehensionOf): a text.
export function knownShareComprehension({ total, known, learning } = {}) {
  const words = Number(total) || 0
  if (words < COMPREHENSION_MIN_WORDS) return null
  const knownWords = Number(known) || 0
  const pct = Math.min(100, Math.round((knownWords / words) * 100))
  return { pct, known: knownWords, total: words, learning: Number(learning) || 0, ...comprehensionLevel(pct) }
}

export function comprehensionLevel(pct) {
  return COMPREHENSION_LEVELS.find((entry) => pct >= entry.min) || COMPREHENSION_LEVELS.at(-1)
}

// "Best for you": videos in the stretch zone first (closest to 90% known),
// then comfortable ones, then challenging ones, then those not measured.
export function bestForYouRank(pct) {
  if (!Number.isFinite(pct)) return 4
  const key = comprehensionLevel(pct).key
  if (key === 'stretch') return 1 + Math.abs(pct - 90) / 100
  if (key === 'comfortable') return 2 + (pct - 95) / 100
  return 3 + (80 - pct) / 100
}

// "84% → 91%" when the learner understands more of a video than the first time.
export function comprehensionGain(record, pct) {
  const first = Number(record?.first)
  if (!Number.isFinite(first) || !Number.isFinite(pct) || pct <= first) return null
  return { first, now: pct, gain: pct - first, since: record?.firstDay || '' }
}

export function formatMinutes(seconds) {
  const minutes = Math.floor((Number(seconds) || 0) / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
}

// "82 days", "about 4 months", "about 2.5 years".
export function formatDuration(days) {
  const n = Math.max(0, Math.round(Number(days) || 0))
  if (n <= 60) return `${n} ${n === 1 ? 'day' : 'days'}`
  if (n <= 730) return `about ${Math.round(n / 30.44)} months`
  return `about ${Math.round((n / 365.25) * 10) / 10} years`
}

// "Mar 26, 2027".
export function formatDay(day) {
  const time = Date.parse(`${day}T12:00:00Z`)
  return Number.isFinite(time) ? new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''
}

export function formatHours(hours) {
  const value = Number(hours) || 0
  return value >= 100 ? `${Math.round(value).toLocaleString('en-US')} h` : `${Math.round(value * 10) / 10} h`
}

const plural = (count, one, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`

// The three flames of each language: immersion (red), the day's review
// finished (blue), new lemmas (purple). Colours are set directly (the theme
// turns Tailwind's blues green).
export const FLAMES = Object.freeze({
  immersion: { key: 'immersion', label: 'Immersion', color: '#ef4444', soft: 'rgba(239,68,68,0.14)', what: 'Reach your immersion goal in the language (watching, reading, listening)' },
  reviews: { key: 'reviews', label: 'Reviews', color: '#3b82f6', soft: 'rgba(59,130,246,0.14)', what: 'Finish the day\'s review: every card Kelma Review serves for the language, new and due' },
  words: { key: 'words', label: 'New lemmas', color: '#a855f7', soft: 'rgba(168,85,247,0.14)', what: 'Reach your new-lemma goal in the language (10 a day unless you choose): deposit cards for new words (or mark them) — new words, not new forms of ones you have' }
})
export const FLAME_KEYS = Object.freeze(['immersion', 'reviews', 'words'])

// A language's three streaks (else the main language's; older servers: the one
// streak is immersion).
export function flameStreaks(progress, language = '') {
  const wanted = String(language || '').trim().toLowerCase()
  const entry = wanted ? (progress?.languages || []).find((item) => item.language.toLowerCase() === wanted && item.streaks) : null
  const streaks = entry?.streaks || progress?.streaks || {}
  const fallback = progress?.streak ? { immersion: progress.streak } : {}
  return Object.fromEntries(FLAME_KEYS.map((key) => [key, streaks[key] || fallback[key] || null]))
}

// The languages the panel has a tab for: any streak so far, study in the last
// two weeks, or known lemmas (a level to show).
export function flameLanguages(progress) {
  return (progress?.languages || []).filter((entry) => entry.streaks && (
    FLAME_KEYS.some((key) => (entry.streaks[key]?.current || 0) > 0 || (entry.streaks[key]?.best || 0) > 0) ||
    entry.recentSeconds > 0 || (entry.known || 0) > 0
  ))
}

// One flame today: 'lit' (done today), 'risk' (a streak to keep, not done yet),
// 'rest' (nothing to do today), 'out' (no streak).
export function flameState(streak) {
  if (!streak) return 'out'
  if (streak.todayMet) return 'lit'
  if (streak.todayState === 'rest') return (streak.current || 0) > 0 ? 'rest' : 'out'
  return (streak.current || 0) > 0 || streak.repair ? 'risk' : 'out'
}

// What's left today for a flame, in words.
export function flameToday(key, streak, progress) {
  if (!streak) return ''
  const today = streak.today || {}
  if (key === 'immersion') {
    const goal = today.goalMinutes || progress?.goal?.minutes || 0
    const minutes = today.minutes || 0
    const used = surplusUsedToday(streak, minutes, goal)
    if (used > 0) return `${minutes} / ${goal} min${streak.todayMet ? '' : ' today'} · ${used.toLocaleString()} from surplus`
    return streak.todayMet ? `${minutes} / ${goal} min · done` : `${minutes} / ${goal} min today`
  }
  if (key === 'reviews') {
    if (streak.exact === false) return streak.todayMet ? 'Reviewed today' : 'Review today to keep it'
    if (streak.todayState === 'rest') return 'Nothing to review today'
    if (streak.todayMet) return `Review finished (${(today.served || 0).toLocaleString()})`
    return `${(today.left || 0).toLocaleString()} of ${(today.served || 0).toLocaleString()} left today`
  }
  const goal = today.goal || 1
  const added = today.added || 0
  const used = surplusUsedToday(streak, added, goal)
  const done = used > 0 ? `${streak.todayMet ? '' : ' today'} · ${used.toLocaleString()} from surplus` : streak.todayMet ? ' · done' : ' today'
  return `${added.toLocaleString()} / ${goal.toLocaleString()} new ${goal === 1 ? 'lemma' : 'lemmas'}${done}`
}

// The part of today's goal the surplus carried in pays (the API says; else
// worked out from today's amount).
function surplusUsedToday(streak, amount, goal) {
  const surplus = streak?.surplus
  if (!surplus) return 0
  if (Number.isFinite(Number(surplus.usedToday))) return Math.max(0, Number(surplus.usedToday))
  return Math.min(Math.max(0, Number(surplus.carriedIn) || 0), Math.max(0, goal - amount))
}

// Surplus (immersion and new lemmas, not reviews): what is left of it for the
// next days after today's goal (up to a week of the goal), in words; "none"
// once today used it all.
export function flameSurplus(key, streak) {
  const surplus = streak?.surplus
  if (key === 'reviews' || !surplus) return ''
  const ahead = Number(surplus.ahead) || 0
  if (ahead <= 0) return (Number(surplus.carriedIn) || 0) > 0 ? 'Surplus left: none' : ''
  const days = Number(surplus.daysAhead) || 0
  const covers = days >= 1 ? ` · covers ${days} day${days === 1 ? '' : 's'}` : ''
  return key === 'immersion'
    ? `Surplus left: ${ahead.toLocaleString()} min${covers}`
    : `Surplus left: ${ahead.toLocaleString()} ${ahead === 1 ? 'lemma' : 'lemmas'}${covers}`
}

// A flame's goal and tier in words: "Regular · ~59 reviews a day".
export function flameGoal(key, streak) {
  if (!streak) return ''
  const tier = streak.tier?.label ? `${streak.tier.label} · ` : ''
  if (key === 'immersion') return streak.today?.goalMinutes ? `${tier}${streak.today.goalMinutes} min a day` : ''
  if (key === 'reviews') {
    if (streak.exact === false) return 'Kelma Review not connected'
    return streak.size ? `${tier}~${streak.size.toLocaleString()} reviews a day` : 'No reviews lately'
  }
  // The language's new-lemma goal.
  const goal = Number(streak.today?.goal) || 0
  return goal ? `${tier}${goal.toLocaleString()} new ${goal === 1 ? 'lemma' : 'lemmas'} a day` : ''
}

// A milestone as the learner reads it.
export function milestoneText(milestone) {
  const value = Number(milestone?.value) || 0
  switch (milestone?.kind) {
    case 'streak': {
      const flame = FLAMES[milestone.streak] || null
      const of = milestone.language ? `${milestone.language} ` : ''
      const what = { immersion: `of ${of}immersion`, reviews: `of ${of}reviews finished`, words: `of new ${of}lemmas` }[milestone.streak] || ''
      return { title: `${plural(value, 'day')} ${what ? `${what} ` : ''}in a row!`, body: value >= 30 ? 'A real habit. Keep the fire going.' : 'Come back tomorrow to keep it going.', icon: 'flame', color: flame?.color || '' }
    }
    case 'flame': {
      const flame = FLAMES[milestone.streak] || FLAMES.immersion
      const of = milestone.language ? `${milestone.language} ` : ''
      const title = milestone.streak === 'reviews' ? `${of}review finished for today` : `${of}new lemmas for today: done`
      return { title: title.replace(/^./, (c) => c.toUpperCase()), body: milestone.value > 0 ? `${flame.label} streak: ${plural(milestone.value, 'day')}.` : '', icon: 'flame', color: flame.color }
    }
    case 'level': return { title: `${milestone.value} in ${milestone.language}`, body: 'Your estimated level went up: the words you know reached it.', icon: 'level' }
    case 'hours': return { title: `${plural(value, 'hour')} of ${milestone.language}`, body: 'Every hour of listening and reading counts.', icon: 'clock' }
    case 'words': return { title: `${value.toLocaleString()} ${milestone.language} lemmas known`, body: 'Your vocabulary keeps growing.', icon: 'words' }
    case 'goal': return { title: 'Immersion goal reached!', body: milestone.streak > 0 ? `Your immersion streak: ${plural(milestone.streak, 'day')}.` : 'Come back tomorrow to start a streak.', icon: 'goal', color: FLAMES.immersion.color }
    case 'repaired': return { title: 'Immersion streak repaired!', body: `Your ${value.toLocaleString()}-day streak is back.`, icon: 'flame', color: FLAMES.immersion.color }
    case 'quest': return { title: 'Quest complete', body: milestone.label || '', icon: 'goal' }
    case 'quests': return { title: 'All quests done!', body: 'Three for three today. See you tomorrow for new ones.', icon: 'goal' }
    default: return { title: 'Well done!', body: '', icon: 'goal' }
  }
}

/**
 * What to celebrate now: milestones the learner hasn't been shown, plus
 * today's goal. The first time on a device, earlier milestones are only noted
 * (not celebrated), so nobody gets a pile of old confetti.
 * @returns {{ show: Array, seen: string[] }}
 */
export function pickCelebrations(progress, seenIds, { firstVisit = false } = {}) {
  if (!progress?.today) return { show: [], toasts: [], seen: [...(seenIds || [])] }
  const seen = new Set(seenIds || [])
  const show = []
  for (const milestone of progress.milestones || []) {
    if (seen.has(milestone.id)) continue
    seen.add(milestone.id)
    if (firstVisit && milestone.day !== progress.today) continue
    if (milestone.day >= dayBefore(progress.today)) show.push(milestone)
  }
  const flames = flameStreaks(progress)
  const goalId = `goal-${progress.today}`
  if (flames.immersion?.todayMet && !seen.has(goalId)) {
    seen.add(goalId)
    show.unshift({ id: goalId, kind: 'goal', day: progress.today, streak: flames.immersion.current })
  }
  // A review finished, the day's new lemmas: a small note, once a day each, per language.
  const sets = (progress.languages || []).filter((entry) => entry.streaks).map((entry) => [entry.language, entry.streaks])
  for (const [language, streaks] of sets.length ? sets : [['', flames]]) {
    for (const key of ['reviews', 'words']) {
      const id = `flame-${key}-${language ? `${language}-` : ''}${progress.today}`
      if (streaks[key]?.todayMet && !seen.has(id)) {
        seen.add(id)
        show.push({ id, kind: 'flame', streak: key, ...(language ? { language } : {}), value: streaks[key].current || 0, day: progress.today })
      }
    }
  }
  // Yesterday repaired today (twice the goal earned).
  const yesterday = (progress.calendar || []).find((entry) => entry.day === dayBefore(progress.today))
  const repairedId = `repaired-${yesterday?.day}`
  if (yesterday?.state === 'repaired' && !seen.has(repairedId)) {
    seen.add(repairedId)
    show.unshift({ id: repairedId, kind: 'repaired', value: progress.streak?.current || 0, day: progress.today })
  }
  // Streak milestones first after the goal; at most three at once.
  const order = { goal: 0, repaired: 1, quests: 2, streak: 3, level: 4, words: 5, hours: 6, quest: 7, flame: 8 }
  show.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))
  // A single quest or a lit flame is a small toast; the rest are celebrations (at most three at once).
  const small = (item) => item.kind === 'quest' || item.kind === 'flame'
  return {
    show: show.filter((item) => !small(item)).slice(0, 3),
    toasts: show.filter(small),
    seen: [...seen].slice(-400)
  }
}

function dayBefore(day) {
  const time = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(time) ? new Date(time - 86400000).toISOString().slice(0, 10) : day
}

// The language to show (level, flames): the one being studied, else today's
// most studied, else the main one (the server's), else the most studied overall.
export function languageEntry(progress, language = '') {
  const list = progress?.languages || []
  if (!list.length) return null
  const wanted = String(language || '').trim().toLowerCase()
  const exact = list.find((entry) => entry.language.toLowerCase() === wanted)
  if (exact) return exact
  const today = list.reduce((best, entry) => ((entry.todaySeconds || 0) > (best?.todaySeconds || 0) ? entry : best), null)
  const primary = list.find((entry) => entry.language === progress?.primaryLanguage)
  return today || primary || list[0]
}

// A day of one flame in the calendar.
export const CALENDAR_STATES = Object.freeze({
  met: { label: 'Done' },
  surplus: { label: 'Covered by surplus' },
  frozen: { label: 'Streak freeze used' },
  repaired: { label: 'Repaired' },
  rest: { label: 'Nothing due' },
  missed: { label: 'Missed' },
  short: { label: 'Some, not enough' },
  pending: { label: 'Today, not yet' },
  none: { label: 'None' }
})
// A calendar day's state for a flame ('surplus' when the day was kept by surplus
// from the days before).
export function dayFlameState(cell, key) {
  if (cell?.[`${key}Surplus`]) return 'surplus'
  return cell?.[key] || (key === 'immersion' ? cell?.state : 'none') || 'none'
}
// The dot for a flame's day: its colour when done or repaired (paler when kept by
// surplus), faint when a
// freeze kept it or nothing was due, grey otherwise.
export function calendarDotStyle(key, state) {
  const flame = FLAMES[key]
  if (!flame) return {}
  if (state === 'met' || state === 'repaired') return { backgroundColor: flame.color }
  if (state === 'surplus') return { backgroundColor: flame.color, opacity: 0.45 }
  if (state === 'frozen') return { backgroundColor: flame.soft, boxShadow: `inset 0 0 0 1.5px ${flame.color}` }
  if (state === 'rest') return { backgroundColor: flame.soft }
  if (state === 'pending') return { boxShadow: `inset 0 0 0 1.5px ${flame.color}` }
  return {}
}

// A study session's recap: what changed between the progress when the timer
// started and when it stopped. Null when there is nothing worth a recap.
export const RECAP_MIN_SECONDS = 5 * 60
export function sessionRecap(before, after, elapsedSeconds) {
  if (!before || !after || before.today !== after.today) return null
  const xp = (Number(after.todayXp) || 0) - (Number(before.todayXp) || 0)
  if (elapsedSeconds < RECAP_MIN_SECONDS || xp <= 0) return null
  const a = after.todayActivity || {}
  const b = before.todayActivity || {}
  const diff = (key) => Math.max(0, (Number(a[key]) || 0) - (Number(b[key]) || 0))
  return {
    xp,
    minutes: Math.round(diff('studySeconds') / 60),
    reviewMinutes: Math.round(diff('reviewSeconds') / 60),
    cards: diff('cards'),
    sceneCards: diff('sceneCards'),
    words: diff('knownGained'),
    streak: Number(after.streak?.current) || 0,
    goalReached: !before.streak?.todayMet && !!after.streak?.todayMet,
    questsDone: (after.quests || []).filter((quest) => quest.done).length - (before.quests || []).filter((quest) => quest.done).length
  }
}

export function recapParts(recap) {
  if (!recap) return []
  const parts = [`+${recap.xp} XP`]
  if (recap.minutes) parts.push(`${recap.minutes} min`)
  if (recap.reviewMinutes) parts.push(`${recap.reviewMinutes} min of reviews`)
  if (recap.cards) parts.push(recap.sceneCards ? `${recap.cards} ${recap.cards === 1 ? 'card' : 'cards'} (${recap.sceneCards} from scenes)` : `${recap.cards} ${recap.cards === 1 ? 'card' : 'cards'}`)
  if (recap.words) parts.push(`${recap.words} new ${recap.words === 1 ? 'word' : 'words'}`)
  if (recap.questsDone > 0) parts.push(`${recap.questsDone} ${recap.questsDone === 1 ? 'quest' : 'quests'}`)
  return parts
}
