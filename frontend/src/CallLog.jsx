import { useState } from 'react';
import { usePoll } from './usePoll.js';
import { api } from './api.js';
import Recording from './Recording.jsx';

const when = (s) => (s ? new Date(s).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
const dur = (sec) => { const s = Math.round(sec || 0); return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} sec` : `${s} sec`; };

export default function CallLog({ agent }) {
  const [calls, setCalls] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    try { setCalls(await api(`/agents/${agent.id}/calls`)); setError(''); } catch (e) { setError(e.message); }
  }
  usePoll(load, 30000, [agent.id]);
  async function show(id) { try { setOpen(await api(`/calls/${id}`)); } catch (e) { setError(e.message); } }
  async function resummarize() {
    try { const r = await api(`/calls/${open.id}/summary`, { method: 'POST' }); setOpen({ ...open, summary: r.summary }); } catch (e) { setError(e.message); }
  }

  return (
    <>
      {error && <p className="err" role="alert">{error}</p>}
      {calls === null ? null : calls.length === 0 ? (
        <div className="blank"><h2>No calls yet</h2><p>When someone calls your number while this assistant is switched on, the call appears here.</p></div>
      ) : (
        <>
          <p className="sub">{calls.length} {calls.length === 1 ? 'call' : 'calls'} so far. Click a call to read the conversation.</p>
          <ul className="list">
            {calls.map((c) => (
              <li key={c.id} className="item click" onClick={() => show(c.id)}>
                <div className="item-main"><b className="item-name">{c.caller || 'Unknown caller'}</b><span className="item-sub">{when(c.startedAt)}</span></div>
                <span className="item-sub">{dur(c.duration)}</span>
                <button className="btn quiet" onClick={(e) => { e.stopPropagation(); show(c.id); }}>Read</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {open && (
        <div className="overlay" onClick={() => setOpen(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Conversation">
            <div className="sheet-head">
              <div><b>{open.caller || 'Unknown caller'}</b><small>{when(open.startedAt)} · {dur(open.duration)}</small></div>
              <button className="btn quiet" onClick={() => setOpen(null)}>Close</button>
            </div>
            <div className="chat">
              <p><small>Summary</small>{open.summary || 'No summary yet.'} <button className="link" onClick={resummarize}>Refresh</button></p>
              <p><small>Recording</small></p>
              <Recording call={open} />
              {open.transcript.length === 0 && <p className="sub">No conversation was recorded for this call.</p>}
              {open.transcript.map((t, i) => (
                <p key={i} className={`line ${t.role === 'agent' ? 'ag' : 'cl'}`}><small>{t.role === 'agent' ? agent.agentName : 'Caller'}</small>{t.text}</p>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
