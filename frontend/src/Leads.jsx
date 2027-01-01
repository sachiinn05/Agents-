import { useState } from 'react';
import { api } from './api.js';
import { usePoll } from './usePoll.js';
import Recording from './Recording.jsx';

const STATUSES = ['new', 'contacted', 'qualified', 'closed'];
const when = (s) => (s ? new Date(s).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
const mins = (s) => (s ? `${Math.floor(s / 60)}m ${s % 60}s` : '');
const EMPTY = { name: '', phone: '', email: '', reason: '', notes: '' };

export default function Leads() {
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('all');
  const [form, setForm] = useState(null); // null = closed
  const [open, setOpen] = useState(null); // { lead, call, calls }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setData(await api('/leads')); setError(''); } catch (e) { setError(e.message); }
  }
  usePoll(load, 30000);

  async function run(fn) {
    setBusy(true); setError('');
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const add = (e) => { e.preventDefault(); run(async () => { await api('/leads', { method: 'POST', body: form }); setForm(null); }); };
  const setStatus = (l, status) => run(() => api(`/leads/${l.id}`, { method: 'PUT', body: { status } }));
  const remove = (l) => { if (confirm(`Delete lead ${l.name || l.phone || l.email}?`)) run(async () => { await api(`/leads/${l.id}`, { method: 'DELETE' }); setOpen(null); }); };
  const confirmMsg = (l) => run(async () => { const u = await api(`/leads/${l.id}/confirm`, { method: 'POST' }); setOpen((o) => o && { ...o, lead: u }); });
  async function show(l) {
    let call = null;
    try { call = await api(`/leads/${l.id}/call`); } catch (e) { setError(e.message); }
    let calls = [];
    try { calls = await api(`/leads/${l.id}/calls`); } catch { /* history is optional */ }
    setOpen({ lead: l, call, calls });
  }

  if (!data) return error ? <p className="err" role="alert">{error}</p> : null;
  const { stats, leads } = data;
  const shown = filter === 'all' ? leads : leads.filter((l) => l.status === filter);
  const tiles = [['Total leads', stats.total], ['New today', stats.today], ['New', stats.new], ['Contacted', stats.contacted], ['Qualified', stats.qualified], ['Closed', stats.closed]];

  return (
    <>
      <div className="head-row">
        <div><h1>Leads</h1><p className="sub">People who called, plus any you add by hand. Callers are added automatically.</p></div>
        <button className="btn" onClick={() => setForm(EMPTY)}>Add lead</button>
      </div>
      {error && <p className="err" role="alert">{error}</p>}

      <div className="tiles">
        {tiles.map(([k, v]) => <div className="tile" key={k}><b>{v}</b><small>{k}</small></div>)}
      </div>

      <div className="tabs">
        {['all', ...STATUSES].map((s) => <button key={s} className={filter === s ? 'active' : ''} onClick={() => setFilter(s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}
      </div>

      {shown.length === 0 ? (
        <div className="blank"><h2>No leads here</h2><p>{filter === 'all' ? 'Leads appear when someone calls your number, or add one with the button above.' : 'No leads with this status.'}</p></div>
      ) : (
        <div className="table-wrap">
          <table className="leads-table">
            <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Why they called</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id} className="click" onClick={() => show(l)}>
                  <td><b>{l.name || 'Unknown'}</b>{l.source === 'call' ? '' : <small> (added by hand)</small>}{l.interested && <small> · interested</small>}</td>
                  <td>{l.phone || '-'}</td>
                  <td>{l.email || '-'}</td>
                  <td className="reason">{l.interest || l.reason || l.lastCall?.reason || '-'}{l.callCount > 1 && <small> · {l.callCount} calls</small>}</td>
                  <td>{when(l.lastCallAt || l.createdAt)}</td>
                  <td>
                    <select value={l.status} disabled={busy} onClick={(e) => e.stopPropagation()} onChange={(e) => setStatus(l, e.target.value)} aria-label="Status">
                      {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <div className="overlay" onClick={() => setForm(null)}>
          <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={add} aria-label="Add lead">
            <div className="sheet-head"><b>Add lead</b><button type="button" className="btn quiet" onClick={() => setForm(null)}>Close</button></div>
            <div className="chat">
              <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Phone (with country code)<input value={form.phone} placeholder="+919876543210" onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label>Why they called<input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
              <label>Notes<textarea rows="3" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
              <button className="btn" disabled={busy}>Save lead</button>
            </div>
          </form>
        </div>
      )}

      {open && (
        <div className="overlay" onClick={() => setOpen(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Lead details">
            <div className="sheet-head">
              <div><b>{open.lead.name || open.lead.phone || open.lead.email}</b><small>{[open.lead.phone, open.lead.email].filter(Boolean).join(' · ')}</small></div>
              <button className="btn quiet" onClick={() => setOpen(null)}>Close</button>
            </div>
            <div className="chat">
              {open.lead.notes && <p><small>Notes</small>{open.lead.notes}</p>}
              {open.calls?.length > 0 && (
                <>
                  <p><small>Call history</small></p>
                  <ul>{open.calls.map((c) => (
                    <li key={c.id}>
                      <b>{when(c.startedAt)}</b>{c.duration ? ` · ${mins(c.duration)}` : ''}<br />
                      <i>Why:</i> {c.reason || 'Not captured'}<br />
                      <i>What happened:</i> {c.summary || 'No summary yet.'}
                      {c.transcript.length > 0 && <details><summary>Transcript</summary>{c.transcript.map((t, i) => <div key={i}><b>{t.role === 'agent' ? 'Agent' : 'Caller'}:</b> {t.text}</div>)}</details>}
                    </li>
                  ))}</ul>
                </>
              )}
              {open.call ? (
                <>
                  <p><small>Latest call summary</small>{open.call.summary || 'No summary yet.'}</p>
                  <p><small>Recording</small></p>
                  <Recording call={open.call} />
                </>
              ) : <p className="sub">No call is linked to this lead.</p>}
              <p><small>Confirmations sent</small></p>
              {open.lead.notifications.length === 0 ? <span className="sub">None yet.</span> : (
                <ul>{open.lead.notifications.map((n, i) => <li key={i}>{n.channel === 'email' ? 'Email' : 'WhatsApp'} to {n.to}: {n.status}{n.provider === 'dummy' ? ' (test mode, nothing was really sent)' : ''} · {when(n.at)}</li>)}</ul>
              )}
              <div className="actions">
                <button className="btn" disabled={busy} onClick={() => confirmMsg(open.lead)}>Send confirmation</button>
                <button className="btn quiet" disabled={busy} onClick={() => remove(open.lead)}>Delete</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
