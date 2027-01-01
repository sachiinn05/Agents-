import { useEffect, useState } from 'react';
import { api } from './api.js';
import { STATUSES, cap, when, dur, dayLabel, time12, bookingState, BOOKING_LABEL } from './lib.js';
import Chevron from './Chevron.jsx';
import { FollowUpButton, FollowUpResult } from './FollowUp.jsx';
import { usePoll } from './usePoll.js';
import CallSheet from './CallSheet.jsx';

const FIELDS = ['name', 'phone', 'email', 'reason', 'notes', 'status', 'doNotCall'];
const pick = (l) => Object.fromEntries(FIELDS.map((k) => [k, l[k] ?? '']));

// One lead: profile on the left, bookings and call history on the right.
export default function LeadPage({ id, followUp, onBack }) {
  const [data, setData] = useState(null);
  const [f, setF] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stopped = false;
    api(`/leads/${id}`).then((d) => { if (!stopped) { setData(d); setF(pick(d.lead)); } }).catch((e) => { if (!stopped) setError(e.message); });
    return () => { stopped = true; };
  }, [id]);

  // Brings in new calls and bookings without touching what is being typed in the form.
  const refresh = async () => { try { setData(await api(`/leads/${id}`)); } catch (e) { setError(e.message); } };
  const calling = Boolean(data?.meetings.some((m) => m.followUp?.status === 'calling'));
  usePoll(async () => { if (calling) await refresh(); }, 8000, [calling]);

  async function run(fn) {
    setBusy(true); setError(''); setMsg('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const setLead = (lead) => { setData((d) => ({ ...d, lead })); };
  const save = (e) => { e.preventDefault(); run(async () => { const l = await api(`/leads/${id}`, { method: 'PUT', body: f }); setLead(l); setF(pick(l)); setMsg('Saved'); }); };
  const confirmMsg = () => run(async () => { setLead(await api(`/leads/${id}/confirm`, { method: 'POST' })); });
  const remove = () => { if (confirm('Delete this lead? Its calls and bookings stay.')) run(async () => { await api(`/leads/${id}`, { method: 'DELETE' }); onBack(); }); };
  const set = (k) => (e) => { setMsg(''); setF({ ...f, [k]: e.target.value }); };

  const back = <button className="back" onClick={onBack}><Chevron /> All leads</button>;
  if (!data) return <>{back}{error ? <p className="err" role="alert">{error}</p> : <p className="sub">Loading...</p>}</>;
  const { lead, calls, meetings } = data;
  const dirty = JSON.stringify(f) !== JSON.stringify(pick(lead));

  return (
    <>
      {back}
      <div className="head">
        <div><h1>{lead.name || lead.phone || lead.email}</h1><p className="sub">{lead.source === 'call' ? 'Came in by phone' : 'Added by hand'} on {when(lead.createdAt)}</p></div>
        <span className={`chip s-${lead.status}`}>{cap(lead.status)}</span>
      </div>
      <div className="lead-wrap">
        <form className="panel lead-form" onSubmit={save}>
          <label>Status<select value={f.status} onChange={set('status')}>{STATUSES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select></label>
          <label>Name<input value={f.name} onChange={set('name')} /></label>
          <label>Phone<input value={f.phone} onChange={set('phone')} placeholder="+919876543210" /></label>
          <label>Email<input type="email" value={f.email} onChange={set('email')} /></label>
          <label>What they need<textarea rows="2" value={f.reason} onChange={set('reason')} /></label>
          <label>Notes<textarea rows="4" value={f.notes} onChange={set('notes')} placeholder="Only your team sees this" /></label>
          <label className="tick"><input type="checkbox" checked={!!f.doNotCall} onChange={(e) => { setMsg(''); setF({ ...f, doNotCall: e.target.checked }); }} />Do not call this person</label>
          <div className="rowbtns"><button className="btn sm" disabled={busy || !dirty}>Save changes</button><span className="okmsg" role="status">{msg}</span></div>
          {error && <p className="err" role="alert">{error}</p>}
          <hr />
          <h3>Confirmations</h3>
          {lead.notifications.length === 0 ? <p className="sub">None sent yet</p> : (
            <ul className="plain">{lead.notifications.map((n, i) => <li key={i}><small>{n.channel === 'email' ? 'Email' : 'WhatsApp'} to {n.to}: {n.status}{n.provider === 'dummy' ? ' (test mode, nothing was really sent)' : ''}, {when(n.at)}</small></li>)}</ul>
          )}
          <div className="rowbtns">
            <button type="button" className="btn quiet sm" disabled={busy} onClick={confirmMsg}>Send confirmation</button>
            <button type="button" className="link danger" disabled={busy} onClick={remove}>Delete lead</button>
          </div>
        </form>

        <div>
          <section className="panel">
            <h2>Bookings</h2>
            {meetings.length === 0 ? <p className="sub">No bookings yet</p> : (
              <ul className="rows-list">{meetings.map((m) => (
                <li key={m.id}>
                  <div><b>{dayLabel(m.localDate, { weekday: 'short', day: 'numeric', month: 'long' })}, {time12(m.localTime)}</b><small>{[m.purpose, `${m.durationMin} min`].filter(Boolean).join(', ')}</small><FollowUpResult m={m} /></div>
                  <FollowUpButton m={m} followUp={lead.doNotCall ? null : followUp} onDone={refresh} onError={setError} />
                  <span className={`chip b-${bookingState(m)}`}>{BOOKING_LABEL[bookingState(m)]}</span>
                </li>
              ))}</ul>
            )}
          </section>
          <section className="panel">
            <h2>Calls</h2>
            {calls.length === 0 ? <p className="sub">No calls from this lead yet</p> : (
              <ul className="rows-list">{calls.map((c) => (
                <li key={c.id}>
                  <div><b>{when(c.startedAt)}</b> <small className="inline">{c.direction === 'outbound' ? 'Follow-up call, ' : ''}{dur(c.duration)}</small><p>{c.summary || c.reason || 'No summary yet.'}</p></div>
                  <button className="btn quiet sm" onClick={() => setOpen(c.id)}>Recording and transcript</button>
                </li>
              ))}</ul>
            )}
          </section>
        </div>
      </div>
      {open && <CallSheet key={open} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
