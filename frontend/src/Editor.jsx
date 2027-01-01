import { useState } from 'react';
import { api } from './api.js';
import Toggle from './Toggle.jsx';
import Chevron from './Chevron.jsx';
import CallLog from './CallLog.jsx';
import { KIND_LABEL } from './lib.js';

const BLANK = {
  orgName: '', agentName: '', type: 'custom',
  greeting: 'Hello, thank you for calling {{org}}. How can I help you today?',
  instructions: '', knowledge: '', language: 'en-IN', transferNumber: '',
  hoursEnabled: false, openTime: '08:00', closeTime: '17:00', closedMessage: '',
};

// One form for both creating a new assistant (agent = null) and editing an existing one.
export default function Editor({ agent, presets, live, tab, setTab, onBack, onSaved, onCreated, onDeleted, onChanged }) {
  const isNew = !agent;
  const [initial, setInitial] = useState(agent ?? BLANK);
  const [f, setF] = useState(agent ?? BLANK);
  const [tpl, setTpl] = useState('custom');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const on = !isNew && live.mineId === agent.id;
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const set = (k) => (e) => { setMsg(''); setF({ ...f, [k]: e.target.value }); };

  function applyTemplate(key) {
    setTpl(key); setMsg('');
    if (key === 'custom') { setF({ ...BLANK, orgName: f.orgName }); return; }
    const p = presets[key];
    if (p) setF({ ...BLANK, type: key, orgName: f.orgName, agentName: p.agentName, greeting: p.greeting, instructions: p.instructions, knowledge: p.knowledge });
  }

  async function save(e) {
    e.preventDefault(); setSaving(true); setMsg(''); setError('');
    try {
      if (isNew) { onCreated(await api('/agents', { method: 'POST', body: f })); return; }
      const saved = await api(`/agents/${agent.id}`, { method: 'PUT', body: f });
      setInitial(saved); setF(saved); setMsg('Saved. The next call uses these changes.'); onSaved();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  async function flip() {
    setBusy(true); setError('');
    try { await api(`/agents/${agent.id}/${on ? 'make-offline' : 'make-live'}`, { method: 'POST' }); await onChanged(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function remove() {
    if (!confirm(`Delete ${agent.orgName}? This cannot be undone.`)) return;
    try { await api(`/agents/${agent.id}`, { method: 'DELETE' }); onDeleted(); } catch (e) { setError(e.message); }
  }

  return (
    <div className="narrow wide">
      <button className="back" onClick={onBack}><Chevron /> All assistants</button>
      <div className="head">
        <div>
          <h1>{isNew ? 'Add an assistant' : agent.orgName}</h1>
          <p className="sub">{isNew ? 'Write what it should say and know. You can change everything later.' : `${KIND_LABEL[agent.type] ?? 'Custom'} · assistant named ${agent.agentName}`}</p>
        </div>
        {!isNew && (
          <div className="item-switch">
            <Toggle on={on} busy={busy} onChange={flip} label="Answering calls" />
            <span className={`state ${on ? 'on' : ''}`}>{on ? 'Answering calls' : 'Switched off'}</span>
          </div>
        )}
      </div>
      {on && live.number && <p className="tryit">To try it, call <b>{live.number}</b>.</p>}

      {!isNew && (
        <div className="tabs">
          <button className={tab === 'details' ? 'active' : ''} onClick={() => setTab('details')}>Details</button>
          <button className={tab === 'calls' ? 'active' : ''} onClick={() => setTab('calls')}>Calls</button>
        </div>
      )}

      {!isNew && tab === 'calls' && <CallLog agent={agent} />}

      {(isNew || tab === 'details') && (
        <form onSubmit={save}>
          {isNew && (
            <label className="field"><span className="lbl">Start from</span>
              <select value={tpl} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="custom">A blank page (any business)</option>
                <option value="school">School example</option>
                <option value="hospital">Hospital example</option>
              </select>
              <small>An example only fills the boxes below with sample text. Change anything you like.</small>
            </label>
          )}

          <div className="two">
            <label className="field"><span className="lbl">Business or organisation name</span><input value={f.orgName} onChange={set('orgName')} placeholder="Example: Glow Salon" required /></label>
            <label className="field"><span className="lbl">Assistant name</span><input value={f.agentName} onChange={set('agentName')} placeholder="Example: Riya" required /><small>The name callers hear</small></label>
          </div>

          <label className="field"><span className="lbl">What the assistant says first</span>
            <textarea rows={2} value={f.greeting} onChange={set('greeting')} required />
            <small>{'{{org}}'} is replaced with the business name</small>
          </label>

          <label className="field"><span className="lbl">Instructions</span>
            <textarea rows={8} value={f.instructions} onChange={set('instructions')} required
              placeholder={'Tell the assistant what to do. For example:\nYou answer calls for a hair salon. Help with services, prices and timings. Use only the information given. Keep answers short and polite.'} />
            <small>What it should help with, what it must not do, and how it should sound</small>
          </label>

          <label className="field"><span className="lbl">Information it can use</span>
            <textarea rows={10} value={f.knowledge} onChange={set('knowledge')}
              placeholder={'Write one fact on each line. For example:\nOpening hours: 10 AM to 8 PM, closed on Tuesday\nHaircut: Rs 500\nAddress: Main Market, Your City'} />
            <small>The assistant answers only from this. If something is missing, it says it is not sure.</small>
          </label>

          <section>
            <h2>Opening hours</h2>
            <label className="check">
              <input type="checkbox" checked={!!f.hoursEnabled} onChange={(e) => { setMsg(''); setF({ ...f, hoursEnabled: e.target.checked }); }} />
              <span>Answer calls only during these hours <small>(otherwise the assistant answers at any time)</small></span>
            </label>
            {f.hoursEnabled && (
              <>
                <div className="two">
                  <label className="field"><span className="lbl">Opens at</span><input type="time" value={f.openTime} onChange={set('openTime')} required /></label>
                  <label className="field"><span className="lbl">Closes at</span><input type="time" value={f.closeTime} onChange={set('closeTime')} required /></label>
                </div>
                <label className="field"><span className="lbl">What callers hear outside these hours (optional)</span>
                  <textarea rows={2} value={f.closedMessage} onChange={set('closedMessage')} placeholder="Leave empty and it says: we cannot take your call right now, please call again later." />
                </label>
              </>
            )}
          </section>

          <details className="adv">
            <summary>Advanced settings</summary>
            <label className="field"><span className="lbl">Phone number of a person (optional)</span>
              <input value={f.transferNumber} onChange={set('transferNumber')} placeholder="+919876543210" inputMode="tel" />
              <small>Saved for later. Passing a call to this person is not switched on yet.</small>
            </label>
          </details>

          <div className="savebar">
            <button className="btn" type="submit" disabled={saving || (!isNew && !dirty)}>{saving ? 'Saving...' : isNew ? 'Create assistant' : 'Save changes'}</button>
            <span className={error ? 'err' : 'okmsg'} role={error ? 'alert' : undefined}>{error || msg || (!isNew && dirty ? 'You have unsaved changes' : '')}</span>
            {!isNew && <button type="button" className="link danger" onClick={remove}>Delete this assistant</button>}
          </div>
        </form>
      )}
    </div>
  );
}
