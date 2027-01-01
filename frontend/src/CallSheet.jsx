import { useEffect, useState } from 'react';
import { api } from './api.js';
import { downloadTranscript } from './download.js';
import { when, dur } from './lib.js';
import Recording from './Recording.jsx';

// One call: summary, recording and transcript. Used everywhere a call can be opened.
export default function CallSheet({ id, onClose }) {
  const [call, setCall] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stopped = false;
    api(`/calls/${id}`).then((c) => { if (!stopped) setCall(c); }).catch((e) => { if (!stopped) setError(e.message); });
    return () => { stopped = true; };
  }, [id]);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  async function resummarize() {
    setBusy(true); setError('');
    try { const r = await api(`/calls/${id}/summary`, { method: 'POST' }); setCall((c) => ({ ...c, summary: r.summary })); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Call details">
        <div className="sheet-head">
          <div><b>{call ? call.caller || 'Unknown caller' : 'Call'}</b>{call && <small>{when(call.startedAt)}, {dur(call.duration)}{call.orgName && `, ${call.orgName}`}</small>}</div>
          <button className="btn quiet sm" autoFocus onClick={onClose}>Close</button>
        </div>
        <div className="chat">
          {error && <p className="err" role="alert">{error}</p>}
          {!call && !error && <p className="sub">Loading...</p>}
          {call && (
            <>
              <section><h3>Recording</h3><Recording call={call} /></section>
              <section>
                <div className="sec-head"><h3>Summary</h3><button className="link" disabled={busy} onClick={resummarize}>{busy ? 'Writing...' : 'Write again'}</button></div>
                <p>{call.summary || 'No summary yet.'}</p>
              </section>
              <section>
                <div className="sec-head"><h3>Transcript</h3>{call.transcript.length > 0 && <button className="btn quiet sm" onClick={() => downloadTranscript(call)}>Download transcript</button>}</div>
                {call.transcript.length === 0 && <p className="sub">No conversation was recorded for this call.</p>}
                <div className="lines">
                  {call.transcript.map((t, i) => (
                    <p key={i} className={`line ${t.role === 'agent' ? 'ag' : 'cl'}`}><small>{t.role === 'agent' ? call.agentName || 'Assistant' : 'Caller'}</small>{t.text}</p>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
