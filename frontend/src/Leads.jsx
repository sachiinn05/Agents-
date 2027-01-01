import { useState } from 'react';
import { api } from './api.js';
import { usePoll } from './usePoll.js';
import Avatar from './Avatar.jsx';
import Blank from './Blank.jsx';
import { STATUSES, cap, when, dayLabel, time12 } from './lib.js';

const EMPTY = { name: '', phone: '', email: '', reason: '', notes: '', meeting: false, date: '', time: '11:00' };
const why = (l) => l.interest || l.reason || l.lastCall?.reason || '';
const booking = (m) => `${dayLabel(m.localDate, { day: 'numeric', month: 'short' })}, ${time12(m.localTime)}`;

export default function Leads({ followUp, offsetMin = 330, onLead }) {
  const [data, setData] = useState(null);
  const [view, setView] = useState('table');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [form, setForm] = useState(null); // null = closed
  const [drag, setDrag] = useState(null); // { id, over }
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
  const tomorrow = () => new Date(Date.now() + (offsetMin + 1440) * 60000).toISOString().slice(0, 10);
  async function add(e) {
    e.preventDefault();
    const callNow = e.nativeEvent.submitter?.value === 'call';
    const { meeting, date, time, ...lead } = form;
    if (!meeting) return run(async () => { await api('/leads', { method: 'POST', body: lead }); setForm(null); });
    if (callNow && !confirm(`Call ${lead.name || lead.phone} on ${lead.phone} now?\n\nThis is a real phone call.`)) return;
    setBusy(true); setError('');
    try {
      const m = await api('/meetings', { method: 'POST', body: { ...lead, date, time } });
      setForm(null); // saved: trying again from the form would book it twice
      let problem = '';
      if (callNow) try { await api(`/meetings/${m.id}/follow-up`, { method: 'POST' }); } catch (x) { problem = x.message; }
      if (callNow && !problem) return onLead(m.lead); // the lead's page shows the call as it happens
      await load();
      if (problem) setError(`The lead and meeting are saved, but the call did not start: ${problem}`);
    } catch (x) { setError(x.message); } finally { setBusy(false); }
  }
  const setStatus = (id, status) => run(() => api(`/leads/${id}`, { method: 'PUT', body: { status } }));
  function drop(status) {
    const l = data.leads.find((x) => x.id === drag?.id);
    setDrag(null);
    if (!l || l.status === status) return;
    setData({ ...data, leads: data.leads.map((x) => (x === l ? { ...x, status } : x)) }); // move at once, then save
    setStatus(l.id, status);
  }

  if (!data) return error ? <p className="err" role="alert">{error}</p> : <p className="sub">Loading...</p>;
  const find = q.trim().toLowerCase();
  const found = data.leads.filter((l) => !find || [l.name, l.phone, l.email, why(l)].some((v) => v?.toLowerCase().includes(find)));
  const shown = filter === 'all' ? found : found.filter((l) => l.status === filter);
  const n = (s) => (s === 'all' ? found.length : found.filter((l) => l.status === s).length);

  const picker = (l) => (
    <select className={`pick s-${l.status}`} value={l.status} disabled={busy} onClick={(e) => e.stopPropagation()} onChange={(e) => setStatus(l.id, e.target.value)} aria-label={`Status of ${l.name || l.phone || l.email}`}>
      {STATUSES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
    </select>
  );

  return (
    <>
      <div className="head">
        <div><h1>Leads</h1><p className="sub">Everyone who calls is added here automatically</p></div>
        <button className="btn" onClick={() => setForm(EMPTY)}>Add lead</button>
      </div>
      {error && !form && <p className="err" role="alert">{error}</p>}

      <div className="toolbar">
        <div className="seg" role="group" aria-label="View">
          {[['table', 'Table'], ['pipeline', 'Pipeline']].map(([k, label]) => <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>)}
        </div>
        {view === 'table' && (
          <div className="seg" role="group" aria-label="Status">
            {['all', ...STATUSES].map((s) => <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)}>{cap(s)} <span>{n(s)}</span></button>)}
          </div>
        )}
        <input className="search" type="search" placeholder="Search leads" aria-label="Search leads" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {view === 'table' && (shown.length === 0 ? (
        data.leads.length === 0
          ? <Blank figure="leads" title="No leads yet"><p>Leads appear when someone calls your number, or add one with the button above.</p></Blank>
          : <Blank figure="nomatch" title="No match"><p>No lead matches this search or status.</p></Blank>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th>Lead</th><th>Why they called</th><th>Next booking</th><th>Calls</th><th>Last contact</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id} className="click" onClick={() => onLead(l.id)}>
                  <td><div className="person"><Avatar name={l.name} /><div><button className="rowlink" onClick={(e) => { e.stopPropagation(); onLead(l.id); }}>{l.name || l.phone || l.email}</button><small>{[l.name && l.phone, (l.name || l.phone) && l.email].filter(Boolean).join(', ')}</small></div></div></td>
                  <td className="reason">{why(l) || '-'}</td>
                  <td className="nowrap">{l.nextMeeting ? <b>{booking(l.nextMeeting)}</b> : '-'}</td>
                  <td>{l.callCount}</td>
                  <td className="nowrap">{when(l.lastCallAt || l.createdAt)}</td>
                  <td>{picker(l)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {view === 'pipeline' && (
        <div className="board">
          {STATUSES.map((s) => (
            <section key={s} className={`col ${drag?.over === s ? 'over' : ''}`} aria-label={cap(s)}
              onDragOver={(e) => { if (drag) { e.preventDefault(); if (drag.over !== s) setDrag({ ...drag, over: s }); } }} onDrop={(e) => { e.preventDefault(); drop(s); }}>
              <h2><span className={`chip s-${s}`}>{cap(s)}</span> <small>{n(s)}</small></h2>
              {found.filter((l) => l.status === s).map((l) => (
                <article key={l.id} className="lead-card" draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', l.id); e.dataTransfer.effectAllowed = 'move'; setDrag({ id: l.id }); }} onDragEnd={() => setDrag(null)}>
                  <button className="rowlink" onClick={() => onLead(l.id)}>{l.name || l.phone || l.email}</button>
                  {l.name && l.phone && <small>{l.phone}</small>}
                  {why(l) && <p>{why(l)}</p>}
                  {l.nextMeeting && <small className="booked">Booked {booking(l.nextMeeting)}</small>}
                  {picker(l)}
                </article>
              ))}
              {n(s) === 0 && <p className="sub">No leads</p>}
            </section>
          ))}
        </div>
      )}

      {form && (
        <div className="overlay" onClick={() => setForm(null)} onKeyDown={(e) => { if (e.key === 'Escape') setForm(null); }}>
          <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={add} role="dialog" aria-modal="true" aria-label="Add lead">
            <div className="sheet-head"><b>Add lead</b><button type="button" className="btn quiet sm" onClick={() => setForm(null)}>Close</button></div>
            <div className="chat">
              {error && <p className="err" role="alert">{error}</p>}
              <label>Name<input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Phone (with country code)<input value={form.phone} placeholder="+919876543210" onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label>What they need<input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
              <label>Notes<textarea rows="3" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
              <label className="check"><input type="checkbox" checked={form.meeting} onChange={(e) => setForm({ ...form, meeting: e.target.checked, date: form.date || tomorrow() })} />Add a meeting</label>
              {form.meeting && (
                <div className="two">
                  <label>Date<input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
                  <label>Time<input type="time" required value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></label>
                </div>
              )}
              {form.meeting && !followUp?.allowed && followUp?.reason && <p className="sub">Calling is off: {followUp.reason}</p>}
              <div className="rowbtns">
                {form.meeting && followUp?.allowed && <button className="btn" value="call" disabled={busy || !form.phone.trim()}>Save and call now</button>}
                <button className={`btn ${form.meeting && followUp?.allowed ? 'quiet' : ''}`} value="save" disabled={busy}>Save lead</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
