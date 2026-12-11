# Kelma Language Learning Extension

A browser extension (Chrome, Edge, Brave, Firefox) for learning a language from
the videos you watch: subtitles you can tap, word meanings and learning states,
and cards — synced to your own [KelmaSync](https://github.com/jdmc43/kelma_sync_2)
server, so they show up in [Kelma Review](https://github.com/jdmc43/kelma-review)
and Anki.

This is the successor of the Kelma Media Helper, rebuilt as a standalone,
self-hosted-friendly extension. It is a development build; the store release is
still the Media Helper.

## Sign in

- **Kelma (default):** your kelma.tech email and password. Sync goes to Kelma's
  KelmaSync server (`sync2.kelma.tech`), and your Kelma account adds Kelma's
  extras: your word list and settings shared with kelma.tech and the apps, AI
  meanings and cards, YouTube captions, subtitle generation, and your library.
- **Another KelmaSync server:** any self-hosted server — register right in the
  panel. Everything runs on that server and in your browser; Kelma's services
  are never contacted. Meanings can come from your own OpenRouter key.

The extension stores your sync token on this device only.

## Study a video

Open Kelma from the toolbar on a tab with a video. The panel follows the tab
you're on and remembers each tab's subtitles.

1. **What you study.** The chip at the top (German → English) opens the deck
   for new cards and its languages. The first time, Kelma fills in the language
   of the video you're watching and translates to your browser's language; when
   a later video is in another language it offers to switch. With a Kelma
   account these are your kelma.tech settings for that deck.
2. **Subtitles load by themselves** in the language you study: the ones saved
   for the video in your Kelma library, YouTube's captions (Kelma account), or
   the page's own subtitle track. **Subtitles** offers the others: the page's
   tracks in other languages, uploading an `.srt`/`.vtt` file, and with a Kelma
   account, on YouTube, making them from the speech or from text shown on
   screen. Uploading or making them with a Kelma account saves the video and
   the subtitles to your library.
3. **On the video** the line follows playback, each word coloured by its
   learning state. Drag **⠿** to move it (double-click to reset), **‹ ›** jump
   between lines. Tap a word — or drag across words for a phrase — to pause and
   look it up. If the site hasn't allowed Kelma yet, the panel asks once.
   **Romanization** is on for languages written in another script (Japanese,
   Chinese, Korean, Arabic, Russian, Hindi, Thai…): how each word sounds in
   Latin letters, under it. The 文A button beside the subtitles turns it off
   and on; **Subtitles** offers *Under words*, *Instead* (the script on hover)
   or *Off*. It comes from Kelma with a Kelma account (Kelma's shared cache
   first, a whole video at once), else from your own OpenRouter key and model,
   a few lines ahead of playback. Romanizations are remembered in the browser.
   **New-lemma dots** (Kelma account): a purple dot over words whose lemma you
   don't have yet — a card for one, or marking it, adds a new lemma toward your
   purple flame. It's your kelma.tech setting (Word Knowledge Settings, off
   unless you turn it on), switched in **Subtitles** here or on the site, and
   shows while your streaks are on. The dot leaves a word and its other forms
   as soon as you mark one.
4. **Inspector:** the word, its pronunciation (Kelma account), its romanization,
   your meaning (saved to your word list), suggested meanings, and its state:
   New, Learning, Young, Mature or Ignore.
5. **Make card**
   - *Kelma account:* Kelma writes the card (meaning, sentences, audio, a
     picture) and, with **Use this scene**, adds the video's picture and the
     line's real audio — the word's own audio is cut from it. Review it in
     **Cards** and choose **Add to deck**; it syncs to your deck and the word
     turns New.
   - *Another server:* the card editor opens with the line, the word and the
     scene (picture and the line's audio). Edit it, optionally use AI on your
     own key, and save it to your server.
6. **Transcript:** every line, the current one highlighted, with its
   romanization under it and the new-lemma dots. Tap a time to go there, a word (or a selection) to
   look it up.

The scene is taken in the background from what the page's player has
downloaded, or what has played while the panel was open — the video is never
replayed or moved. Protected (DRM) video and ads are skipped; the card is made
without a scene.

## Your own OpenRouter key (optional)

Settings can keep your own [OpenRouter](https://openrouter.ai) key, encrypted
(AES-256-GCM with a key derived from your password using PBKDF2-SHA-256).
Choose a unique password of at least 12 characters. After unlocking, the key
stays in panel memory until you close the panel, sign out, or lock it. Neither
the key nor the password goes to Kelma; requests go straight to OpenRouter and
bill your key.

It powers the inspector's suggested meanings (pick a model under Settings) and
**AI for this card** in the card editor (translate, make an image or audio).
With a Kelma account you can choose Kelma's AI instead, under your plan's
allowance. A failed request never falls back to the other provider.

If you forget the password, remove the key and add it again. Use a dedicated
key with a spending limit: encryption protects the stored copy, not an
unlocked key on a compromised device.

## Not yet in this build

Kelma Media Helper features still to come: saving the page's media to your
library (**This page**), the assistant, Kelma in the page in fullscreen, a
translation line and romanized subtitles on the video, reading pages and PDFs,
live transcription, the study timer and review breaks, and players inside
frames.

## Develop

```sh
npm test
npm run build
```

Load `dist/chrome` as an unpacked extension (`chrome://extensions`, developer
mode), or in Firefox use `about:debugging` → This Firefox → Load Temporary
Add-on and pick `dist/firefox/manifest.json`. Use a separate Firefox profile if
you already have Media Helper installed; the development build uses the same
add-on ID.

## Layout

- `extension/panel.*` — the side panel: sign-in, settings and its shell.
- `extension/study/` — Study: the orchestrator (`study.js`), the inspector,
  Kelma's cards (`made-cards.js`) and the card editor.
- `extension/lib/` — KelmaSync and Kelma API clients, words and learning
  states, subtitles, study settings, the encrypted key vault, and the link to
  the page.
- `extension/subtitle-overlay.js`, `scene-buffer.js`, `media-tap.js` — run in
  the studied page: the line on the video and the scene buffer.
- `extension/page-words.js` — reading mode in a page; `pdf.html` — Kelma's
  PDF view (pdf.js, `extension/vendor/pdfjs`).
- `extension/kelma-bridge.js`, `lib/kelma-site.js`, `approve.html` — Kelma's
  website and the extension (session, downloads, Immersion's scenes).
- `tests/` — Node tests.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Kelma is an independent ecosystem and is not affiliated with or endorsed by
Anki. “Anki” is a trademark of its respective owner.
