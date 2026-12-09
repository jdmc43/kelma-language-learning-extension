// Serialized by scripting.executeScript into the active tab's isolated world.
// No account credentials, OpenRouter key, or deck content enter that world.
export async function videoAction(action, cue) {
  const video = [...document.querySelectorAll('video')]
    .filter(item => item.readyState >= 2 && item.videoWidth && item.getBoundingClientRect().width > 0)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
  if (!video) return { error: 'No playable video found in the main page. Embedded players are not supported in this build.' }
  if (video.mediaKeys) return { error: 'Protected video cannot be captured.' }
  if (!Number.isFinite(video.duration) || cue.start >= video.duration) return { error: 'This subtitle line is outside a seekable video.' }

  async function seek(time) {
    if (Math.abs(video.currentTime - time) < 0.025 && !video.seeking) return
    await new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); resolve() }
      const timer = setTimeout(() => {
        video.removeEventListener('seeked', done)
        reject(new Error('The player did not seek in time.'))
      }, 3500)
      video.addEventListener('seeked', done, { once: true })
      video.currentTime = time
    })
  }

  const original = { time: video.currentTime, paused: video.paused, rate: video.playbackRate, muted: video.muted }
  const warnings = []
  try {
    video.pause()
    if (action === 'seek') {
      await seek(cue.start)
      return {}
    }
    const end = Math.min(cue.end, video.duration)
    const stopAt = Math.min(end, cue.start + 12)
    if (stopAt < end) warnings.push('Audio is limited to the first 12 seconds.')
    await seek(cue.start + (stopAt - cue.start) / 2)
    let image = null
    try {
      const canvas = document.createElement('canvas')
      canvas.width = Math.min(640, video.videoWidth)
      canvas.height = Math.max(1, Math.round(canvas.width * video.videoHeight / video.videoWidth))
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
      image = canvas.toDataURL('image/jpeg', 0.8).split(',')[1] || null
    } catch { warnings.push('The browser did not allow a screenshot from this player.') }

    let audio = null
    let audioExt = null
    let captured
    let recorder
    try {
      await seek(cue.start)
      captured = (video.captureStream || video.mozCaptureStream)?.call(video)
      const tracks = captured?.getAudioTracks() || []
      if (!tracks.length) throw new Error('No audio track was made available by the player.')
      const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type))
      if (!mime) throw new Error('No supported audio recording format.')
      recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, audioBitsPerSecond: 64_000 })
      const chunks = []
      // Element capture is independent of speaker volume. Keep desktop playback silent.
      video.muted = true
      video.playbackRate = 1
      const blob = await new Promise((resolve, reject) => {
        let poll
        let timeout
        const cleanup = () => { clearInterval(poll); clearTimeout(timeout) }
        recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data) })
        recorder.addEventListener('stop', () => { cleanup(); resolve(new Blob(chunks, { type: mime })) }, { once: true })
        recorder.addEventListener('error', () => { cleanup(); reject(new Error('The browser could not record audio.')) }, { once: true })
        try { recorder.start() } catch (error) { reject(error); return }
        poll = setInterval(() => {
          if (video.currentTime >= stopAt || video.ended) recorder.stop()
        }, 25)
        timeout = setTimeout(() => { cleanup(); reject(new Error('Audio capture timed out.')) }, (stopAt - cue.start) * 1000 + 5000)
        video.play().catch(error => { cleanup(); reject(error) })
      })
      if (!blob.size || blob.size > 512 * 1024) throw new Error('Audio capture was empty or too large.')
      audio = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
      audioExt = mime.includes('webm') ? 'webm' : 'ogg'
    } catch {
      warnings.push('Audio capture unavailable for this player. You can still save the card.')
    } finally {
      if (recorder?.state === 'recording') recorder.stop()
      captured?.getTracks().forEach(track => track.stop())
    }
    return { image, audio, audioExt, warnings }
  } catch (error) {
    return { error: error.message }
  } finally {
    if (action === 'capture') {
      video.pause()
      await seek(original.time).catch(() => {})
      video.playbackRate = original.rate
      video.muted = original.muted
      if (!original.paused) await video.play().catch(() => {})
    }
  }
}
