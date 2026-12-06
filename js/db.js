// IndexedDB wrapper. Each owner (a user id, or "guest") gets its own database,
// so accounts on the same device never see each other's songs.
const cache = {};

function makeDb(owner) {
  let opened;
  const open = () => {
    if (!opened) {
      opened = new Promise((resolve, reject) => {
        const req = indexedDB.open(`xdrums-${owner}`, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          d.createObjectStore('songs', { keyPath: 'id' });
          d.createObjectStore('blobs');
          d.createObjectStore('kv');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return opened;
  };

  const run = (store, mode, fn) =>
    open().then(
      (d) =>
        new Promise((resolve, reject) => {
          const t = d.transaction(store, mode);
          const req = fn(t.objectStore(store));
          t.oncomplete = () => resolve(req ? req.result : undefined);
          t.onerror = () => reject(t.error);
          t.onabort = () => reject(t.error);
        }),
    );

  return {
    get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
    all: (store) => run(store, 'readonly', (s) => s.getAll()),
    keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
    put: (store, value, key) => run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key))),
    del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
  };
}

export function dbFor(owner) {
  if (!cache[owner]) cache[owner] = makeDb(owner);
  return cache[owner];
}
