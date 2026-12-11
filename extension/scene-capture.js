// "Use this scene": a frame of the video and the line's real audio, recorded
// while the line replays (start..end, video seconds).
//
// Used in two ways:
// - Study (player.js): the video on the page the learner studies, YouTube
//   included. player.js passes its video element.
// - Immersion on kelma.tech with a YouTube video: the background worker runs
//   this function in every frame of the Kelma tab (scripting.executeScript);
//   only the embedded YouTube player's frame answers (request.hosts / .path).
//   It must therefore stay self-contained: no outside names.
//
// Never captured: ads (YouTube's player marks them; the line's times don't
// apply) and protected (DRM) video, whose frames are black and whose audio the
// browser doesn't let anyone record. Cards are then made as usual.
/* exported kelmaCaptureScene */
async function kelmaCaptureScene(request, element) {
  const start = Number(request?.start)
  const end = Number(request?.end)
  const wantAudio = request?.audio !== false
  let video = element || null
  if (!video) {
    if (request?.hosts && !new RegExp(request.hosts).test(location.hostname)) return null
    if (request?.path && !new RegExp(request.path).test(location.pathname)) return null
    if (request?.videoId && !location.pathname.includes(String(request.videoId))) return null
    const area = el => { const rect = el.getBoundingClientRect(); return rect.width * rect.height }
    const videos = [...document.querySelectorAll('video')].filter(el => !el.paused || area(el) > 0)
    videos.sort((a, b) => (Number(!b.paused) - Number(!a.paused)) || area(b) - area(a))
    video = videos[0] || null
    if (!video) return { error: 'No video in the player.' }
  }
  const adShowing = () => Boolean(video.closest?.('.ad-showing, .ad-interrupting'))
  if (video.mediaKeys) return { skipped: 'protected' }
  if (adShowing()) return { skipped: 'ad' }

  // The frame the learner is looking at, before the line replays.
  const result = {}
  const rect = video.getBoundingClientRect()
  if (video.videoWidth) {
    try {
      const scale = Math.min(1, 960 / video.videoWidth)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      const context = canvas.getContext('2d')
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      let lit = false
      for (let i = 0; i < data.length; i += 16) if (data[i] > 10 || data[i + 1] > 10 || data[i + 2] > 10) { lit = true; break }
      // Black: protected video (or nothing drawn yet); no picture then.
      if (lit) result.image = canvas.toDataURL('image/jpeg', 0.82)
    } catch {
      // The page may not read this video's frames (it comes from another site):
      // the worker crops a screenshot of the tab to the video instead.
      result.frameNeeded = true
      result.rect = { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
    }
  }
  // Long lines (podcasts) are recorded too, up to MAX_LINE_SECONDS; longer ones
  // keep the picture and say why there's no recording.
  const MAX_LINE_SECONDS = 45
  if (!wantAudio || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return result
  if (end - start > MAX_LINE_SECONDS) return { ...result, skipped: 'long' }

  // The line: replay it once at normal speed and record the element, with its
  // picture when the page lets us read it (the card's clip), else the sound only.
  const firefox = typeof video.captureStream !== 'function' && typeof video.mozCaptureStream === 'function'
  const supported = types => types.find(type => globalThis.MediaRecorder?.isTypeSupported?.(type)) || ''
  const audioMime = supported(['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'])
  // The picture can be recorded when the page may read its frames (a black frame
  // at this moment, like a fade, is fine; protected video returned earlier).
  const videoMime = request?.video === false || result.frameNeeded || !video.videoWidth
    ? '' : supported(['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'])
  if (!audioMime && !videoMime) return result
  let stream = null
  try { stream = firefox ? video.mozCaptureStream() : video.captureStream() } catch { return { ...result, missing: 'the browser won\'t let Kelma record this video' } }
  if (!stream) return { ...result, missing: 'the browser won\'t let Kelma record this video' }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const previousRate = video.playbackRate
  let context = null
  let recorder = null
  const release = () => {
    try { if (recorder && recorder.state !== 'inactive') recorder.stop() } catch {}
    video.pause()
    video.playbackRate = previousRate
    context?.close?.().catch?.(() => {})
    // Firefox plays the element's own audio again once nothing captures it.
    for (const track of stream.getTracks()) { try { track.stop() } catch {} }
  }
  try {
    const waitFor = async (test, ms) => {
      for (let waited = 0; waited < ms && !test(); waited += 50) await wait(50)
      return test()
    }
    // Why there's no recording (shown to the learner, logged by Kelma).
    const missing = reason => { release(); return { ...result, missing: reason } }
    video.playbackRate = 1
    video.currentTime = Math.max(0, start - 0.05)
    await new Promise(resolve => {
      const done = () => { video.removeEventListener('seeked', done); resolve() }
      video.addEventListener('seeked', done)
      setTimeout(done, 10000)
    })
    await video.play().catch(() => {})
    // Back at a long line's start, the site may have to load that part again
    // before it plays: wait for it (seconds, not a moment).
    if (!(await waitFor(() => !video.paused && video.readyState >= 3, 12000))) return missing('the video did not start playing again')
    // The audio track shows up once the video plays.
    if (!(await waitFor(() => stream.getAudioTracks().length > 0, 3000))) return missing('the video has no sound track to record')
    if (adShowing()) return missing('an ad started')
    const tracks = stream.getAudioTracks()
    const videoTracks = videoMime ? stream.getVideoTracks() : []
    // Firefox moves captured audio out of the element: play it from here.
    if (firefox) {
      try {
        context = new AudioContext()
        context.createMediaStreamSource(stream).connect(context.destination)
        if (context.state === 'suspended') void context.resume().catch(() => {})
      } catch {}
    }
    let mime = videoTracks.length ? videoMime : audioMime
    try {
      recorder = new MediaRecorder(new MediaStream([...tracks, ...videoTracks]), mime === audioMime
        ? { mimeType: mime, audioBitsPerSecond: 64000 }
        : { mimeType: mime, audioBitsPerSecond: 96000, videoBitsPerSecond: 1000000 })
    } catch {
      if (!audioMime) throw new Error('No recorder')
      mime = audioMime
      recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, audioBitsPerSecond: 64000 })
    }
    const chunks = []
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data) }
    const stopped = new Promise(resolve => { recorder.onstop = resolve; recorder.onerror = resolve })
    recorder.start()
    // Room for the site to pause and load more during the line.
    const until = Date.now() + (end - start) * 1000 + 10000
    while (!(video.currentTime >= end + 0.1 || Date.now() > until || video.paused)) await wait(50)
    const interrupted = adShowing() // an ad started meanwhile: that's not the line
    release()
    await stopped
    // The container type only: a codecs list has commas, which a data URL can't take.
    const blob = new Blob(chunks, { type: mime.split(';')[0] })
    const limit = mime.startsWith('video/') ? 8 * 1024 * 1024 : 2 * 1024 * 1024
    if (interrupted) return { ...result, missing: 'an ad started' }
    if (!blob.size) return { ...result, missing: 'nothing was recorded' }
    if (blob.size > limit) return { ...result, missing: 'the recording was too large' }
    // As a data URL (a string): in a Firefox content script the recording's bytes
    // belong to the page, and wrapping them in a typed array is refused there.
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    const marker = dataUrl.indexOf(';base64,')
    const audio = marker >= 0 ? dataUrl.slice(marker + ';base64,'.length) : ''
    return audio ? { ...result, audio, audioMime: mime } : result
  } catch (error) {
    release()
    return { ...result, missing: `recording failed (${String(error?.message || error).slice(0, 80)})` }
  }
}
