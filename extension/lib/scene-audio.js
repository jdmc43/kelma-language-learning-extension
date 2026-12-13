// A line's own sound cut out of what the page's player downloaded (media-tap.js:
// playable files of the stream around the line), here in the panel — for cards
// that don't go through Kelma's server (KelmaConnect, the learner's own sync
// server), and in Firefox, which can't record a video's sound as it plays. The
// files are decoded by the browser (MP4/AAC, WebM/Opus), the line is cut out with
// a little room before and after, mixed to mono and kept as 16-bit WAV.

import { wavBase64 } from './tab-audio.js'

const RATE = 24_000

const bytesOf = base64 => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * Where a file's media second `at` falls in its decoded sound (seconds from the
 * decoded start). Decoders start at the file's first sample (its media time:
 * from); some keep the stream's own clock instead (silence before it), which
 * shows as a decoded length reaching the file's end on that clock.
 */
export function decodedPosition(at, file, decodedSeconds) {
  const own = Number(file.from) - Number(file.offset || 0) // the first sample on the stream's own clock
  const keptClock = own > 1 && decodedSeconds >= Number(file.to) - Number(file.offset || 0) - 0.5
  return keptClock ? at - Number(file.offset || 0) : at - Number(file.from)
}

/** Mono samples at `rate` from decoded channels (Float32Arrays at `sampleRate`), between two times. */
export function cutSamples(channels, sampleRate, from, to, rate = RATE) {
  const length = channels[0]?.length || 0
  const first = Math.max(0, Math.floor(from * sampleRate))
  const last = Math.min(length, Math.ceil(to * sampleRate))
  if (last <= first) return new Int16Array(0)
  const count = Math.floor(((last - first) / sampleRate) * rate)
  const out = new Int16Array(count)
  const step = sampleRate / rate
  for (let i = 0; i < count; i++) {
    // The average of the samples this one stands for (a simple low pass as it's brought down).
    const a = first + Math.floor(i * step)
    const b = Math.min(last, Math.max(a + 1, first + Math.floor((i + 1) * step)))
    let sum = 0
    for (const channel of channels) for (let j = a; j < b; j++) sum += channel[j]
    const value = Math.max(-1, Math.min(1, sum / ((b - a) * channels.length)))
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff
  }
  return out
}

/**
 * The line's sound from a scene taken from the download (captured.tapAudio), as
 * { audio (WAV base64), audioMime, seconds }, or null. decode(arrayBuffer) gives
 * an AudioBuffer (the panel's AudioContext.decodeAudioData).
 */
export async function tappedLineAudio(captured, { decode, before = 0.25, after = 0.35 } = {}) {
  const files = Array.isArray(captured?.tapAudio) ? captured.tapAudio.filter(file => file?.data && Number.isFinite(Number(file.from))) : []
  const start = Number(captured?.lineStart)
  const end = Number(captured?.lineEnd)
  if (!files.length || !(end > start)) return null
  const from = start - before
  const to = end + after
  const pieces = []
  for (const file of files) {
    if (Number(file.to) < from || Number(file.from) > to) continue
    const decoded = await decode(bytesOf(file.data).buffer)
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i))
    const a = Math.max(from, Number(file.from))
    const b = Math.min(to, Number(file.to))
    pieces.push(cutSamples(channels, decoded.sampleRate, decodedPosition(a, file, decoded.duration), decodedPosition(b, file, decoded.duration)))
  }
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0)
  if (total < RATE * 0.3) return null
  const samples = new Int16Array(total)
  let at = 0
  for (const piece of pieces) { samples.set(piece, at); at += piece.length }
  return { audio: wavBase64(samples, RATE), audioMime: 'audio/wav', seconds: total / RATE }
}

/** The browser's own decoder (an offline context: nothing plays, no sound device is opened). */
export function browserDecode(buffer) {
  return new OfflineAudioContext(1, 1, 48_000).decodeAudioData(buffer)
}
