# xDrums

Practice player for drummers, as an installable web app (PWA). Static site, no build step: plain JavaScript modules + CSS, hosted on GitHub Pages.

## What it does

- **Three tracks per song**: click, drumless song, drums only. Each one can be switched on/off and leveled live while playing (the same idea as the desktop DrumBeats app).
- Tracks stay in sync (drift is corrected continuously). Seek bar, typed position (`1:55`), A-B loop, speed 25-200% with pitch kept, optional count-in.
- **Metronome** with tempo in clicks per minute, 1-32 beats per bar, per-beat accents, subdivisions, tap tempo. The count-in uses it.
- **Library + playlists**, queue with auto-advance, media-key and lock-screen controls.
- **Accounts + cloud sync** (Supabase): sign in on any device, songs and playlists follow you. Every account is private; there is no sharing between accounts.
- **Spotify** (Premium): browse your playlists, play them in the browser or on another Spotify device, and layer a library song's click/drums on top of a Spotify track.
- **Generate tab**: drop in one normal song and xDrums makes the three tracks itself, in the browser (see below).
- Works offline for songs already on the device. Installable on Android/iOS/desktop.
- Keyboard: `Space` play/pause, `←/→` ±5 s, `1/2/3` toggle click/song/drums, `L` loop, `[` `]` set A/B, `N`/`P` next/previous.

Without any setup it runs in **local mode** (songs stored in the browser only).

## Generate tracks from one song

The Generate tab runs two AI models **on your device**; nothing is uploaded:

1. **HTDemucs** splits the song into *drums* and *everything else* (the drumless track).
2. **Beat This!** finds every beat and bar start. The beats are aligned to the drum hits, then turned into a click that follows the band's real tempo.

Then a **beat editor** opens with the click, drumless and drums tracks stacked on one timeline (bars/time ruler, tempo curve, waveforms). Fix whatever the AI got wrong, then "Add to library". Like the click in a DAW (Cakewalk/Sonar style), it follows the tempo map: the first beat of each bar gets the strong sound, the others the weak one, optional subdivisions, bar:beat ruler, bar lengths changeable per bar.

Editing: drag a beat, add/delete beats, mark bar starts, set beats per bar (this bar or to the end), double/halve the click (when the AI picked the wrong subdivision), steady tempo (songs recorded to a click), smooth jitter, align to drum hits, shift everything, re-detect from the full mix or the drums, undo/redo, per-lane mute/solo/volume. Keys: `Space`, `I` add beat, `D` bar start, `Delete`, `[` `]` select, arrows nudge, `1/2/3` mute lanes.

Notes:

- First use downloads about 267 MB of models from Hugging Face (SHA-256 checked, cached in the browser, so it happens once per device). The runtime comes from jsDelivr.
- Use a browser with **WebGPU** (recent Chrome/Edge): about a few minutes per song. Without it the models run on the CPU, single-threaded because GitHub Pages cannot serve the headers multi-threading needs, which is very slow. Chrome on Linux may need `chrome://flags/#enable-unsafe-webgpu`.
- Songs are saved as MP3 (192/128 kbps) or WAV. Cloud sync has a 50 MB per-file limit, so MP3 is the sensible choice.
- Prog / odd meters / tempo changes are where the AI is least reliable. Check the click on the editor timeline and fix bars with "Beats per bar".

## Run locally

```
python3 -m http.server 8000
```

Open http://localhost:8000. (Opening `index.html` as a file does not work: ES modules need http.)

## Set up Supabase (accounts + sync)

1. Create a free project at https://supabase.com (no card needed).
2. SQL Editor: paste and run `supabase.sql`. It creates the tables, a private `songs` bucket and the rules that let each user touch only their own rows and files.
3. Authentication → URL Configuration: set the Site URL to the address of the app.
4. Project URL and publishable key (Connect button) go into `js/config.js` (`supabaseConfig`). Both are public values, safe to commit.
5. Free plan limits: 1 GB file storage in total, 50 MB per file, project pauses after a week of no use.

## Set up Spotify

1. https://developer.spotify.com/dashboard → Create app. Select **Web API** and **Web Playback SDK**.
2. Add the redirect URI shown in the Spotify tab (for GitHub Pages: `https://albertunc.github.io/xDrums/`; for local: `http://127.0.0.1:8000/`. Spotify does not accept `localhost`).
3. Copy the Client ID into `js/config.js` (`spotifyConfig.clientId`). No secret is used (PKCE login).
4. Development-mode apps work only for the Premium owner plus a few users added under User Management.

## Deploy

Push to a public GitHub repo and enable Pages (Settings → Pages → Deploy from branch → `main` / root).

## Limits to know

- Spotify audio is DRM-protected, so it cannot be mixed into the in-app mixer or locked sample-accurately to local tracks. Layering uses a manual offset.
- Spotify's in-browser player works on desktop browsers and Android Chrome; iOS Safari does not support it. On iPhone, pick another Spotify device (the Spotify app) from the device list and control it from xDrums.
- Spotify only returns tracks for playlists you own or collaborate on (their 2026 API rules).
- Screen-off playback uses a standard `<audio>` element fed by the mixer. It is the most reliable browser method, but behavior differs per phone: test on your device.
