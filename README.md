# xDrums

Practice player for drummers, as an installable web app (PWA). Static site, no build step: plain JavaScript modules + CSS, hosted on GitHub Pages.

## What it does

- **Three tracks per song**: click, drumless song, drums only. Each one can be switched on/off and leveled live while playing (the same idea as the desktop DrumBeats app).
- Tracks stay in sync (drift is corrected continuously). Seek bar, typed position (`1:55`), A-B loop, speed 25-200% with pitch kept, optional count-in.
- **Metronome** with any time signature (1-32 over 1/2/4/8/16/32), per-beat accents, subdivisions, tap tempo. The count-in uses it.
- **Library + playlists**, queue with auto-advance, media-key and lock-screen controls.
- **Accounts + cloud sync** (Firebase): sign in on any device, songs and playlists follow you. Every account is private; there is no sharing between accounts.
- **Spotify** (Premium): browse your playlists, play them in the browser or on another Spotify device, and layer a library song's click/drums on top of a Spotify track.
- Works offline for songs already on the device. Installable on Android/iOS/desktop.
- Keyboard: `Space` play/pause, `←/→` ±5 s, `1/2/3` toggle click/song/drums, `L` loop, `[` `]` set A/B, `N`/`P` next/previous.

Without any setup it runs in **local mode** (songs stored in the browser only).

## Run locally

```
python3 -m http.server 8000
```

Open http://localhost:8000. (Opening `index.html` as a file does not work: ES modules need http.)

## Set up Firebase (accounts + sync)

1. Create a new Firebase project (use a separate one, not another app's project).
2. Authentication → Sign-in method → enable **Email/Password** and **Google**. Add `albertunc.github.io` and `localhost` under Authorized domains.
3. Firestore Database → create → paste `firestore.rules`.
4. Storage → get started → paste `storage.rules`. (Firebase currently requires the Blaze plan for Storage; the free quota is enough for personal use. Set a budget alert.)
5. Project settings → Your apps → add a Web app → copy the config into `js/config.js` (`firebaseConfig`). These values are public, not secrets.
6. Allow the site to download its own files: install `gsutil`/`gcloud` and run
   `gsutil cors set cors.json gs://<your-storage-bucket>`
   (edit the origins in `cors.json` first).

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
