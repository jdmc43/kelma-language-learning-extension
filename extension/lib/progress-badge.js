import { studyDay } from './study-timer.js'

// The learner's streak on the toolbar button (Kelma accounts, as Kelma Media
// Helper showed it): the number of days, orange once today's goal is reached,
// grey while it isn't yet. Kept in storage so the button still shows it after
// the browser restarts; a streak older than yesterday is gone from the button.
export const BADGE_KEY = 'lle.progressBadge'
export const DEFAULT_TITLE = 'Kelma Language Learning Extension'
const ORANGE = '#f97316'
const GREY = '#6b7280'

export const dayBefore = day => new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** What Kelma's /user/progress says, as kept: { day, streak, todayMet, xp, goal, enabled }. */
export function badgeState(progress, now = Date.now()) {
  if (!progress || typeof progress !== 'object') return null
  return {
    day: String(progress.today || studyDay(now)),
    streak: Math.max(0, Number(progress.streak?.current) || 0),
    todayMet: progress.streak?.todayMet === true,
    xp: Math.max(0, Number(progress.todayXp) || 0),
    goal: Math.max(0, Number(progress.goal?.xp) || 0),
    enabled: progress.enabled !== false
  }
}

/** The button for a kept state on a given day: { text, color, title }. */
export function badgeFor(state, today = studyDay()) {
  const none = { text: '', color: null, title: DEFAULT_TITLE }
  if (!state || state.enabled === false) return none
  let { streak, todayMet, xp, goal } = state
  if (state.day !== today) {
    // Yesterday's streak is alive until today ends (today's goal not reached yet).
    if (state.day !== dayBefore(today) || !state.todayMet) return none
    todayMet = false
    xp = 0
  }
  if (!streak && !todayMet) return { text: '', color: null, title: `Kelma: reach ${goal || 100} XP today to start a streak` }
  const title = todayMet
    ? `Kelma: ${streak}-day streak · today’s goal reached`
    : `Kelma: ${streak}-day streak · ${Math.max(0, goal - xp)} XP to go today`
  return { text: streak > 999 ? '999+' : String(streak), color: todayMet ? ORANGE : GREY, title }
}
