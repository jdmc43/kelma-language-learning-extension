// The subtitle tracks inside a video file opened in Kelma's player (MKV, WebM),
// as subtitle files for the panel: player.js calls window.kelmaEmbeddedSubtitles.
import { languageName } from './lib/languages.js'
import { mkvSubtitleTracks } from './lib/mkv-subtitles.js'
import { cuesToSrt } from './lib/subtitles.js'

window.kelmaEmbeddedSubtitles = async (file, options = {}) => {
  if (!/\.(mkv|mka|webm)$/i.test(file.name) && !/matroska|webm/.test(file.type)) return []
  const tracks = await mkvSubtitleTracks(file, options)
  return tracks.map(track => ({
    name: track.label || languageName(track.lang.split('-')[0]) || track.lang || `Track ${track.number}`,
    lang: track.lang,
    forced: track.forced,
    text: cuesToSrt(track.cues)
  }))
}
