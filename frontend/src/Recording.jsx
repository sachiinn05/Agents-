import { useEffect, useState } from 'react';
import { apiBlob } from './api.js';
import { balanceStereo } from './audioMix.js';

// Plays a call recording. A pasted link plays directly; otherwise it is loaded through our backend.
export default function Recording({ call }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setSrc(''); setError('');
    if (call.recordingUrl) { setSrc(call.recordingUrl); return; }
    if (!call.hasRecording) return;
    let url = '', stopped = false;
    (async () => {
      const raw = await apiBlob(`/calls/${call.id}/audio`);
      const mixed = await balanceStereo(raw).catch(() => null); // fall back to the original if mixing fails
      if (stopped) return;
      url = URL.createObjectURL(mixed || raw); setSrc(url);
    })().catch((e) => { if (!stopped) setError(e.message); });
    return () => { stopped = true; if (url) URL.revokeObjectURL(url); };
  }, [call.id, call.recordingUrl, call.hasRecording, call.rev]);

  if (error) return <span className="err" role="alert">{error}</span>;
  if (src) return <audio controls src={src} style={{ width: '100%' }} />;
  return <span className="sub">{call.hasRecording ? 'Loading recording...' : 'No recording for this call.'}</span>;
}
