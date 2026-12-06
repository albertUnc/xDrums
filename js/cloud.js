// Firebase wrapper (Auth, Firestore, Storage), loaded lazily from the CDN so the app
// still works with no build step. Everything is scoped to users/{uid}/...
import { firebaseConfig } from './config.js';

const VERSION = '10.14.1';
const CDN = `https://www.gstatic.com/firebasejs/${VERSION}/`;
let fb = null;

export const cloudConfigured = () => Boolean(firebaseConfig.apiKey);

export async function initCloud() {
  if (!cloudConfigured()) return null;
  if (fb) return fb;
  const [app, auth, fs, storage] = await Promise.all([
    import(CDN + 'firebase-app.js'),
    import(CDN + 'firebase-auth.js'),
    import(CDN + 'firebase-firestore.js'),
    import(CDN + 'firebase-storage.js'),
  ]);
  const a = app.initializeApp(firebaseConfig);
  fb = { auth: auth.getAuth(a), A: auth, fs, F: fs.getFirestore(a), S: storage, store: storage.getStorage(a) };
  return fb;
}

export async function onUser(cb) {
  const c = await initCloud();
  if (!c) return cb(null);
  c.A.onAuthStateChanged(c.auth, (u) => cb(u ? { uid: u.uid, email: u.email, name: u.displayName } : null));
}

export async function signInEmail(email, password) {
  const c = await initCloud();
  await c.A.signInWithEmailAndPassword(c.auth, email, password);
}

export async function signUpEmail(email, password) {
  const c = await initCloud();
  await c.A.createUserWithEmailAndPassword(c.auth, email, password);
}

export async function signInGoogle() {
  const c = await initCloud();
  await c.A.signInWithPopup(c.auth, new c.A.GoogleAuthProvider());
}

export async function resetPassword(email) {
  const c = await initCloud();
  await c.A.sendPasswordResetEmail(c.auth, email);
}

export async function signOutUser() {
  const c = await initCloud();
  await c.A.signOut(c.auth);
}

const songsCol = (c, uid) => c.fs.collection(c.F, 'users', uid, 'songs');
const playlistsDoc = (c, uid) => c.fs.doc(c.F, 'users', uid, 'data', 'playlists');
const trackPath = (uid, songId, kind) => `users/${uid}/songs/${songId}/${kind}`;

export async function listSongs(uid) {
  const c = await initCloud();
  const snap = await c.fs.getDocs(songsCol(c, uid));
  return snap.docs.map((d) => d.data());
}

export async function putSong(uid, meta) {
  const c = await initCloud();
  await c.fs.setDoc(c.fs.doc(c.F, 'users', uid, 'songs', meta.id), meta);
}

export async function uploadTrack(uid, songId, kind, blob, onProgress) {
  const c = await initCloud();
  const ref = c.S.ref(c.store, trackPath(uid, songId, kind));
  await new Promise((resolve, reject) => {
    const task = c.S.uploadBytesResumable(ref, blob, { contentType: blob.type || 'audio/mpeg' });
    task.on(
      'state_changed',
      (s) => onProgress && onProgress(s.bytesTransferred / s.totalBytes),
      reject,
      resolve,
    );
  });
}

export async function downloadTrack(uid, songId, kind) {
  const c = await initCloud();
  return c.S.getBlob(c.S.ref(c.store, trackPath(uid, songId, kind)));
}

export async function deleteSong(uid, song) {
  const c = await initCloud();
  for (const kind of Object.keys(song.tracks || {})) {
    try {
      await c.S.deleteObject(c.S.ref(c.store, trackPath(uid, song.id, kind)));
    } catch (e) {
      if (e.code !== 'storage/object-not-found') throw e;
    }
  }
  await c.fs.deleteDoc(c.fs.doc(c.F, 'users', uid, 'songs', song.id));
}

export async function getPlaylists(uid) {
  const c = await initCloud();
  const snap = await c.fs.getDoc(playlistsDoc(c, uid));
  return snap.exists() ? snap.data() : null;
}

export async function setPlaylists(uid, data) {
  const c = await initCloud();
  await c.fs.setDoc(playlistsDoc(c, uid), data);
}
