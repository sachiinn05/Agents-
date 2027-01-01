import { useState } from 'react';
import { api } from './api.js';
import { usePoll } from './usePoll.js';
import { STATUSES, cap, todayIso, isoDay, dayLabel, time12, bookingState } from './lib.js';
import CallTable from './CallTable.jsx';

export default function Overview({ live, agents, go }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  usePoll(async () => {
    try { const [calls, leads, meetings] = await Promise.all([api('/calls'), api('/leads'), api('/meetings')]); setD({ calls, leads: leads.leads, meetings }); setError(''); }
    catch (e) { setError(e.message); }
  }, 30000);

  const today = todayIso(live.offsetMin);
  const answering = agents.find((a) => a.id === live.mineId);
  const dayOf = (s) => isoDay(new Date(new Date(s).getTime() + (live.offsetMin ?? 330) * 60000));
  const next = d ? d.meetings.filter((m) => bookingState(m) === 'booked').reverse() : [];
  const tiles = d && [
    ['Calls today', d.calls.filter((c) => dayOf(c.startedAt) === today).length, 'calls'],
    ['New leads today', d.leads.filter((l) => dayOf(l.createdAt) === today).length, 'leads'],
    ['Bookings today', d.meetings.filter((m) => m.status === 'booked' && m.localDate === today).length, 'bookings'],
    ['Upcoming bookings', next.length, 'bookings'],
  ];

  return (
    <>
      <div className="head">
        <div><h1>{dayLabel(today)}</h1>
          <p className="sub">{answering ? <><span className="on-dot" /> {answering.orgName} is answering{live.number ? ` ${live.number}` : ' calls'}</> : 'No assistant is answering calls right now.'}</p></div>
        {!answering && <button className="btn" onClick={() => go('assistants')}>Switch one on</button>}
      </div>
      {error && <p className="err" role="alert">{error}</p>}
      {!d ? !error && <p className="sub">Loading...</p> : (
        <>
          <div className="tiles">{tiles.map(([label, v, page]) => <button key={label} className="tile" onClick={() => go(page)}><span>{label}</span><b>{v}</b></button>)}</div>
          <div className="duo">
            <section className="panel">
              <div className="sec-head"><h2>Next bookings</h2><button className="link" onClick={() => go('bookings')}>Open calendar</button></div>
              {next.length === 0 ? <p className="sub">Nothing booked yet.</p> : (
                <ul className="rows-list">{next.slice(0, 5).map((m) => (
                  <li key={m.id}>
                    <div>{m.lead ? <button className="rowlink" onClick={() => go('leads', m.lead)}>{m.name || m.phone}</button> : <b>{m.name || m.phone}</b>}<small>{m.purpose || `${m.durationMin} min`}</small></div>
                    <div className="at"><b>{time12(m.localTime)}</b><small>{m.localDate === today ? 'Today' : dayLabel(m.localDate, { weekday: 'short', day: 'numeric', month: 'short' })}</small></div>
                  </li>
                ))}</ul>
              )}
            </section>
            <section className="panel">
              <div className="sec-head"><h2>Lead pipeline</h2><button className="link" onClick={() => go('leads')}>Open leads</button></div>
              <ul className="bars">{STATUSES.map((s) => {
                const v = d.leads.filter((l) => l.status === s).length;
                return <li key={s}><span>{cap(s)}</span><span className="track"><i style={{ width: `${d.leads.length ? (v / d.leads.length) * 100 : 0}%` }} /></span><b>{v}</b></li>;
              })}</ul>
            </section>
          </div>
          <div className="sec-head"><h2>Latest calls</h2><button className="link" onClick={() => go('calls')}>All calls</button></div>
          {d.calls.length === 0 ? <div className="blank"><h2>No calls yet</h2><p>Calls show up here as soon as they end.</p></div> : <CallTable calls={d.calls.slice(0, 5)} showBusiness={false} />}
        </>
      )}
    </>
  );
}
