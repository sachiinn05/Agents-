// Sarvam recordings are stereo: caller on the left, agent on the right, and the caller is much quieter.
// This mixes both into the centre and lifts the quieter side to the louder one, so both voices are heard in both ears.

// Loudness of the speech only (silence ignored), so a mostly-silent track is not over-boosted.
function speechRms(x) {
  let sum = 0, n = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > 0.02) { sum += a * a; n++; } }
  return n ? Math.sqrt(sum / n) : 0;
}

export function mixToMono(left, right, maxBoost = 4) {
  const rl = speechRms(left), rr = speechRms(right), target = Math.max(rl, rr);
  const gl = rl ? Math.min(target / rl, maxBoost) : 1;
  const gr = rr ? Math.min(target / rr, maxBoost) : 1;
  const out = new Float32Array(left.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh((left[i] * gl + right[i] * gr) * 1.0); // soft limit, no harsh clipping
  return out;
}

export function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}

// Returns a balanced mono WAV blob, or null when the audio is not stereo (then play it as it is).
export async function balanceStereo(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (audio.numberOfChannels < 2) return null;
    return encodeWav(mixToMono(audio.getChannelData(0), audio.getChannelData(1)), audio.sampleRate);
  } finally { ctx.close(); }
}
