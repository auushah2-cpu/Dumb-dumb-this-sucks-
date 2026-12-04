# Scene Music (BGM) for SillyTavern

Background music that changes based on keywords in your messages and the AI's replies. Everything is set up inside SillyTavern – no files to copy around.

## Install
Copy this folder to `SillyTavern/data/<your-user>/extensions/SillyTavern-SceneMusic` (or use "Install extension" with a git URL if you host it), then refresh.

## Use
Extensions → Scene Music (BGM). A mini player (seek bar, pause, next, loop, stop) pops up while music plays.

1. Open a mood (starter moods come with keywords already) or tap **Add mood**.
2. Type keywords, comma separated. `attack*` matches attack/attacks/attacking. Phrases work.
3. Paste direct audio links, one per line (.mp3, .ogg, .wav). Tap the play button to test.

A mood without links is ignored. The mood with the most keyword hits wins; if nothing matches, current music keeps playing (or the Default mood starts).

## Links that work
Direct file URLs only, e.g. archive.org download links, your own host, Discord/CDN file links, Dropbox share links (auto-converted). YouTube/Spotify page links can't be played this way.
Your settings are saved with SillyTavern's settings automatically.
