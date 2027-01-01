import { useState } from 'react';
import { api } from './api.js';
import Blank from './Blank.jsx';
import Chevron from './Chevron.jsx';
import { FollowUpButton, FollowUpResult } from './FollowUp.jsx';
import { usePoll } from './usePoll.js';
import { todayIso, isoDay, dayLabel, time12, bookingState, BOOKING_LABEL } from './lib.js';

const CH = { email: 'Email', whatsapp: 'WhatsApp' };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Full weeks (Monday first) covering the month "YYYY-MM".
function monthDays(month) {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const total = Math.ceil((lead + new Date(Date.UTC(y, m, 0)).getUTCDate()) / 7) * 7;
  return Array.from({ length: total }, (_, i) => isoDay(new Date(Date.UTC(y, m - 1, 1 - lead + i))));
}
const shift = (month, by) => { const [y, m] = month.split('-').map(Number); return isoDay(new Date(Date.UTC(y, m - 1 + by, 1))).slice(0, 7); };

export default function Meetings({ followUp, offsetMin, onLead }) {
  const today = todayIso(offsetMin);
  const [list, setList] = useState(null);
  const [view, setView] = useState('calendar');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState(today);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  async function load() { try { setList(await api('/meetings')); setError(''); } catch (e) { setError(e.message); } }
  const calling = Boolean(list?.some((m) => m.followUp?.status === 'calling'));
  usePoll(load, calling ? 8000 : 30000, [calling]); // look more often while a follow-up call is running
  async function act(m, what) {
    if (what === 'cancel' && !confirm(`Cancel the meeting with ${m.name || m.phone || m.email}? They will be notified.`)) return;
    setBusy(m.id); setError('');
    try { await api(`/meetings/${m.id}/${what}`, { method: 'POST' }); await load(); } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  function go(iso) { setDay(iso); setMonth(iso.slice(0, 7)); }

  if (!list) return error ? <p className="err" role="alert">{error}</p> : <p className="sub">Loading...</p>;

  const byDay = new Map();
  for (const m of [...list].reverse()) byDay.set(m.localDate, [...(byDay.get(m.localDate) ?? []), m]); // reversed: earliest first
  const count = (iso) => (byDay.get(iso) ?? []).filter((m) => m.status === 'booked').length;
  const upcoming = list.filter((m) => bookingState(m) === 'booked');
  const agenda = byDay.get(day) ?? [];

  const buttons = (m) => bookingState(m) === 'booked' && (
    <span className="rowbtns">
      <FollowUpButton m={m} followUp={followUp} onDone={load} onError={setError} />
      <button className="btn quiet sm" disabled={busy === m.id} onClick={() => act(m, 'resend')}>Resend invite</button>
      <button className="btn quiet sm" disabled={busy === m.id} onClick={() => act(m, 'cancel')}>Cancel</button>
    </span>
  );
  const who = (m) => (m.lead ? <button className="rowlink" onClick={() => onLead(m.lead)}>{m.name || m.phone || 'Unknown'}</button> : <b>{m.name || m.phone || 'Unknown'}</b>);
  const chip = (m) => <span className={`chip b-${bookingState(m)}`}>{BOOKING_LABEL[bookingState(m)]}</span>;
  const invites = (m) => m.notifications.map((n, i) => (
    <small key={i}>{CH[n.channel]}: {n.status}{n.provider === 'dummy' ? ' (test mode)' : ''}{n.error ? `, ${n.error}` : ''}</small>
  ));

  return (
    <>
      <div className="head">
        <div><h1>Bookings</h1><p className="sub">{count(today)} today, {upcoming.length} upcoming</p></div>
        <div className="seg" role="group" aria-label="View">
          {[['calendar', 'Calendar'], ['list', 'List']].map(([k, label]) => <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>)}
        </div>
      </div>
      {error && <p className="err" role="alert">{error}</p>}

      {view === 'calendar' && (
        <div className="cal-wrap">
          <div className="panel cal">
            <div className="cal-head">
              <h2>{dayLabel(`${month}-01`, { month: 'long', year: 'numeric' })}</h2>
              <span className="rowbtns">
                <button className="btn quiet sm" onClick={() => go(today)}>Today</button>
                <button className="btn quiet sm icon" aria-label="Previous month" onClick={() => setMonth(shift(month, -1))}><Chevron /></button>
                <button className="btn quiet sm icon" aria-label="Next month" onClick={() => setMonth(shift(month, 1))}><Chevron right /></button>
              </span>
            </div>
            <div className="cal-grid cal-week" aria-hidden="true">{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
            <div className="cal-grid">
              {monthDays(month).map((iso) => {
                const items = byDay.get(iso) ?? [];
                return (
                  <button key={iso} className={`cell ${iso.slice(0, 7) !== month ? 'out' : ''} ${iso === today ? 'today' : ''}`} aria-pressed={iso === day}
                    aria-label={`${dayLabel(iso)}, ${count(iso)} booked`} onClick={() => setDay(iso)}>
                    <span className="num">{Number(iso.slice(8))}</span>
                    {items.slice(0, 2).map((m) => <span key={m.id} className={`ev b-${bookingState(m)}`}><span>{time12(m.localTime)}</span><b>{m.name || m.phone}</b></span>)}
                    {items.length > 2 && <span className="more">{items.length - 2} more</span>}
                    {items.length > 0 && <span className="dot">{items.length}</span>}
                  </button>
                );
              })}
            </div>
          </div>
          <section className="panel agenda" aria-live="polite">
            <h2>{day === today ? 'Today' : dayLabel(day)}</h2>
            {day === today && <p className="sub">{dayLabel(day)}</p>}
            {agenda.length === 0 ? <p className="sub agenda-empty">Nothing booked on this day</p> : (
              <ol>{agenda.map((m) => (
                <li key={m.id}>
                  <div className="sec-head"><b>{time12(m.localTime)}</b>{chip(m)}</div>
                  <div>{who(m)} <small>{m.durationMin} min</small></div>
                  {m.purpose && <p>{m.purpose}</p>}
                  <small>{[m.phone, m.email].filter(Boolean).join(', ')}</small>
                  {m.location && <small>{m.location}</small>}
                  {invites(m)}
                  <FollowUpResult m={m} />
                  {buttons(m)}
                </li>
              ))}</ol>
            )}
          </section>
        </div>
      )}

      {view === 'list' && (list.length === 0 ? (
        <Blank figure="bookings" title="No bookings yet"><p>When a caller agrees to a time, the assistant books it and it shows up here.</p></Blank>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th>Client</th><th>Date and time</th><th>About</th><th>Invites</th><th>Status</th><th><span className="vh">Actions</span></th></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td>{who(m)}<small>{[m.phone, m.email].filter(Boolean).join(', ')}</small></td>
                  <td className="nowrap">{dayLabel(m.localDate, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}<small>{time12(m.localTime)}, {m.durationMin} min</small></td>
                  <td className="reason">{m.purpose || '-'}</td>
                  <td>{m.notifications.length ? invites(m) : '-'}</td>
                  <td>{chip(m)}<FollowUpResult m={m} /></td>
                  <td>{buttons(m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}
