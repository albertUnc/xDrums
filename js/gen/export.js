// Renders the three tracks of a generated song and adds them to the library.
import { renderClick } from './click.js';
import { encodeMp3, encodeWav, SR } from './audio.js';
import * as lib from '../library.js';

export const FORMATS = {
  mp3_192: { label: 'MP3 192 kbps (small)', kbps: 192, ext: 'mp3' },
  mp3_128: { label: 'MP3 128 kbps (smallest)', kbps: 128, ext: 'mp3' },
  wav: { label: 'WAV lossless (large files)', ext: 'wav' },
};

const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Song';

export async function saveToLibrary(session, beats, clickOpts, { name, format }, onProgress) {
  const fmt = FORMATS[format] || FORMATS.mp3_192;
  const N = session.length;
  const base = safe(name);
  const jobs = [
    ['click', [renderClick(beats, clickOpts, N, SR)]],
    ['song', [session.rest.getChannelData(0), session.rest.getChannelData(1)]],
    ['drums', [session.drums.getChannelData(0), session.drums.getChannelData(1)]],
  ];
  const files = {};
  for (let k = 0; k < jobs.length; k += 1) {
    const [kind, channels] = jobs[k];
    const blob = fmt.kbps
      ? await encodeMp3(channels, SR, kind === 'click' ? Math.min(fmt.kbps, 128) : fmt.kbps, (p) => onProgress && onProgress((k + p) / jobs.length))
      : encodeWav(channels, SR);
    files[kind] = new File([blob], `${base} - ${kind}.${fmt.ext}`, { type: blob.type });
    if (onProgress) onProgress((k + 1) / jobs.length);
  }
  return lib.addSong(name.trim() || base, files);
}
