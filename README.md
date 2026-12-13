# Kelma Language Learning Extension

A browser extension (Chrome, Edge, Brave, Firefox) for learning a language from
the videos you watch and the pages you read: subtitles you can tap, word
meanings and learning states, and cards — synced to a
[KelmaSync](https://github.com/jdmc43/kelma_sync_2) server, so they show up in
[Kelma Review](https://github.com/jdmc43/kelma-review) and Anki.

It replaces Kelma Media Helper (same store listings, so Media Helper users
update to it). What the Media Helper did, and where this stands, is in
[docs/PARITY.md](docs/PARITY.md).

## Sign in

- **Kelma (default):** your kelma.tech email and password. Sync goes to Kelma's
  KelmaSync server (`sync2.kelma.tech`), and your Kelma account adds Kelma's
  extras: your word list and settings shared with kelma.tech and the apps,
  Kelma's cards, pronunciation, YouTube captions, subtitles made from the
  speech, your library, the study timer and streak, review breaks and the
  assistant.
- **Another KelmaSync server:** any self-hosted server — register right in the
  panel. Everything runs on that server and in your browser; Kelma's services
  are never contacted. Meanings, romanization and the translation line can come
  from your own OpenRouter key.
- **No account: Kelma Review or Anki on this computer.** Cards go to Kelma
  Review through its [KelmaConnect](https://github.com/jdmc43/kelma-connect)
  plugin, or to Anki through AnkiConnect, with your own note type, as asbplayer
  sends them. Word colours come from your cards.

**Cards are reviewed in kelma.tech's Card Maker**, as in the Media Helper: a
card with its front (the base meaning, its sentences, the picture) and back (the
word, its sentences with their audio, the scene, forms, the reading, grammar),
the counter, Flip, Redo, Reject and Accept, the queues, another picture (Kelma's
image cache or a generator), the word's audio (from the video or an AI voice,
made again with another voice), the card's dialect and its pronunciation guide,
and a word typed in with Kelma's translations.
With a Kelma account it is kelma.tech's own Card Maker in the Cards tab (Kelma
writes the card; another picture, the word's audio); without one the same Card
Maker is filled in from your sources — the meaning (your OpenRouter key, Yomitan
or Wiktionary), the line's translation (a track in your language, or your key),
the reading, the picture and the line's own audio — and Accept adds it to Kelma
Review or Anki, or your sync server. To write the meaning yourself, as in
asbplayer, choose **You fill them in** in Settings → Your cards.

**Every card is Kelma's card.** Who fills it in is yours to choose (Settings →
Your cards): **Kelma** (the default with a Kelma account), **your OpenRouter key**
(the default when you have one, without a Kelma account: Kelma's own card prompt
on your key — the word and its meaning, three example sentences each way, its
forms, IPA and transliteration; the line first with its translation and its own
sound; the word's human recording from Wikimedia, else a voice; the meaning and
sentences read aloud by a speech model; a picture from Wikimedia Commons;
grammar when asked for), **your dictionary**, or **you**. Wherever it goes —
KelmaSync, your own server, or Kelma Review or Anki on this computer — it goes in
as the note Kelma adds (Front and Back, its audio and pictures, the reverse card
when the deck is studied both ways), or into your own note type if you choose.

**Settings → Card connection** chooses where cards go — KelmaSync (a Kelma account,
or your own server) or Kelma Review or Anki on this computer — and holds each one's
settings (KelmaSync's account, or signing in to it; KelmaConnect's address, Kelma's
card or your note type, tags, word colours). **Settings → Language**: romanization
(under the words, instead, or off; per language; a Kelma account shares kelma.tech's
setting), each deck's dialect and whether its videos' subtitles are written in it
(a Kelma account's dialect is kelma.tech's deck setting), and whether cards carry
the transliteration. A video starts with its deck's dialect and can have its own
(More on the video), for every account and every source; the word panel, the line's
translation and the cards follow it (without Kelma, the word's dialect form comes
from your OpenRouter key, with Kelma's prompts).

**Settings → Your cards says what your cards will have**: who fills them in
(Kelma, your sources, or you), where they go (KelmaSync, your own server, or
Kelma Review or Anki on this computer), the parts on them and the parts that
aren't — and how to get those (Kelma writes complete cards for a Kelma account
when they go to KelmaSync).

The extension stores your sync token on this device only.

## Study a video

Open Kelma from the toolbar on a tab with a video — any site, including players
embedded from other sites, Netflix, Prime Video and Disney+. The panel follows
the tab you're on.

- **What you study.** The chip at the top (German → English) opens the deck for
  new cards and its languages. The first time, Kelma fills in the language of
  the video and translates to your browser's language; a later video in another
  language offers to switch. With a Kelma account these are your kelma.tech
  settings for that deck.
- **Subtitles load by themselves** in the language you study: saved in your
  Kelma library, YouTube's captions (Kelma account), the page's own track, or a
  streaming service's. **Subtitles** offers the others, a file (SRT, VTT,
  ASS/SSA, TTML, SBV — or drop it on the video), subtitles Kelma makes from the
  speech or the picture (Kelma account, YouTube), and **live subtitles** (below).
- **A video file on your computer** plays in **Kelma's player** (from the panel,
  or Subtitles → Play it in Kelma's player): drop the video and its subtitles;
  it plays from memory, nothing is uploaded, and it's studied like any video.
- **On the video** the line follows playback, each word coloured by its
  learning state, your phrases as one. Drag **⠿** to move it, **‹ ›** jump
  between lines. Tap a word — or drag across words — to look it up. In
  Japanese, Chinese, Thai and other languages without spaces, each word is
  tapped on its own. In fullscreen the inspector opens over the video.
- **Playback** (the pills, and **More**): pause at the start or end of each
  line, repeat each line, skip or speed through the parts without subtitles,
  pause while pointing at the line or when you tap a word, the speed, and the
  subtitles' timing (earlier / later, per video). **More** also sets their
  size, background, place, whether they show only when paused or blurred until
  you point at them, and hides notes like [music].
- **Keyboard** on the video: ← → previous / next line, ↑ the line again, ↓ hide
  the subtitles, A / D three seconds back / forward, Shift P / R / O / F the
  modes above, Ctrl ← → make the previous / next line start now, Ctrl Shift
  ← → ↓ timing, Ctrl Shift [ ] speed, Ctrl Shift X a card from the line.
- **Translation line:** a translation under each line, from a track in your
  language when there is one, else translated a few lines ahead.
- **Romanization** (on for languages in another script): how each word sounds
  in Latin letters, under it or instead of it. The 文A button turns it off.
  **Furigana** (Japanese) and **tone colours** (Chinese) with a Kelma account.
- **New-lemma dots** (Kelma account, your kelma.tech setting): a purple dot over
  words whose lemma you don't have yet.
- **Inspector:** the word, its romanization, pronunciation, your meaning and
  suggestions, its state (New, Learning, Young, Mature, Ignore), and with a
  Kelma account its grammar and its form in the video's dialect. A form of a
  word you have says so ("Form of haus (dative singular)", tap it for the word)
  and shares its meaning and state.
- **Word forms** (Kelma account, your kelma.tech settings, in Settings → Your
  words): marking a word adds its forms (Auto Forms) and its meaning (Auto
  Meaning); a card's word is tracked from its card (Auto Card Link). What Kelma
  writes after answering shows up on its own, and your words stay in step with
  Kelma's pages open in other tabs.
- **Linker** (Kelma account): the link button next to Make card links the word
  to a card you already have, as on kelma.tech: your decks as KelmaSync has
  them (synced the first time), kelma.tech's fuzzy search over the first lines
  of each card, several decks at once, and optionally the word's forms linked
  to the same card. The word takes the card's state at once.
- **Make card.** With a Kelma account, Kelma writes the card (meaning,
  sentences, audio, a picture) and **Use this scene** adds the video's picture
  and the line's own audio; review it in **Cards** and add it to your deck.
  With another server, the card editor opens with the line, the word and the
  scene. The scene comes from what the player downloaded — the video is never
  replayed; protected video and ads are skipped.
- **Cards to Kelma Review or Anki on this computer** (KelmaConnect or
  AnkiConnect; Settings → Your cards → Where they go, or without an account): your
  note type and what goes in each field (the line, its translation, the word,
  meaning, reading, picture, audio, source, link, notes), tags and duplicates —
  or Kelma's note type in one step. Make card (or Ctrl Shift X on a line) puts
  the card in Cards to check, then Add, Update last card (Ctrl Shift U: the line,
  picture and audio on the card added last, one Yomitan made, say) or Open Add
  screen.
- **Looking up words** (Settings): Kelma, your OpenRouter key with your own
  prompt, Yomitan's dictionaries (through yomitan-api: readings, frequency,
  pitch), or Wiktionary. Tap a definition to make it the meaning.
- **Streaming:** Netflix seeks through its own player; Netflix's and YouTube's
  audio tracks (original or dubbed) are in More. On copy-protected videos,
  **Record the tab's sound** (Chrome) keeps the last minutes of the tab's sound
  so the line you just heard goes on the card, with a picture.
- **Subtitles from any site:** where you allow Kelma, the subtitles the site's
  player loads (files, HLS and DASH renditions, links in its data) are offered.
- **Transcript:** every line, with its romanization and translation; tap a time
  to go there, a word to look it up, **＋** for a card from the whole line.
  Copy it all or download it as `.srt`.

## Read pages and PDFs

**Read this page** colours the words of any page by your learning states, and a
tap opens a word in the inspector (links still open with ⌘/Ctrl-click). A PDF
opens in Kelma's view (pdf.js) to be read the same way.

## Live subtitles

For a video without subtitles, Kelma can write down what's said as it plays,
with Whisper on your computer (on the graphics card when there is one). The
first time it downloads a speech model (about 210 MB, cached by the browser);
nothing leaves your browser. Subtitles says how well it works for your language.

## With a Kelma account

- **Study timer:** today's study time for the deck, counted while you study and
  logged each minute for XP; your **streak** shows on the toolbar button.
- **Review breaks:** short reviews of your due cards between stretches of
  watching (Settings).
- **How much you understand:** the share of the video's words you know, and the
  change since you first watched it.
- **Save to your Kelma library:** the page's video or audio, from Subtitles.
- **Assistant:** Kelma's assistant beside the page; it asks before seeing a
  screenshot of the tab.

## Your own OpenRouter key (optional)

Settings can keep your own [OpenRouter](https://openrouter.ai) key, encrypted
(AES-256-GCM with a key derived from your password using PBKDF2-SHA-256).
Choose a unique password of at least 12 characters. After unlocking, the key
stays in panel memory until you close the panel, sign out, or lock it. Neither
the key nor the password goes to Kelma; requests go straight to OpenRouter and
bill your key. It powers suggested meanings, romanization and the translation
line (with the model you choose), and AI in the card editor.

If you forget the password, remove the key and add it again. Use a dedicated
key with a spending limit: encryption protects the stored copy, not an
unlocked key on a compromised device.

## Kelma's website

kelma.tech finds the extension, as it found the Media Helper: Kelma pages shown
inside the extension use the account you signed in with here; the assistant can
download media for your cards and library from sites you approve (never your
own network, YouTube or streaming services' video, and without your cookies);
Immersion's YouTube player takes "Use this scene" through it.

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
- `extension/study/` — the orchestrator (`study.js`), the inspector, the Card
  Maker (`card-maker-view.js`, kelma.tech's; `kelma-cards.js` for Kelma's cards,
  `review-cards.js` for your own sources, its dialogs in `card-image-browser.js`,
  `word-audio-dialog.js`, `pronunciation-button.js`, `card-dialect-controls.js`;
  `kelma-card-maker.js`, kelma.tech's own page in the panel), the card editor,
  the Subtitles sheet, the assistant and review breaks.
- `extension/lib/` — KelmaSync and Kelma API clients; `kelma-note.js` (a card
  as the note Kelma adds), `card-writer.js` (Kelma's card writer on an OpenRouter
  key), `free-media.js` (Wikimedia recordings and pictures); words and states,
  subtitles and their formats, romanization, translations, the study timer,
  live subtitles, page detection, the key vault, and the links to pages.
- In pages: `subtitle-overlay.js` (the line, the fullscreen inspector, live
  audio), `scene-buffer.js`, `media-tap.js` (scenes), `page-words.js` (reading
  mode), `streaming-tracks.js` (streaming services' tracks), `kelma-bridge.js`
  (Kelma's website).
- `player.html` — Kelma's player for video files (and the subtitle tracks
  inside MKVs, `lib/mkv-subtitles.js`); `page-player.js` — the page's own player
  (Netflix seeking, audio tracks); `lib/anki-connect.js` — KelmaConnect;
  `lib/lookup-sources.js` — Yomitan and Wiktionary; `lib/tab-audio.js` — the
  tab's sound for copy-protected videos; `pdf.html` — Kelma's PDF view; `stt-worker.js` — live subtitles;
  `approve.html` — approving a site for downloads.
- `extension/vendor/` — pdf.js and Transformers.js, unmodified (see NOTICE).
- `tests/` — Node tests.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Kelma is an independent ecosystem and is not affiliated with or endorsed by
Anki. “Anki” is a trademark of its respective owner.
