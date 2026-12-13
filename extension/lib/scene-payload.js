// "Use this scene": the card's scene as it is sent to the server, from what was
// taken of the line (scene-buffer.js takeLine, in this page or through the
// Media Helper). Two forms of the line's recording:
// - downloaded: the line as the page's player fetched it, played or not
//   (tapAudio / tapVideo: playable files that hold the line, with the line's own
//   times; the server cuts the line out);
// - played: what was heard of it (audio as WAV, the picture as VP8 frames).
// Without a recording the card still gets the picture of the moment, and
// Kelma's logs why there is none.
// A video in the learner's cloud library whose line didn't play through (the
// learner tapped before its end, or it hasn't played): only which line it is
// (cloud), and the server cuts the whole line from Kelma's own copy — the page
// can't take a second copy of a stream.
const files = parts => (Array.isArray(parts) ? parts : [])
  .slice(0, 4)
  .map(part => ({ data: String(part?.data || ''), offset: Number(part?.offset) || 0 }))
  .filter(part => part.data)

export const sceneHasRecording = captured => Boolean(captured?.audio || files(captured?.tapAudio).length)

// Whether what was taken holds the whole line (downloaded, or played through).
export const sceneHasWholeLine = captured => Boolean(files(captured?.tapAudio).length ||
  (captured?.audio && !(Number(captured.heardBefore) > 0) && !(Number(captured.heardAfter) > 0)))

// captured: the answer of takeLine / the helper; line, word, translation: the
// subtitle line, the word as tapped in it, and the learner's translation line;
// cloud: { videoId, lineStart, lineEnd, momentAt } for a cloud library video.
export function scenePayload(captured, { line = '', word = '', translation = '', cloud = null } = {}) {
  const cloudLine = cloud?.videoId && Number(cloud.lineEnd) > Number(cloud.lineStart) && !sceneHasWholeLine(captured)
  if (!cloudLine && (!captured || (!captured.image && !sceneHasRecording(captured)))) return null
  const scene = { line: String(line), word: String(word), translation: String(translation), image: String(captured?.image || '') }
  if (cloudLine) {
    return Object.assign(scene, {
      cloud: { videoId: String(cloud.videoId) },
      lineStart: Number(cloud.lineStart),
      lineEnd: Number(cloud.lineEnd),
      ...(Number.isFinite(Number(cloud.momentAt)) ? { momentAt: Number(cloud.momentAt) } : {})
    })
  }
  const tapAudio = files(captured.tapAudio)
  if (tapAudio.length) {
    const tapVideo = files(captured.tapVideo)
    Object.assign(scene, {
      // The line's own times (seconds of the video), and the files that hold it:
      // a file's own time + its offset is the video's time.
      lineStart: Number(captured.lineStart) || 0,
      lineEnd: Number(captured.lineEnd) || 0,
      tapAudio,
      tapAudioMime: String(captured.tapAudioMime || ''),
      ...(captured.tapHasVideo === true ? { tapHasVideo: true } : {}),
      ...(tapVideo.length ? { tapVideo, tapVideoMime: String(captured.tapVideoMime || '') } : {}),
      // Or the picture that played (VP8 frames, IVF), from videoFrom (seconds of the video).
      ...(!tapVideo.length && captured.video ? { video: String(captured.video), videoMime: String(captured.videoMime || ''), videoFrom: Number(captured.videoFrom) || 0 } : {})
    })
    return scene
  }
  Object.assign(scene, {
    audio: String(captured.audio || ''),
    audioMime: String(captured.audioMime || ''),
    // The picture as VP8 frames (IVF), starting videoLead seconds before the
    // sound; rate: the playback speed it played at.
    ...(captured.video ? { video: String(captured.video), videoMime: String(captured.videoMime || ''), videoLead: Number(captured.videoLead) || 0 } : {}),
    ...(Number(captured.rate) && Number(captured.rate) !== 1 ? { rate: Number(captured.rate) } : {}),
    // Only part of the line had played: seconds of it missing at its start / end.
    ...(Number(captured.heardBefore) > 0 ? { heardBefore: Number(captured.heardBefore) } : {}),
    ...(Number(captured.heardAfter) > 0 ? { heardAfter: Number(captured.heardAfter) } : {}),
    // Why there's no recording, for Kelma's logs.
    ...(captured.missing && !captured.audio ? { missing: String(captured.missing).slice(0, 120), detail: String(captured.detail || '').slice(0, 400) } : {})
  })
  return scene
}
