// Live transcription worker (live subtitles): runs Whisper on the
// learner's computer, on the graphics card (WebGPU) when there is one, else on
// the processor (WebAssembly, slower). Audio comes from the side panel, results
// go back to it. Model weights are downloaded once from Hugging Face and cached.
import { pipeline, env } from './vendor/transformers/transformers.min.js'
import './stt-stream.js'

env.allowLocalModels = false
env.useBrowserCache = true
env.backends.onnx.wasm.wasmPaths = new URL('./vendor/transformers/', import.meta.url).href

// What the learner downloads once (encoder fp32 + decoder q4, plus small files).
const EXPECTED_MB = { fast: 210, accurate: 590, tiny: 120 }
const MODELS = {
  fast: 'onnx-community/whisper-base',
  accurate: 'onnx-community/whisper-small',
  tiny: 'onnx-community/whisper-tiny'
}
let asr = null
let live = null
let options = null
let running = false

// It runs in a worker, or in a hidden extension page (stt.html) when only a page
// can reach the graphics card (seen in Firefox). Same messages either way.
const inWorker = typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope
const post = message => (inWorker ? self.postMessage(message) : parent.postMessage({ kelmaStt: true, ...message }, location.origin))

// The graphics card, if the browser offers one. Some never answer (seen in
// Firefox): after a few seconds the processor is used instead.
async function pickDevice() {
  if (!navigator.gpu?.requestAdapter) return 'wasm'
  const adapter = await Promise.race([
    navigator.gpu.requestAdapter().catch(() => null),
    new Promise(resolve => setTimeout(() => resolve(null), 4000))
  ])
  return adapter ? 'webgpu' : 'wasm'
}

async function start({ model = 'fast', language = '', device: requested = '' }) {
  post({ type: 'status', state: 'loading', phase: 'checking', progress: 0, model })
  const device = requested === 'webgpu' || requested === 'wasm' ? requested : await pickDevice()
  // On the processor only the tiny model keeps up (about 1.3 s for 6 s of audio).
  const chosen = device === 'wasm' ? 'tiny' : model
  const id = MODELS[chosen] || MODELS.fast
  if (!asr || options?.id !== id || options?.device !== device) {
    post({ type: 'status', state: 'loading', phase: 'downloading', progress: 0, model, device })
    const files = new Map()
    asr = await pipeline('automatic-speech-recognition', id, {
      device,
      // Full precision where it listens, compressed where it writes: half
      // precision gives empty or repeated text on some graphics cards.
      dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : { encoder_model: 'q8', decoder_model_merged: 'q8' },
      progress_callback: info => {
        if (info.status !== 'progress' || !info.file) return
        files.set(info.file, { loaded: info.loaded || 0, total: info.total || 0 })
        const all = [...files.values()]
        const total = all.reduce((sum, file) => sum + file.total, 0)
        const loaded = all.reduce((sum, file) => sum + file.loaded, 0)
        const done = all.length > 3 && all.every(file => file.total && file.loaded >= file.total)
        post({
          type: 'status', state: 'loading', phase: done ? 'preparing' : 'downloading', model, device,
          progress: total ? Math.round((loaded / total) * 100) : 0,
          loadedMB: Math.round(loaded / 1e6), totalMB: EXPECTED_MB[chosen] || Math.round(total / 1e6)
        })
      }
    })
  }
  options = { id, device, model: chosen, language }
  live = globalThis.KelmaLiveTranscriber.createLiveTranscriber({
    step: chosen === 'accurate' ? 0.9 : 0.5,
    // Shorter windows on the processor: each pass reads less, so it stays near real time.
    maxSeconds: device === 'wasm' ? 6 : chosen === 'accurate' ? 12 : 10,
    maxBehind: device === 'wasm' ? 3 : 2,
    transcribe: async samples => {
      const result = await asr(samples, { task: 'transcribe', ...(language ? { language } : {}), return_timestamps: true, chunk_length_s: 30 })
      return (result.chunks || []).map(chunk => ({ text: chunk.text, start: chunk.timestamp?.[0] ?? 0, end: chunk.timestamp?.[1] ?? null }))
    }
  })
  post({ type: 'status', state: 'listening', model: chosen, requested: model, device })
}

// One pass at a time; another as soon as enough new audio has come in. On the
// processor a pass blocks this thread, so audio piles up as queued messages:
// let them all in before the next pass (a timer runs after the queued
// messages), or each pass would read only the first of them and fall behind.
const nextTask = () => new Promise(resolve => setTimeout(resolve, 0))
let pumpQueued = false
function schedulePump() {
  if (pumpQueued) return
  pumpQueued = true
  setTimeout(() => { pumpQueued = false; void pump() }, 0)
}
async function pump() {
  if (running || !live) return
  running = true
  try {
    for (;;) {
      await nextTask()
      if (!live) break
      const result = await live.tick()
      if (!result) break
      post({ type: 'result', commit: result.commit, partial: result.partial, ms: result.ms ?? null, behind: result.behind ?? null, device: options?.device })
    }
  } catch (error) {
    post({ type: 'status', state: 'error', error: String(error?.message || error).slice(0, 200) })
  } finally {
    running = false
  }
}

self.onmessage = async event => {
  // In a page: only the side panel that made it may talk to it.
  if (!inWorker && event.source !== parent) return
  const data = event.data
  try {
    if (data?.type === 'start') await start(data)
    else if (data?.type === 'audio' && live) { live.push(data.samples, data.end); schedulePump() }
    else if (data?.type === 'reset' && live) live.reset(Number(data.time) || 0)
    else if (data?.type === 'stop') { live = null; post({ type: 'status', state: 'off' }) }
  } catch (error) {
    post({ type: 'status', state: 'error', error: String(error?.message || error).slice(0, 200) })
  }
}
