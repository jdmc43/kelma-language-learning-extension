# Kelma Language Learning Extension

A browser extension (Chrome, Edge, Brave, Firefox) for learning a language from
the videos you watch: subtitles you can tap, word meanings, and cards — synced
to your own [KelmaSync](https://github.com/jdmc43/kelma_sync_2) server, so they
show up in [Kelma Review](https://github.com/jdmc43/kelma-review) and Anki.

This is the successor of the Kelma Media Helper, rebuilt as a standalone,
self-hosted-friendly extension. This is a development build of the subtitle-card
workflow, not yet a replacement for the store release.

## Sign in and sync

- **Kelma (default):** your kelma.tech email and password, checked by Kelma's
  KelmaSync server (`sync2.kelma.tech`). This also unlocks the Kelma extras
  (hosted library, the assistant) when they land in the panel.
- **Another KelmaSync server:** any self-hosted server — register right in the
  panel. The Kelma extras are unavailable there (they're Kelma-hosted
  services); subtitle cards sync directly to the selected server.

The extension stores your sync token on this device only.

## Your own OpenRouter key (optional)

The extension can store your own [OpenRouter](https://openrouter.ai) key. The
extension stores only an encrypted copy
(AES-256-GCM with a key derived from your password using PBKDF2-SHA-256).
Choose a unique password of at least 12 characters; no phrase is required.
After unlocking, the key stays in panel memory until you close the panel, sign
out, or select **Lock now**. Neither the key nor the password goes to Kelma.

If you forget the password, remove the vault and add the key again. The earlier
prototype's plaintext entry is removed when you open the updated panel; rotate
that key if it may already have been copied. Use a dedicated OpenRouter key
with a spending limit. Encryption protects stored data, not an unlocked key
on a compromised device.

## Develop

```sh
npm test
npm run build
```

Load `dist/chrome` as an unpacked extension (`chrome://extensions`, developer
mode), or use `about:debugging` → This Firefox → Load Temporary Add-on and pick
`dist/firefox/manifest.json`. Use a separate Firefox profile if you already
have Media Helper installed; the development build uses the same add-on ID.

### Try the subtitle-card workflow

1. Sign in to KelmaSync. For a custom server, use your test account and allow
   access when prompted.
2. Open a regular HTML5 video in a tab and click the Kelma toolbar button.
3. Select **Add subtitles**, choose an `.srt` or `.vtt` file, then select **Load
   subtitles**. On the default Kelma server, eligible accounts can also choose
   **Generate** to make subtitles from speech or the
   picture of the active YouTube video or a local media file (up to 64 MB).
   Keep the panel open to load the result. When signed in with a Kelma account,
   both Upload and Generate save the video and track to your Kelma library.
   Web videos are saved as links; select the original media first for a local
   video (cloud upload, storage limits apply). On third-party sync servers,
   uploaded subtitles stay in the extension and Kelma generation is unavailable.
4. Captions follow playback on the video. Drag **⠿** to move them; double-click
   it to reset. Use **‹** and **›** to jump between cues, or tap a word or drag
   across a phrase to pause and put the selection in the card editor.
   **Capture scene** tries to attach a screenshot and up to 12 seconds of audio.
   This preview targets top-level HTML5 players, not embedded frames. Capture
   is best effort and does not support protected media.
5. Edit the front and back, choose a deck, and select **Save card**. Pull sync
   in Kelma Review to find it. A failed upload leaves one local pending card, which you
   can retry without changing its ID. No AI key is required.

### Optional AI for a card

Open **AI for this card** in the editor and choose a task and provider.
Translate the card front, or attach an image or spoken clip alongside captured media.

- **Kelma account:** on the default server, sign in using your kelma.tech
  credentials. The panel connects to Kelma AI separately from sync. Generation
  uses your existing Kelma AI assignments and account limits. If that sign-in
  expires, sign out and sign back in.
- **Personal OpenRouter key:** works with either sync server. Save and unlock
  the encrypted key in Settings. Pick this provider and enter the model ID for
  the task. Choose a chat model for text, an image-output chat model for images,
  or an `/audio/speech` model and voice that support MP3 for speech. Providers
  bill that key directly; unsupported models or exhausted credits don't switch
  the editor to Kelma AI.

The front text and the generation parameters go to the selected provider only
when you click a generation button. Sync receives the completed card and any
attachments, never the AI credential. The OpenRouter key is separate from any
key you set on kelma.tech.

## Layout

- `extension/` — the extension (MV3): `panel.*` (side panel), `background.js`,
  `lib/` (server URL rules, storage, KelmaSync client, Kelma account sign-in)
- `tests/` — Node tests for the pure logic

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Kelma is an independent ecosystem and is not affiliated with or endorsed by
Anki. “Anki” is a trademark of its respective owner.
