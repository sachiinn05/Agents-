import { api, apiBlob } from './api.js';
import { balanceStereo } from './audioMix.js';
import { dur } from './lib.js';

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// "recording-919876543210-2026-12-31-1530"
function fileName(kind, call) {
  const d = new Date(call.startedAt || Date.now()), two = (n) => String(n).padStart(2, '0');
  const who = (call.caller || 'unknown').replace(/[^\w]/g, '') || 'unknown';
  return `${kind}-${who}-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
}

// The audio as the dashboard plays it: both voices at the same level. Falls back to the original file.
export async function loadRecording(call) {
  const raw = await apiBlob(`/calls/${call.id}/audio`);
  return (await balanceStereo(raw).catch(() => null)) || raw;
}

const EXT = [['mpeg', 'mp3'], ['mp3', 'mp3'], ['mp4', 'm4a'], ['m4a', 'm4a'], ['ogg', 'ogg'], ['webm', 'webm']];
export const saveRecording = (call, blob) => save(blob, `${fileName('recording', call)}.${EXT.find(([k]) => blob.type.includes(k))?.[1] ?? 'wav'}`);

export async function downloadRecording(call) {
  const c = call.recordingUrl === undefined ? await api(`/calls/${call.id}`) : call;
  if (c.recordingUrl) { window.open(c.recordingUrl, '_blank', 'noopener'); return; } // a link on another site: the browser handles it
  saveRecording(c, await loadRecording(c));
}

// Accepts a full call, or a list row (then the transcript is fetched first).
export async function downloadTranscript(call) {
  const c = call.transcript ? call : await api(`/calls/${call.id}`);
  const text = [
    `Call with ${c.caller || 'unknown caller'}`,
    ...(c.orgName ? [`Business: ${c.orgName}`] : []),
    `Date: ${new Date(c.startedAt).toLocaleString('en-IN')}`,
    `Duration: ${dur(c.duration)}`,
    ...(c.summary ? ['', 'Summary', c.summary] : []),
    '', 'Transcript',
    ...c.transcript.map((t) => `${t.role === 'agent' ? c.agentName || 'Assistant' : 'Caller'}: ${t.text}`),
  ].join('\r\n');
  save(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }), `${fileName('transcript', c)}.txt`);
}
