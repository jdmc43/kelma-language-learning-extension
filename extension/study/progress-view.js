// The learner's progress (Kelma accounts), as kelma.tech shows it: the studied
// language's three flames (immersion red, reviews blue, new lemmas purple),
// today's immersion goal, the level, today's XP and quests; celebrations once
// each. The rules are kelma.tech's own (lib/progress.js).
import {
  FLAMES, FLAME_KEYS, flameGoal, flameState, flameStreaks, flameSurplus, flameToday, languageEntry, milestoneText, pickCelebrations
} from '../lib/progress.js'

const $ = id => document.getElementById(id)
const RADIUS = 9
const CIRCLE = 2 * Math.PI * RADIUS

export function createProgressView({ storage, onCelebrate }) {
  let progress = null
  let language = ''

  const entry = () => languageEntry(progress, language)
  const streaks = () => flameStreaks(progress, entry()?.language || '')

  function renderStrip() {
    const button = $('progress-button')
    button.hidden = !progress || progress.enabled === false
    if (button.hidden) return
    const flames = streaks()
    const parts = []
    for (const key of FLAME_KEYS) {
      const streak = flames[key]
      const flame = button.querySelector(`[data-flame="${key}"]`)
      flame.hidden = !streak
      if (!streak) continue
      flame.dataset.state = flameState(streak)
      flame.querySelector('.flame-count').textContent = String(streak.current || 0)
      parts.push(`${FLAMES[key].label}: ${streak.current || 0}-day streak (${flameToday(key, streak, progress)})`)
    }
    const today = flames.immersion?.today
    const goal = button.querySelector('.goal')
    goal.hidden = !today?.goalMinutes
    if (today?.goalMinutes) {
      const share = Math.min(1, (Number(today.minutes) || 0) / today.goalMinutes)
      $('goal-arc').setAttribute('stroke-dasharray', `${(share * CIRCLE).toFixed(2)} ${CIRCLE.toFixed(2)}`)
      $('goal-text').textContent = `${today.minutes || 0}/${today.goalMinutes} min`
      goal.classList.toggle('met', Boolean(flames.immersion?.todayMet))
    }
    const of = entry()?.streaks ? `${entry().language} · ` : ''
    button.title = `${of}${parts.join(' · ')}`
    button.setAttribute('aria-label', `Your progress. ${button.title}`)
  }

  function renderSheet() {
    if (!progress) return
    const flames = streaks()
    $('progress-language').textContent = entry()?.streaks ? entry().language : ''
    const rows = []
    for (const key of FLAME_KEYS) {
      const streak = flames[key]
      if (!streak) continue
      const row = document.createElement('li')
      row.className = 'flame-row'
      const flame = document.createElement('span')
      flame.className = 'flame'
      flame.dataset.flame = key
      flame.dataset.state = flameState(streak)
      flame.innerHTML = '<svg class="ico"><use href="#i-fire"/></svg>'
      const title = document.createElement('strong')
      const best = streak.best > streak.current ? ` · best ${streak.best}` : ''
      title.textContent = `${FLAMES[key].label} · ${streak.current || 0}-day streak${best}`
      const today = document.createElement('span')
      today.className = 'fine'
      today.textContent = flameToday(key, streak, progress)
      const goal = document.createElement('span')
      goal.className = 'fine'
      goal.textContent = [flameGoal(key, streak), flameSurplus(key, streak)].filter(Boolean).join(' · ') || FLAMES[key].what
      row.append(flame, title, today, goal)
      rows.push(row)
    }
    $('progress-flames').replaceChildren(...rows)
    const repair = flames.immersion?.repair
    $('progress-repair').hidden = !repair
    if (repair) $('progress-repair').textContent = `${repair.needed} minutes of immersion today bring back your ${repair.previous}-day streak.`

    const level = entry()?.level
    $('progress-level-group').hidden = !level
    if (level) {
      const name = document.createElement('p')
      name.className = 'strong'
      name.textContent = `${level.key} · ${level.name}`
      const bar = document.createElement('div')
      bar.className = 'level-bar'
      const fill = document.createElement('span')
      fill.style.width = `${Math.round(Math.max(0, Math.min(1, Number(level.progress) || 0)) * 100)}%`
      bar.append(fill)
      const next = document.createElement('p')
      next.className = 'fine'
      next.textContent = level.next?.key
        ? `${Math.round((Number(level.progress) || 0) * 100)}% of the way to ${level.next.key} (${level.frameworkName || 'estimated'}, estimated from your words)`
        : `${level.frameworkName || ''} level, estimated from your words`.trim()
      $('progress-level').replaceChildren(name, bar, next)
    }

    $('progress-xp').textContent = `${(progress.todayXp || 0).toLocaleString()} of ${(progress.goal?.xp || 0).toLocaleString()} XP today`
    $('progress-quests').replaceChildren(...(progress.quests || []).map(quest => {
      const item = document.createElement('li')
      item.textContent = quest.label
      item.classList.toggle('done', quest.done === true)
      return item
    }))
  }

  // Milestones, goals and lit flames, each once (kept per account in this browser).
  async function celebrate(owner) {
    if (!progress || progress.enabled === false) return
    const key = `lle.celebrated:${owner}`
    const stored = (await storage.get(key).catch(() => ({})))[key]
    const picked = pickCelebrations(progress, Array.isArray(stored) ? stored : [], { firstVisit: !Array.isArray(stored) })
    await storage.set({ [key]: picked.seen.slice(-200) }).catch(() => {})
    for (const item of [...picked.show, ...picked.toasts]) {
      const text = milestoneText(item)
      if (!text?.title) continue
      const title = /[.!?]$/.test(text.title) ? text.title : `${text.title}.`
      onCelebrate(text.body ? `${title} ${text.body}` : title)
    }
  }

  return {
    get progress() { return progress },
    set(next, studied) {
      progress = next || null
      language = studied || ''
      renderStrip()
      if ($('progress-dialog').open) renderSheet()
    },
    language(studied) {
      language = studied || ''
      renderStrip()
    },
    open() {
      if (!progress) return
      renderSheet()
      $('progress-dialog').showModal()
    },
    celebrate,
    /** For the toolbar button: the studied language's immersion flame (its goal as XP, 10 a minute). */
    badge() {
      if (!progress) return null
      const flame = streaks().immersion
      const today = flame?.today
      return {
        today: progress.today,
        todayXp: today?.goalMinutes ? (Number(today.minutes) || 0) * 10 : progress.todayXp,
        goal: { xp: today?.goalMinutes ? today.goalMinutes * 10 : progress.goal?.xp },
        streak: { current: flame?.current ?? progress.streak?.current, todayMet: flame?.todayMet ?? progress.streak?.todayMet },
        enabled: progress.enabled
      }
    }
  }
}
