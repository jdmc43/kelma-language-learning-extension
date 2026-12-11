// Review breaks (Kelma accounts), as in Kelma Media Helper: kelma.tech's own
// review breaks (/review-breaks?embed=1: the countdown, the settings, the break
// itself, on Kelma's review scheduler) in a frame. It counts down while the
// study timer runs, shows as a slim strip while breaks are on, and takes the
// whole panel during a break or its settings, while the video and the timer
// wait. Until kelma.tech has the page, nothing shows.
const KELMA = 'https://kelma.tech'
const $ = id => document.getElementById(id)

export function createReviewBreaks({ onActive }) {
  const frame = $('review-breaks')
  let ready = false
  let enabled = false
  let expanded = false
  let immersion = { active: false, deck: '' }

  const post = message => frame.contentWindow?.postMessage({ source: 'kelma-panel', ...message }, KELMA)
  function render() {
    frame.hidden = !ready || (!enabled && !expanded)
    frame.classList.toggle('expanded', expanded)
    $('review-breaks-group').hidden = !ready
  }

  addEventListener('message', event => {
    if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== KELMA || event.data?.source !== 'kelma-embed') return
    const message = event.data
    if (message.type === 'review-breaks-ready') {
      ready = message.signedIn === true
      enabled = message.enabled === true
      post({ type: 'immersion', ...immersion })
    } else if (message.type === 'review-breaks-status') {
      enabled = message.enabled === true
    } else if (message.type === 'review-breaks-expand') {
      expanded = message.expanded === true
    } else if (message.type === 'review-break') {
      onActive(message.active === true)
    }
    render()
  })

  return {
    /** A Kelma account: the page loads (once). */
    load() {
      if (!frame.getAttribute('src')) frame.src = `${KELMA}/review-breaks?embed=1`
    },
    /** Signed out or another account: the page starts again when asked. */
    reset() {
      ready = enabled = expanded = false
      frame.removeAttribute('src')
      render()
    },
    /** Whether study time runs, and the deck studied. */
    immersion(active, deck) {
      if (active === immersion.active && deck === immersion.deck) return
      immersion = { active: Boolean(active), deck: String(deck || '') }
      if (ready) post({ type: 'immersion', ...immersion })
    },
    openSettings() {
      if (!ready) return
      post({ type: 'review-breaks-settings' })
    }
  }
}
