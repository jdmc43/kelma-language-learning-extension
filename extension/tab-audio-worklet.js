// The tab's sound, for lib/tab-audio.js: mixed to mono, brought down to the kept
// rate, and handed over in 100 ms chunks with the frame they start at.
/* global AudioWorkletProcessor, registerProcessor, currentFrame, sampleRate */
class KelmaTabAudio extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.rate = options?.processorOptions?.rate || 24000
    this.step = sampleRate / this.rate // input frames per kept sample
    this.chunk = new Int16Array(Math.round(this.rate / 10))
    this.filled = 0
    this.position = 0 // input frames into the current kept sample
    this.sum = 0
    this.count = 0
    this.chunkFrame = 0
  }

  process(inputs) {
    const channels = inputs[0]
    if (!channels || !channels.length) return true
    const frames = channels[0].length
    for (let i = 0; i < frames; i++) {
      let value = 0
      for (const channel of channels) value += channel[i]
      if (this.filled === 0 && this.count === 0) this.chunkFrame = currentFrame + i
      this.sum += value / channels.length
      this.count++
      this.position++
      if (this.position >= this.step) {
        this.position -= this.step
        const sample = Math.max(-1, Math.min(1, this.sum / this.count))
        this.chunk[this.filled++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
        this.sum = 0
        this.count = 0
        if (this.filled === this.chunk.length) {
          this.port.postMessage({ frame: this.chunkFrame, samples: this.chunk.slice() })
          this.filled = 0
        }
      }
    }
    return true
  }
}
registerProcessor('kelma-tab-audio', KelmaTabAudio)
