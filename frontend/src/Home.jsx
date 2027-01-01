import { useState } from 'react';
import { api } from './api.js';
import Toggle from './Toggle.jsx';
import Blank from './Blank.jsx';
import { KIND_LABEL } from './lib.js';

export default function Home({ agents, live, onOpen, onCalls, onNew, onChanged }) {
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const answering = agents.find((a) => a.id === live.mineId);

  async function flip(a) {
    setBusyId(a.id); setError('');
    try { await api(`/agents/${a.id}/${live.mineId === a.id ? 'make-offline' : 'make-live'}`, { method: 'POST' }); await onChanged(); }
    catch (e) { setError(e.message); } finally { setBusyId(null); }
  }
  async function copy() { try { await navigator.clipboard.writeText(live.number); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* blocked */ } }

  return (
    <>
      <div className="head">
        <div><h1>Your assistants</h1><p className="sub">Each assistant answers phone calls for one business</p></div>
        {agents.length > 0 && <button className="btn" onClick={onNew}>Add an assistant</button>}
      </div>

      <div className="numberbox">
        <div>
          <span className="small-label">Your phone number</span>
          <b className="bignum">{live.number || 'Not set yet'}</b>
        </div>
        {live.number && <button className="btn quiet" onClick={copy}>{copied ? 'Copied' : 'Copy number'}</button>}
        <p className="numnote">
          {answering ? <><span className="on-dot" /> Right now, <b>{answering.orgName}</b> answers this number.</> : 'Nobody is answering this number yet. Switch one on below.'}
          {' '}Only one assistant can answer at a time, so switching one on switches the other off.
        </p>
      </div>

      {error && <p className="err" role="alert">{error}</p>}

      {agents.length === 0 ? (
        <Blank figure="unplugged" title="Create your first assistant">
          <p>It takes about two minutes. You tell it about your business, and it answers your callers.</p>
          <button className="btn" onClick={onNew}>Add an assistant</button>
        </Blank>
      ) : (
        <ul className="list">
          {agents.map((a) => {
            const on = live.mineId === a.id;
            return (
              <li key={a.id} className="item">
                <div className="item-main">
                  <b className="item-name">{a.orgName}</b>
                  <span className="item-sub">{KIND_LABEL[a.type] ?? 'Custom'} · assistant named {a.agentName}</span>
                </div>
                <div className="item-switch">
                  <Toggle on={on} busy={busyId === a.id} onChange={() => flip(a)} label={`Answering calls for ${a.orgName}`} />
                  <span className={`state ${on ? 'on' : ''}`}>{busyId === a.id ? 'Please wait' : on ? 'Answering calls' : 'Switched off'}</span>
                </div>
                <div className="item-actions">
                  <button className="btn quiet" onClick={() => onOpen(a.id)}>Edit</button>
                  <button className="btn quiet" onClick={() => onCalls(a.id)}>Calls</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
