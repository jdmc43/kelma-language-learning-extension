# Parity with Kelma Media Helper

This extension replaces Kelma Media Helper (same Firefox add-on id and Chrome
store item). Everything the Media Helper did is listed here with its state.
Features that use Kelma's API work only with a Kelma account; with another
KelmaSync server they are absent (or use the learner's own OpenRouter key where
noted).

## Study a video

| Feature | State |
| --- | --- |
| Subtitles over the page's video, words coloured by learning state, drag to move, ‹ › lines | Done |
| Tap or drag across words: the inspector (meaning, suggestions, state, pronunciation) | Done |
| Subtitles found by themselves: Kelma library, YouTube captions, the page's own tracks | Done |
| Upload .srt/.vtt; Kelma makes them from the speech or the picture (YouTube) | Done |
| Subtitles made or uploaded are saved with the video in the Kelma library | Done |
| Transcript with the current line, tap a time or a word | Done |
| Make card with the scene (picture and the line's own audio, never replayed) | Done |
| Card Maker: Make card from a word or a typed one; the queues Ready (cards waiting from anywhere), Being made, Added; other servers: card editor | Done |
| Deck and languages per deck (kelma.tech settings), new decks | Done |
| The learning language filled in from the video | Done |
| Romanization (under the words / instead / off), on by default | Done |
| New-lemma dots (kelma.tech setting) | Done |
| Pause at the end of each line, pause on tap, playback speed | Done |
| Translation line (a track in the learner's language, else translated ahead) | Done |
| Subtitle timing (earlier / later, per video) | Done |
| Study timer: today's time per deck, logged each minute for XP | Done |
| Progress: the studied language's three flames (immersion, reviews, new lemmas), today's goal, level, XP and quests, celebrations, session recaps; the immersion flame on the toolbar button | Done |
| Words in Chinese, Japanese, Thai… (no spaces) tapped one by one (beyond the Media Helper, which tapped whole clauses) | Done |
| Reading aids: furigana (Japanese), tone colours (Chinese), on the video and in the transcript | Done |
| The learner's phrases (several words) coloured as one, and tapped as one | Done |
| Inspector: grammar tips (kelma.tech setting), a video's dialect and dialect mode (Arabic, German, Persian, Spanish, Portuguese); both go on the card | Done |
| Fullscreen: the inspector inside the page (meanings, state, pronunciation, Make card) | Done |
| Players inside frames (embedded players), access to the player's site asked for | Done |
| Streaming services' subtitle tracks (Netflix, Prime Video, Disney+): TTML, WebVTT and HLS subtitle playlists | Done |
| Live subtitles (Whisper on the learner's computer: graphics card, else processor), with the expected quality per language | Done |
| Review breaks (kelma.tech's, embedded: the countdown runs with the study timer; the video and timer wait during a break) | Done (needs kelma.tech's /review-breaks page: jdmc43/anki_ai_frontend#479) |

## Read

| Feature | State |
| --- | --- |
| Words of any web page coloured and tappable (Read this page), new lemmas marked, reading counts as study time | Done |
| PDFs in Kelma's view (pdf.js), words coloured and tappable | Done |

## This page and the assistant

| Feature | State |
| --- | --- |
| The page's media (and what its players load) listed; Save to the Kelma library (kelma.tech's import page) | Done (session hand-off: jdmc43/anki_ai_frontend#479) |
| How much of a video the learner understands (its words they know), with the change since the first time | Done |
| The Kelma assistant beside the page (Assistant tab), with screenshot consent; Ask the assistant about a word | Done (session hand-off: jdmc43/anki_ai_frontend#479) |

## Kelma's website

| Feature | State |
| --- | --- |
| Kelma pages find the extension (version, features) | Done |
| The assistant's downloads (images, audio, video, HLS) from sites the learner approves | Done |
| "Use this scene" on Immersion's YouTube player | Done |
| Kelma pages shown in the extension get the learner's session (the account signed in here) | Done |
