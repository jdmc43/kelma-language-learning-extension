// A card's stage, as Kelma Review names and colours it (CardStages.kt), so a word and its
// card look the same in every Kelma app:
//   unreviewed  no schedule yet (never reviewed)                       blue
//   inreview    in its review steps (learning, relearning)             orange
//   memorizing  in review, scheduled under 21 days apart               violet
//   stable      in review, 21 days apart or more (Anki's "mature")     green

export const STAGES = ['unreviewed', 'inreview', 'memorizing', 'stable']
export const STAGE_LABELS = { unreviewed: 'Unreviewed', inreview: 'In Review', memorizing: 'Memorizing', stable: 'Stable', ignored: 'Ignored' }
export const STAGE_COLORS = { unreviewed: '#60A5FA', inreview: '#FB923C', memorizing: '#A78BFA', stable: '#34D399' }
export const STABLE_INTERVAL_DAYS = 21

/**
 * @param {{ phase?: 'new'|'learning'|'review'|'relearning', scheduledDays?: number } | null | undefined} schedule
 *   a card's schedule (null or phase 'new': never reviewed)
 * @returns {'unreviewed'|'inreview'|'memorizing'|'stable'}
 */
export function cardStage(schedule) {
  if (!schedule || !schedule.phase || schedule.phase === 'new') return 'unreviewed'
  if (schedule.phase !== 'review') return 'inreview'
  return (Number(schedule.scheduledDays) || 0) >= STABLE_INTERVAL_DAYS ? 'stable' : 'memorizing'
}

/** The further of two stages (unreviewed < inreview < memorizing < stable). */
export function furtherStage(a, b) {
  if (!a) return b || null
  if (!b) return a
  return STAGES.indexOf(a) >= STAGES.indexOf(b) ? a : b
}
