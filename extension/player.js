// Kelma's player: a video file from the learner's computer, played from memory.
// The panel studies it like any video: subtitle-overlay.js (loaded with this
// page) shows the line, scene-buffer.js takes a line's scene for a card.
// Subtitles come as a file: dropped, chosen here, or uploaded in the panel.
;(() => {
  const api = globalThis.browser ?? globalThis.chrome
  const $ = id => document.getElementById(id)
  const video = $('video')
  const SUBTITLES = /\.(srt|vtt|ass|ssa|ttml|dfxp|xml|sbv)$/i
  const MEDIA = /\.(mp4|m4v|mkv|webm|mov|ogv|ogg|mp3|m4a|aac|wav|flac|opus)$/i

  let myTabId = null
  void api.tabs?.getCurrent?.().then(tab => { myTabId = tab?.id ?? null }, () => {})
  let address = ''
  // The subtitles chosen for this video, for a panel that opens later; and those inside the file.
  let subtitles = null
  let embedded = []
  let reading = null

  let noteTimer = 0
  function note(text) {
    $('note').textContent = text
    $('note').hidden = false
    clearTimeout(noteTimer)
    noteTimer = setTimeout(() => { $('note').hidden = true }, 4000)
  }

  function play(file) {
    if (address) URL.revokeObjectURL(address)
    address = URL.createObjectURL(file)
    subtitles = null
    embedded = []
    reading?.abort()
    video.src = address
    video.hidden = false
    $('empty').hidden = true
    $('title').textContent = file.name
    $('pick-video-text').textContent = 'Another video…'
    $('pick-subtitles-label').hidden = false
    document.title = `${file.name} · Kelma`
    // The panel tells files apart by the address: their name and size.
    history.replaceState(null, '', `#${new URLSearchParams({ name: file.name, size: String(file.size) })}`)
    void video.play().catch(() => {})
    void readEmbedded(file)
  }

  // Subtitle tracks inside the file (MKV): read in the background, then offered to the panel.
  async function readEmbedded(file) {
    if (!window.kelmaEmbeddedSubtitles) return
    const controller = new AbortController()
    reading = controller
    try {
      const tracks = await window.kelmaEmbeddedSubtitles(file, { signal: controller.signal, onProgress: part => { if (part < 1) note(`Looking for subtitles in the file… ${Math.round(part * 100)}%`) } })
      if (reading !== controller) return
      embedded = tracks
      if (tracks.length) {
        note(`${tracks.length} subtitle track${tracks.length === 1 ? '' : 's'} in the file`)
        await api.runtime.sendMessage({ type: 'lle-player-embedded', count: tracks.length }).catch(() => {})
      }
    } catch { /* not readable: none */ }
  }

  async function load(file) {
    if (file.size > 4 * 1024 * 1024) { note('That file is over 4 MB. Is it a subtitle file?'); return }
    subtitles = { name: file.name, text: await file.text() }
    await api.runtime.sendMessage({ type: 'lle-dropped-subtitles', ...subtitles }).catch(() => {})
    note(`${file.name} · open Kelma from the toolbar to study with it`)
  }

  function take(files) {
    const list = [...(files || [])]
    const media = list.find(file => /^(video|audio)\//.test(file.type) || MEDIA.test(file.name))
    const text = list.find(file => SUBTITLES.test(file.name))
    if (media) play(media)
    if (text) {
      if (!address && !media) { note('Open the video first, then its subtitles.'); return }
      void load(text)
    }
    if (!media && !text && list.length) note('That isn’t a video or a subtitle file Kelma can play.')
  }

  $('pick-video').addEventListener('change', event => { take(event.target.files); event.target.value = '' })
  $('pick-subtitles').addEventListener('change', event => { take(event.target.files); event.target.value = '' })

  // Files dropped anywhere on the page (before the line's own handler, which
  // would send subtitles dropped on the video straight to the panel).
  let depth = 0
  const hasFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files')
  addEventListener('dragenter', event => { if (hasFiles(event)) { depth++; $('drop').hidden = false } }, true)
  addEventListener('dragleave', event => { if (hasFiles(event) && --depth <= 0) { depth = 0; $('drop').hidden = true } }, true)
  addEventListener('dragover', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    event.dataTransfer.dropEffect = 'copy'
  }, true)
  addEventListener('drop', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    depth = 0
    $('drop').hidden = true
    take(event.dataTransfer.files)
  }, true)

  // The panel, just opened beside this tab, asks for the subtitles chosen.
  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'lle-player-subtitles' || message.tabId !== myTabId || sender.id !== api.runtime.id) return
    reply({ ...(subtitles || {}), embedded })
  })

  // Space plays and pauses wherever the focus is (but a button or a field).
  addEventListener('keydown', event => {
    if (event.code !== 'Space' || !address || event.target.closest?.('button, input, label, select, textarea, [contenteditable]') || event.target === video) return
    event.preventDefault()
    if (video.paused) void video.play().catch(() => {}); else video.pause()
  })
})()
