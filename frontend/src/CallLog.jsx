import { useState } from 'react';
import { usePoll } from './usePoll.js';
import { api } from './api.js';
import { when, dur } from './lib.js';
import CallSheet from './CallSheet.jsx';
import Blank from './Blank.jsx';

// Calls of one assistant (the "Calls" tab in its editor).
export default function CallLog({ agent }) {
  const [calls, setCalls] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    try { setCalls(await api(`/agents/${agent.id}/calls`)); setError(''); } catch (e) { setError(e.message); }
  }
  usePoll(load, 30000, [agent.id]);

  return (
    <>
      {error && <p className="err" role="alert">{error}</p>}
      {calls === null ? null : calls.length === 0 ? (
        <Blank figure="calls" title="No calls yet"><p>When someone calls your number while this assistant is switched on, the call appears here.</p></Blank>
      ) : (
        <ul className="list">
          {calls.map((c) => (
            <li key={c.id} className="item click" onClick={() => setOpen(c.id)}>
              <div className="item-main"><b className="item-name">{c.caller || 'Unknown caller'}</b><span className="item-sub">{when(c.startedAt)}</span></div>
              <span className="item-sub">{dur(c.duration)}</span>
              <button className="btn quiet sm" onClick={(e) => { e.stopPropagation(); setOpen(c.id); }}>Open</button>
            </li>
          ))}
        </ul>
      )}
      {open && <CallSheet key={open} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
