import { useEffect, useState } from 'react';
import { loadRecording, saveRecording } from './download.js';

// Plays a call recording and offers it as a download. A pasted link plays directly; otherwise it comes through our backend.
export default function Recording({ call }) {
  const [audio, setAudio] = useState(null); // { src, blob }
  const [error, setError] = useState('');
  useEffect(() => {
    setAudio(null); setError('');
    if (call.recordingUrl) { setAudio({ src: call.recordingUrl }); return; }
    if (!call.hasRecording) return;
    let url = '', stopped = false;
    loadRecording(call).then((blob) => {
      if (stopped) return;
      url = URL.createObjectURL(blob); setAudio({ src: url, blob });
    }).catch((e) => { if (!stopped) setError(e.message); });
    return () => { stopped = true; if (url) URL.revokeObjectURL(url); };
  }, [call.id, call.recordingUrl, call.hasRecording]);

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!audio) return <p className="sub">{call.hasRecording ? 'Loading recording...' : 'No recording for this call.'}</p>;
  return (
    <div className="player">
      <audio controls src={audio.src} />
      {audio.blob
        ? <button className="btn quiet sm" onClick={() => saveRecording(call, audio.blob)}>Download recording</button>
        : <a className="btn quiet sm" href={audio.src} target="_blank" rel="noopener" download>Open recording</a>}
    </div>
  );
}
