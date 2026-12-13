// The page's own player, for what the video element can't do: seeking on Netflix
// (its player stops with an error when the element is moved), and the audio
// tracks of Netflix, YouTube (original and dubbed audio) and any video that lists
// them. Runs in the page's own world next to the line's script
// (subtitle-overlay.js), which asks with window messages:
//   { kelma: 'player', type: 'seek', time } (seconds)
//   { kelma: 'player', type: 'audio-tracks', id } → { kelma: 'player-reply', id, tracks: [{ id, label, lang, current }] }
//   { kelma: 'player', type: 'set-audio-track', id, track } → reply { ok }
;(() => {
  if (window.__kelmaPagePlayer) return
  window.__kelmaPagePlayer = true

  function netflixPlayer() {
    try {
      const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer
      const ids = api?.getAllPlayerSessionIds?.() || []
      const id = ids.find(value => String(value).startsWith('watch')) || ids[0]
      return id ? api.getVideoPlayerBySessionId(id) : null
    } catch { return null }
  }
  const youtubePlayer = () => {
    const player = document.getElementById('movie_player')
    return player && typeof player.getAvailableAudioTracks === 'function' ? player : null
  }
  const largestVideo = () => [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null

  function tracks() {
    const netflix = netflixPlayer()
    if (netflix?.getAudioTrackList) {
      const current = netflix.getAudioTrack?.()
      return (netflix.getAudioTrackList() || []).map(track => ({
        id: String(track.trackId ?? track.id ?? ''),
        label: String(track.displayName || track.language || track.bcp47 || 'Audio'),
        lang: String(track.bcp47 || track.language || ''),
        current: Boolean(current && (current === track || (current.trackId ?? current.id) === (track.trackId ?? track.id)))
      })).filter(track => track.id)
    }
    const youtube = youtubePlayer()
    if (youtube) {
      const info = track => { try { return track.getLanguageInfo?.() || null } catch { return null } }
      const idOf = track => String(track?.id ?? info(track)?.getId?.() ?? '')
      const current = idOf(youtube.getAudioTrack?.())
      return (youtube.getAvailableAudioTracks() || []).map(track => ({
        id: idOf(track),
        label: String(info(track)?.getName?.() || track.displayName || track.name || idOf(track) || 'Audio'),
        lang: String(info(track)?.getId?.() || idOf(track)).split('.')[0],
        current: idOf(track) === current
      })).filter(track => track.id)
    }
    const list = largestVideo()?.audioTracks
    if (list && list.length) {
      return Array.from(list, (track, i) => ({ id: String(track.id || i), label: String(track.label || track.language || `Track ${i + 1}`), lang: String(track.language || ''), current: track.enabled }))
    }
    return []
  }

  function setTrack(id) {
    const netflix = netflixPlayer()
    if (netflix?.getAudioTrackList) {
      const track = (netflix.getAudioTrackList() || []).find(item => String(item.trackId ?? item.id) === id)
      if (!track) return false
      netflix.setAudioTrack(track)
      return true
    }
    const youtube = youtubePlayer()
    if (youtube) {
      const track = (youtube.getAvailableAudioTracks() || []).find(item => String(item?.id ?? item?.getLanguageInfo?.()?.getId?.()) === id)
      return Boolean(track && youtube.setAudioTrack(track) !== false)
    }
    const list = largestVideo()?.audioTracks
    if (!list) return false
    let found = false
    Array.from(list).forEach((track, i) => { const on = String(track.id || i) === id; track.enabled = on; found ||= on })
    return found
  }

  function seek(time) {
    const netflix = netflixPlayer()
    if (netflix?.seek) { netflix.seek(Math.max(0, Math.round(time * 1000))); return true }
    return false
  }

  window.addEventListener('message', event => {
    const message = event.data
    if (event.source !== window || message?.kelma !== 'player') return
    const reply = body => window.postMessage({ kelma: 'player-reply', id: message.id, ...body }, location.origin)
    try {
      if (message.type === 'caps') reply({ seeks: Boolean(netflixPlayer()?.seek) })
      else if (message.type === 'seek' && Number.isFinite(message.time)) reply({ ok: seek(message.time) })
      else if (message.type === 'audio-tracks') reply({ tracks: tracks() })
      else if (message.type === 'set-audio-track') reply({ ok: setTrack(String(message.track)) })
    } catch (err) {
      reply({ error: String(err?.message || err) })
    }
  })
})()
