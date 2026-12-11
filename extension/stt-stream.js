// Live transcription of a video's audio, on the learner's computer (live
// subtitles). The model (Whisper, stt-worker.js) re-reads the last few
// seconds every half second or so; this decides what is finished:
// - a line is committed once two passes in a row agree on it and it ended at
//   least `settle` seconds before the newest audio (LocalAgreement);
// - the rest is the line still being heard (partial), shown until it settles;
// - silence is not transcribed (Whisper invents text over silence), and known
//   silence phrases are dropped.
// Times are the video's, in seconds. Self-contained: loaded by the worker and
// by the tests.
;(function (root) {
  const RATE = 16000
  // Whisper's well-known inventions over silence or music.
  const HALLUCINATIONS = [
    /untertitel (im auftrag|von|der amara)/i, /amara\.org/i, /^\s*(vielen dank|danke)( fürs? zuschauen| für ihre aufmerksamkeit)?[.!]*\s*$/i,
    /^\s*thanks? (you )?for watching[.!]*\s*$/i, /^\s*(please )?subscribe/i, /sous-titr(age|es) (réalisés? )?par/i,
    /^\s*merci d'avoir regardé/i, /^\s*gracias por ver/i, /^\s*\[?(music|musik|musique|música)\]?\s*$/i, /^\s*[.…♪\s]+\s*$/
  ]
  const clean = text => String(text || '').replace(/\s+/g, ' ').trim()
  const same = (a, b) => clean(a).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '') === clean(b).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '')
  const hallucinated = text => HALLUCINATIONS.some(pattern => pattern.test(text))

  function rms(samples, from = 0) {
    let sum = 0
    let count = 0
    for (let index = Math.max(0, from); index < samples.length; index += 1) { sum += samples[index] * samples[index]; count += 1 }
    return count ? Math.sqrt(sum / count) : 0
  }

  // transcribe(samples, { start }) -> [{ text, start, end }] with times relative
  // to the samples (end may be null for the last chunk); start is the video time
  // of the first sample.
  // maxSeconds bounds the audio a pass reads (and so its time); maxBehind bounds
  // the delay: when passes fall behind real time, the line being heard is
  // finished and the oldest unread audio is skipped instead of piling up.
  function createLiveTranscriber({ transcribe, step = 0.5, settle = 0.6, maxSeconds = 10, maxBehind = 2.5, silence = 0.006 } = {}) {
    let buffer = new Float32Array(0)
    let bufferStart = 0 // video time of buffer[0]
    let sinceRun = 0 // samples added since the last pass
    let previous = [] // last pass's uncommitted chunks (absolute times)
    let busy = false

    const bufferEnd = () => bufferStart + buffer.length / RATE

    function push(samples, endTime) {
      if (!samples?.length) return
      const start = endTime - samples.length / RATE
      // A jump (seek, or a gap in the audio): start over from here.
      if (buffer.length && Math.abs(start - bufferEnd()) > 0.75) reset(start)
      if (!buffer.length) bufferStart = start
      const next = new Float32Array(buffer.length + samples.length)
      next.set(buffer)
      next.set(samples, buffer.length)
      buffer = next
      sinceRun += samples.length
    }

    function reset(time = 0) {
      buffer = new Float32Array(0)
      bufferStart = time
      sinceRun = 0
      previous = []
    }

    function dropUntil(time) {
      const cut = Math.max(0, Math.min(buffer.length, Math.round((time - bufferStart) * RATE)))
      buffer = buffer.slice(cut)
      bufferStart += cut / RATE
    }

    // One pass when there's enough new audio. Returns { commit, partial } or null.
    async function tick() {
      if (busy || sinceRun < step * RATE) return null
      // Behind real time (slow passes): finish the line being heard, keep only
      // the newest second and a half, and carry on from there.
      let skipped = []
      if (sinceRun > maxBehind * RATE) {
        skipped = previous.map(chunk => ({ ...chunk, end: chunk.end ?? Math.min(bufferEnd(), chunk.start + 6) }))
        previous = []
        dropUntil(bufferEnd() - 1.5)
      }
      sinceRun = 0
      // A pause (the last 0.8 s quiet): nothing new to read; whatever was being
      // heard is finished.
      if (rms(buffer, buffer.length - Math.round(0.8 * RATE)) < silence) {
        const commit = [...skipped, ...previous.map(chunk => ({ ...chunk, end: chunk.end ?? bufferEnd() }))]
        previous = []
        dropUntil(bufferEnd() - 0.3)
        return { commit, partial: null, behind: 0 }
      }
      busy = true
      let chunks
      const started = Date.now()
      // What this pass reads: audio arriving during it is for the next one.
      const end = bufferEnd()
      try {
        chunks = (await transcribe(buffer, { start: bufferStart }))
          .map(chunk => ({ text: clean(chunk.text), start: bufferStart + (Number(chunk.start) || 0), end: chunk.end == null ? null : bufferStart + Number(chunk.end) }))
          .filter(chunk => chunk.text && !hallucinated(chunk.text))
      } finally {
        busy = false
      }
      const commit = [...skipped]
      let index = 0
      for (; index < chunks.length; index += 1) {
        const chunk = chunks[index]
        const last = index === chunks.length - 1
        const agreed = previous.some(before => same(before.text, chunk.text) && Math.abs(before.start - chunk.start) < 0.6)
        const settled = chunk.end != null && chunk.end <= end - settle
        // A long buffer: everything but the newest chunk is final.
        const tooLong = end - bufferStart > maxSeconds && !last
        if (!((agreed && settled && !last) || tooLong)) break
        commit.push({ text: chunk.text, start: chunk.start, end: chunk.end ?? end })
      }
      const rest = chunks.slice(index)
      const lastCommitted = commit.length ? commit[commit.length - 1].end : null
      if (lastCommitted !== null && lastCommitted > bufferStart) dropUntil(lastCommitted)
      previous = rest
      const partial = rest.length
        ? { text: rest.map(chunk => chunk.text).join(' '), start: rest[0].start, end }
        : null
      // How far behind the newest audio this result is (seconds of video).
      return { commit, partial, ms: Date.now() - started, behind: Math.max(0, bufferEnd() - end) }
    }

    return { push, reset, tick, get busy() { return busy }, get seconds() { return buffer.length / RATE } }
  }

  root.KelmaLiveTranscriber = { createLiveTranscriber, hallucinated, RATE }
})(globalThis)
