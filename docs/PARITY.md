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
| Make card with the scene; cards reviewed in kelma.tech's Card Maker | Done, same as kelma.tech's PostCard + CardComponent: the queues, n/N, Flip / Redo / Reject / Accept, the flip card, the card opened over the panel when tapped (with its own tools), the progress; Get another image (the image cache with matching tags, AI / Stock & shared and image-model filters, Find another, generators with the prompt, generating in the background on the card); the word's audio (From the video / AI voice, ⋯ regenerate from another model or voice, saved pronunciations); this card's source dialect (studied directly, its pronunciation guide and pronunciation) or the video's; translations with Auto On/Off and Show all; Accept as kelma.tech (words saved, KelmaSync or the deck when sync isn't set up, "Word already linked", "Saved to deck" with the storage note and Plans link); the plan's limit, the error line and the free plan's cards left. kelma.tech's own page (/card-maker?embed=1) is on rolling; until it's on kelma.tech, the panel's. Without Kelma: the same Card Maker (no other image or word audio: Kelma services), the dialect asked of the learner's OpenRouter key, the browser's voice |
| Card content and the note | Done: every card has Kelma's parts and is added as Kelma's note (services/card-upload.js, byte-identical on test cards; Kelma's note type in KelmaSync). Kelma writes it (Kelma account, any destination — Kelma Review or Anki included), or Kelma's card prompt runs on the learner's OpenRouter key (prompts identical to utils/gpt_api.js; audio from an OpenRouter speech model and Wikimedia's human recordings, as Kelma's; a Wikimedia Commons picture). Configurable: Kelma, OpenRouter key, dictionary or the learner. Not yet without Kelma: the word's audio cut from the video (Kelma aligns it on its server), the scene's clip (a frame instead) |
| Romanization and dialect settings | Done: Settings → Language — romanization style (kelma.tech's subtitleTransliteration, shared for Kelma accounts) and per language; each deck's dialect (kelma.tech's deckLanguageOptions fromDialect) and dialect mode; the video's dialect for every account and source (Kelma's video library for a Kelma account's pages, kept here otherwise), used by the word panel (Kelma's dialect word, or Kelma's prompts on the learner's key), the translation line (Kelma's translate-lines dialect) and the cards; transliteration on cards on or off (cards built here; Kelma builds its own KelmaSync cards). Settings → Card connection: KelmaSync or Kelma Review or Anki, each one's settings, signing in to KelmaSync later |
| A card added: the word coloured, its lemma dot gone | Done, as kelma.tech's applyAddedWords: the word (and the forms Kelma links with it) is new at once on the video, in the transcript and the word panel, and the dots follow (a word with a state, and every word of its lemma, has none). Every path: Kelma's cards (panel or kelma.tech's page), cards written here for a Kelma account (linked to their card), Kelma Review or Anki (and kept: word colours read from Kelma's cards by default), the learner's own server (kept in their word list) |
| The linker (a word linked to a card the learner has) | Done, as kelma.tech's useCardLinker + LinkToCardModal, for Kelma accounts: the link button next to Make card; Kelma's card mirror by deck (synced from KelmaSync the first time, with its progress; Resync); kelma.tech's fuzzy search, line limit and deck groups copied as is (88/88 identical results against kelma.tech's own files); the word's own card pinned (Linked/Selected), exact lines first (Match), Fuzzy/Related labels, each card's state and the words already linked to it; the notes for a word set by hand and a linked card outside the decks chosen; Also link AI-generated forms; the word takes the card's state at once, Kelma's answer kept or undone; forms and meaning read again once Kelma has written them |
| Kelma's word forms | Done: a form takes its headword's state and meaning (formOf), Arabic spellings and clitics, phrases; "Form of haus (dative singular)" in the word panel (tap: the headword); Auto Forms, Auto Meaning and Auto Card Link in Settings → Your words (kelma.tech's settings, read when a word is saved); the forms and meaning Kelma writes after answering show up by themselves (read again 4 s and 12 s later, as kelma.tech's linker does); words read again when the panel is back in view, every 5 minutes, and when a Kelma page saved some (kelma.tech's own signal, both ways); a change not yet saved by Kelma survives a reload, Kelma's additions on top of it; two spellings of one key: the one linked to a card wins (mergeKnownWordEntry) |
| The voice in a dialect | Done, as Kelma: in dialect mode the word panel's voice is the dialect's, with the word's pronunciation guide (written first); outside it the dialect form has its own speaker; Kelma's cards get the guide; the key's speech model is told as Kelma tells it (its Darija instruction, the context, the guide — identical text to shared_tts.js); a dialect's word isn't given a standard recording (Moroccan Darija keeps Commons' Darija ones) |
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

## asbplayer

[asbplayer](https://github.com/killergerbah/asbplayer) is the open-source
mining tool most learners know. What it does, and where Kelma stands.

| asbplayer | Kelma |
| --- | --- |
| Subtitles over any page's video; Netflix and YouTube found by themselves | Done: also Prime Video, Disney+, embedded players, the Kelma library, YouTube captions in any language |
| Generic detection of the subtitles a site's player loads (≈85 % of sites) | Done: subtitle files, HLS and DASH renditions and subtitle links in JSON, on every site the learner allows (Jellyfin and Plex on this computer too) |
| Load a subtitle file (SRT, VTT, ASS, …), drag and drop onto the video | Done: SRT, VTT, ASS/SSA, TTML/DFXP, SBV; drop on the video or in Subtitles |
| Local video files in its own player, subtitles inside MKVs | Done: Kelma's player (`player.html`) reads MKV/WebM text tracks (SRT, ASS, WebVTT), plays from memory, scenes and cards as on the web |
| Audio track selection | Done: Netflix's and YouTube's (original or dubbed) audio, and videos that list tracks, from More. Local files: where the browser lists their tracks (asbplayer converts with ffmpeg) |
| A line's audio on cards, played or not | Done: cut out of what the player downloaded (Chrome and Firefox, MP4/AAC and WebM/Opus, checked to within 25 ms); plain video files: a silent copy records it (Firefox too); without Kelma's server |
| Recording the audio of DRM video (Netflix…) for cards | Done (Chrome): the tab's sound is kept while you watch and the line you heard is cut out of it — nothing replays (asbplayer seeks back and replays the line); a picture from the tab |
| Seeking on Netflix | Done: through Netflix's own player |
| Subtitle list beside the video, click to seek | Done: Transcript (with romanization, translation, make a card from a line, copy) |
| Copy / export the subtitles | Done: Copy all, Download .srt, Shift C for the line |
| Keyboard: previous / next / repeat line, hide subtitles, seek, timing nudges, align the next line to now, speed | Done (shortcut list in More) |
| Auto-pause at the start, end or both of each line | Done |
| Repeat each line N times (or until moving on) | Done |
| Condensed playback (skip the parts without subtitles) | Done |
| Fast-forward through the parts without subtitles | Done |
| Pause while the pointer is on the subtitles, resume as it leaves | Done |
| Subtitle look: size, background, top or bottom, only when paused, blurred until hovered | Done |
| Hide notes for the hard of hearing (asbplayer: a text filter) | Done: [notes], (notes), ♪ |
| Anki through AnkiConnect: deck, note type, field mapping, tags, duplicates | Done: Kelma Review (KelmaConnect) or Anki (AnkiConnect) on this computer, with or without a Kelma account; Kelma's note type in one step |
| Mine the current line (Ctrl Shift X), check the card, Export / Update last card / Open in Anki | Done: the card waits in Cards filled in (as the Media Helper's Card Maker), every part editable, its picture and the line's audio; Add, Discard, Update last card (also Ctrl Shift U), Open Add screen. “I fill it in myself” leaves the meaning to you, as asbplayer does. With a Kelma account and KelmaSync, Kelma writes the card |
| Word colours by status, synced from Anki's cards (word fields, decks) | Done: from the cards in Kelma Review or Anki (a word field and deck; the best-known card wins), or Kelma's word list; your own marks come first |
| Mark the hovered word's status from the keyboard | Done: 1–5 (New … Ignore), 0 none |
| Yomitan: dictionary lookups (readings, frequency, pitch) | Done: the word panel can use Yomitan's dictionaries through its API (yomitan-api); or Wiktionary, your own OpenRouter prompt, or Kelma |
| Known-word statistics for a video | Done: comprehension per video, with the change since the first time |
| Online subtitle search (Jimaku, anime) | Not yet (Kelma makes subtitles from the speech or the picture meanwhile) |
| Recipes (importable presets), WebSocket server, Android app | Not yet |
| Up to three subtitle tracks on the video at once | Partly: the line and its translation line (a second track or translated) |
| Image subtitles (PGS, VobSub) in local files | Not yet |
| Embedded subtitles of a file on Plex (asbplayer asks Plex's transcoder) | Not yet: Plex's sidecar subtitle files are read |
| Beyond asbplayer: live subtitles on the learner's computer, romanization, translation line, phrases, grammar and dialects, PDFs and any page, progress and streaks, review breaks, the assistant | Kelma only |

### Sites

asbplayer has a page script per site. Kelma reads YouTube from its player, the
streaming services from their track lists, and every other site you allow from
what its player loads (subtitle files, HLS and DASH tracks, subtitle links in its
data). *Fixture* means checked end to end against a page that loads its
subtitles the way that site does; *not yet checked* means it relies on the same
mechanism but hasn't been tried on the real site.

| Site | How Kelma finds its subtitles | Checked |
| --- | --- | --- |
| YouTube (and embeds) | The player's caption tracks (with YouTube's token), read in the page; YouTube's translation into your languages; Kelma's server as a fallback | Fixture; real site not yet checked |
| Netflix | The playback manifest's text tracks; seeks through Netflix's player; audio tracks | Fixture |
| Prime Video (and Amazon) | The playback resources' subtitle URLs | Not yet checked |
| Disney+ | HLS subtitle renditions | Not yet checked |
| Max | DASH text segments; seeks through Max's player | Fixture (DASH); real site not yet checked |
| Crunchyroll | Subtitle links in its API answers; seeks through its timeline | Not yet checked |
| Hulu | Its playlist's map of languages to WebVTT files | Fixture |
| Hulu Japan, Bandai Channel, TVer, U-Next, Rutube, SVT Play, DR TV, NPO Start, Nijapanese | Subtitle links in their API answers | Not yet checked |
| NRK TV | Its manifest's `webVtt` links | Fixture |
| Bilibili | `subtitle_url` links and Bilibili's subtitle JSON | Fixture |
| Viki, OSN+, iWantTFC, Disney+ apps | DASH text tracks (text segments; text inside MP4 boxes isn't read yet) | Fixture (DASH) |
| Areena Yle, UR Play | HLS subtitle renditions | Not yet checked |
| Jellyfin, Emby | Their API: the text subtitle streams of what's playing | Fixture |
| Plex | Its API: the item's subtitle files | Not yet checked |
| Stremio | The subtitle file its player loads (its add-ons' lists aren't read yet) | Not yet checked |
| Archive.org, OK.ru, VK Video, Twitch, any page | The video's own tracks | Fixture (generic) |
| Any other site | Subtitle files, HLS/DASH tracks and subtitle links its player loads (asbplayer's generic detection) | Fixture |
| Files on your computer | Kelma's player, MKV/WebM text tracks | Fixture |

The first time on a site Kelma asks for access to it; for sites whose player
loads its own subtitles, the page then loads again so Kelma sees them.
