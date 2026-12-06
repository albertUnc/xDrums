// Account tab: sign in / sign up, sync status, background-play setting.
import * as cloud from '../cloud.js';
import * as lib from '../library.js';
import { app, settings, saveSettings } from '../state.js';
import { esc, fmtSize, toast } from '../ui.js';

export function render(el) {
  const draw = async () => {
    if (!cloud.cloudConfigured()) {
      el.innerHTML = `
        <section class="account">
          <div class="panel"><h2>Local mode</h2>
          <p>Cloud accounts are not set up for this copy of xDrums, so songs stay on this device only.
          See the README to connect your own Firebase project.</p></div>
          ${settingsPanel()}
        </section>`;
      return wireSettings(el);
    }
    if (!app.user) {
      el.innerHTML = `
        <section class="account">
          <form class="panel form" id="a-form">
            <h2>Sign in</h2>
            <p class="hint">Your songs and playlists sync to every device you sign in on. Accounts are fully separate from each other.</p>
            <input id="a-email" type="email" placeholder="Email" autocomplete="username" required>
            <input id="a-pass" type="password" placeholder="Password (6+ characters)" autocomplete="current-password" required minlength="6">
            <div class="row">
              <button class="btn primary" type="submit" data-mode="in">Sign in</button>
              <button class="btn" type="submit" data-mode="up">Create account</button>
            </div>
            <button class="btn" type="button" id="a-google">Continue with Google</button>
            <button class="link" type="button" id="a-reset">Forgot password?</button>
          </form>
          ${settingsPanel()}
        </section>`;
      wireSettings(el);
      let mode = 'in';
      el.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => (mode = b.dataset.mode)));
      el.querySelector('#a-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const email = el.querySelector('#a-email').value.trim();
          const pass = el.querySelector('#a-pass').value;
          await (mode === 'up' ? cloud.signUpEmail(email, pass) : cloud.signInEmail(email, pass));
        } catch (err) {
          toast(friendly(err), true);
        }
      });
      el.querySelector('#a-google').addEventListener('click', () => cloud.signInGoogle().catch((err) => toast(friendly(err), true)));
      el.querySelector('#a-reset').addEventListener('click', async () => {
        const email = el.querySelector('#a-email').value.trim();
        if (!email) return toast('Type your email first', true);
        await cloud.resetPassword(email).then(() => toast('Reset email sent'), (err) => toast(friendly(err), true));
      });
      return;
    }

    const guests = await lib.guestSongCount();
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    el.innerHTML = `
      <section class="account">
        <div class="panel">
          <h2>${esc(app.user.name || app.user.email)}</h2>
          <p>${esc(app.user.email || '')}</p>
          <p class="hint">Signed in: songs and playlists sync across your devices.
          ${est ? `This device stores ${fmtSize(est.usage)} of audio.` : ''}</p>
          <div class="row">
            <button class="btn" id="a-sync">Sync now</button>
            <button class="btn danger" id="a-out">Sign out</button>
          </div>
        </div>
        ${guests ? `<div class="panel"><h2>Songs from before you signed in</h2><p>${guests} song(s) are stored on this device outside your account.</p><button class="btn primary" id="a-import">Copy them into my account</button></div>` : ''}
        ${settingsPanel()}
      </section>`;
    wireSettings(el);
    el.querySelector('#a-out').addEventListener('click', () => cloud.signOutUser());
    el.querySelector('#a-sync').addEventListener('click', async () => {
      await lib.syncDown();
      toast('Synced');
    });
    const imp = el.querySelector('#a-import');
    if (imp) {
      imp.addEventListener('click', async () => {
        toast(`Copied ${await lib.importGuest()} song(s), uploading…`);
        draw();
      });
    }
  };

  draw();
  const off = () => draw();
  window.addEventListener('xdrums-user', off);
  return () => window.removeEventListener('xdrums-user', off);
}

function settingsPanel() {
  return `
    <div class="panel">
      <h2>Playback</h2>
      <label class="check"><input type="checkbox" id="s-bridge" ${settings.bridge ? 'checked' : ''}> Keep playing with the screen off</label>
      <p class="hint">Routes audio through a standard player element so phones keep playing when locked. Turn this off if you hear any extra delay.</p>
    </div>`;
}

function wireSettings(el) {
  el.querySelector('#s-bridge').addEventListener('change', (e) => {
    settings.bridge = e.target.checked;
    saveSettings();
  });
}

function friendly(err) {
  const code = err && err.code ? err.code : '';
  if (code.includes('wrong-password') || code.includes('invalid-credential') || code.includes('user-not-found')) return 'Wrong email or password';
  if (code.includes('email-already-in-use')) return 'That email already has an account. Use Sign in.';
  if (code.includes('weak-password')) return 'Password must be at least 6 characters';
  if (code.includes('popup-closed')) return 'Sign-in window was closed';
  return err.message || 'Something went wrong';
}
