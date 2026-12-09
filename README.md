# Kelma Language Learning Extension

A browser extension (Chrome, Edge, Brave, Firefox) for learning a language from
the videos you watch: subtitles you can tap, word meanings, and cards — synced
to your own [KelmaSync](https://github.com/jdmc43/kelma_sync_2) server, so they
show up in [Kelma Review](https://github.com/jdmc43/kelma-review) and Anki.

This is the successor of the Kelma Media Helper, rebuilt as a standalone,
self-hosted-friendly extension. Early days: the current build signs in and
syncs; study and card-making features are being ported.

## Sign in and sync

- **Kelma (default):** your kelma.tech email and password, checked by Kelma's
  KelmaSync server (`sync2.kelma.tech`). This also unlocks the Kelma extras
  (hosted library, the assistant) when they land in the panel.
- **Another KelmaSync server:** any self-hosted server — register right in the
  panel. The Kelma extras are unavailable there (they're Kelma-hosted
  services); sync, cards and words all work.

The extension stores your sync token on this device only.

## Your own OpenRouter key (optional)

AI word meanings can run on your own [OpenRouter](https://openrouter.ai) key,
at your own expense. The key is stored in the extension's local storage on this
device and is sent only to `api.openrouter.ai` — never to Kelma. Note that
browser extension storage is protected by your OS profile, not separately
encrypted; use a key with its own spending limit.

## Develop

```sh
npm test                      # the pure logic
```

Load `extension/` as an unpacked extension (`chrome://extensions`, developer
mode), or `about:debugging` → This Firefox → Load Temporary Add-on (pick
`extension/manifest.json`).

## Layout

- `extension/` — the extension (MV3): `panel.*` (side panel), `background.js`,
  `lib/` (server URL rules, storage, KelmaSync client, Kelma account sign-in)
- `tests/` — Node tests for the pure logic

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Kelma is an independent ecosystem and is not affiliated with or endorsed by
Anki. “Anki” is a trademark of its respective owner.
