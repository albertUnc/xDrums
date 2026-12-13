// Loading of the AI runtime and models for the Generate page. Everything is fetched on first use:
//  - ONNX Runtime Web and the demucs-web helpers come from jsDelivr (pinned versions),
//  - the three models come from Hugging Face (pinned commits, SHA-256 checked) and are kept in
//    the browser's Cache Storage, so the download happens once per device.
import { Cancelled } from './separate.js';

const ORT_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const DEMUCS_LIB = 'https://cdn.jsdelivr.net/npm/demucs-web@1.0.2/src/index.js';
const HF_DEMUCS = 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/92e33df61cfc9eb820272aaa62d2ef6dcf4d950d/';
const HF_BEAT = 'https://huggingface.co/tuneperfect/beat-this-onnx/resolve/93b53ffd41d7c69044b658a298b12278318c614d/';
const CACHE = 'xdrums-models-v1';

export const MODELS = {
  demucs: {
    label: 'Drum separation (HTDemucs)',
    url: `${HF_DEMUCS}htdemucs_embedded.onnx`,
    size: 180534758,
    sha256: 'e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077',
  },
  logmel: {
    label: 'Beat tracker, audio front end',
    url: `${HF_BEAT}logmel.onnx`,
    size: 4469774,
    sha256: '161bf43d3c258a3f5e98c609721dca6d259b8c75404a56c4c135ddd36dcdd8ad',
  },
  beat: {
    label: 'Beat tracker (Beat This!)',
    url: `${HF_BEAT}beat_this.onnx`,
    size: 81935641,
    sha256: '926847099887de0d577509824846c89797b02fb28e35fc004c3add149c465891',
  },
};

let ortPromise = null;
export function loadOrt() {
  if (!ortPromise) {
    ortPromise = import(`${ORT_BASE}ort.webgpu.min.mjs`)
      .then((ort) => {
        ort.env.wasm.wasmPaths = ORT_BASE;
        // More than one CPU thread needs cross-origin isolation, which this site does not have.
        ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
        return ort;
      })
      .catch((e) => {
        ortPromise = null;
        throw new Error(`Could not load the AI runtime (${e.message || e}). Check your connection.`);
      });
  }
  return ortPromise;
}

let demucsPromise = null;
export function loadDemucsLib() {
  if (!demucsPromise) {
    demucsPromise = import(DEMUCS_LIB).catch((e) => {
      demucsPromise = null;
      throw new Error(`Could not load the separation helpers (${e.message || e}).`);
    });
  }
  return demucsPromise;
}

export async function webgpuAvailable() {
  try {
    return Boolean(navigator.gpu && (await navigator.gpu.requestAdapter()));
  } catch {
    return false;
  }
}

// Which backends to try, best first. choice: 'auto' | 'gpu' | 'cpu'.
export async function providerOrder(choice) {
  if (choice === 'cpu') return ['wasm'];
  if (choice === 'gpu') return ['webgpu', 'wasm'];
  return (await webgpuAvailable()) ? ['webgpu', 'wasm'] : ['wasm'];
}

// Runs task(provider) on each backend in turn until one works.
export async function runWithFallback(order, task, onFallback) {
  let last;
  for (let i = 0; i < order.length; i += 1) {
    try {
      return await task(order[i]);
    } catch (e) {
      if (e instanceof Cancelled || e.name === 'Cancelled') throw e;
      last = e;
      if (i + 1 < order.length && onFallback) onFallback(order[i], e);
    }
  }
  throw last;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// Returns the model as an ArrayBuffer, downloading (with progress) and caching it if needed.
export async function getModel(key, onProgress) {
  const m = MODELS[key];
  const cache = 'caches' in self ? await caches.open(CACHE) : null;
  const hit = cache ? await cache.match(m.url) : null;
  if (hit) {
    const buf = await hit.arrayBuffer();
    if (buf.byteLength === m.size) {
      if (onProgress) onProgress(m.size, m.size);
      return buf;
    }
    await cache.delete(m.url);
  }
  const res = await fetch(m.url);
  if (!res.ok) throw new Error(`Model download failed (${res.status}). Try again later.`);
  const total = Number(res.headers.get('content-length')) || m.size;
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (onProgress) onProgress(Math.min(loaded, total), total);
  }
  const blob = new Blob(chunks);
  const buf = await blob.arrayBuffer();
  if (buf.byteLength !== m.size) throw new Error('The model download was incomplete. Try again.');
  if (crypto.subtle) {
    const digest = hex(await crypto.subtle.digest('SHA-256', buf));
    if (digest !== m.sha256) throw new Error('The downloaded model did not match its checksum, so it was discarded.');
  }
  if (cache) {
    try {
      await cache.put(m.url, new Response(blob, { headers: { 'content-type': 'application/octet-stream' } }));
    } catch {
      /* storage full or blocked: it just downloads again next time */
    }
  }
  return buf;
}

export async function modelStatus() {
  if (!('caches' in self)) return { cached: 0, total: Object.keys(MODELS).length, bytes: 0 };
  const cache = await caches.open(CACHE);
  let cached = 0;
  let bytes = 0;
  for (const m of Object.values(MODELS)) {
    if (await cache.match(m.url)) {
      cached += 1;
      bytes += m.size;
    }
  }
  return { cached, total: Object.keys(MODELS).length, bytes };
}

export async function clearModels() {
  if ('caches' in self) await caches.delete(CACHE);
}
