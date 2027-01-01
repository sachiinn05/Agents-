import { useState } from 'react';
import { api } from './api.js';
import { usePoll } from './usePoll.js';
import { STATUSES, cap, todayIso, isoDay, dayLabel, time12, bookingState } from './lib.js';
import Avatar from './Avatar.jsx';
import CallChart from './CallChart.jsx';
import CallTable from './CallTable.jsx';
import Blank from './Blank.jsx';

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

  const days = d && Array.from({ length: 14 }, (_, i) => {
    const iso = isoDay(new Date(Date.parse(`${today}T00:00:00Z`) - (13 - i) * 864e5));
    return { iso, count: d.calls.filter((c) => dayOf(c.startedAt) === iso).length };
  }).filter((x) => d.calls.length < 200 || x.iso > dayOf(d.calls.at(-1).startedAt) || x.iso === today); // the API sends the latest 200 calls: leave out days it may not cover fully

  return (
    <>
      <header className="banner">
        <h1>{dayLabel(today)}</h1>
        <p>{answering ? <><span className="on-dot" /> {answering.orgName} is answering{live.number ? '' : ' calls'}</> : 'No assistant is answering calls right now'}</p>
        {answering && live.number && <p className="banner-num">{live.number}</p>}
        {!answering && <button className="btn" onClick={() => go('assistants')}>Switch one on</button>}
      </header>
      {error && <p className="err" role="alert">{error}</p>}
      {!d ? !error && <p className="sub">Loading...</p> : (
        <>
          <div className="tiles">{tiles.map(([label, v, page]) => <button key={label} className="tile" onClick={() => go(page)}><span>{label}</span><b>{v}</b></button>)}</div>
          <div className="duo">
            <div className="stack">
              <section className="panel">
                <div className="sec-head"><h2>Calls in the last {days.length === 1 ? 'day' : `${days.length} days`}</h2><button className="link" onClick={() => go('calls')}>Open calls</button></div>
                <CallChart days={days} />
              </section>
              <section className="panel">
                <div className="sec-head"><h2>Lead pipeline</h2><button className="link" onClick={() => go('leads')}>Open leads</button></div>
                <div className="stages">{STATUSES.map((s) => {
                  const v = d.leads.filter((l) => l.status === s).length;
                  return <div key={s} className={`stage s-${s}`} style={{ flexGrow: v }}><i /><b>{v}</b><span>{cap(s)}</span></div>;
                })}</div>
              </section>
            </div>
            <section className="panel">
              <div className="sec-head"><h2>Next bookings</h2><button className="link" onClick={() => go('bookings')}>Open calendar</button></div>
              {next.length === 0 ? <p className="sub">Nothing booked yet</p> : (
                <ul className="rows-list">{next.slice(0, 5).map((m) => (
                  <li key={m.id}>
                    <Avatar name={m.name} />
                    <div>{m.lead ? <button className="rowlink" onClick={() => go('leads', m.lead)}>{m.name || m.phone}</button> : <b>{m.name || m.phone}</b>}<small>{m.purpose || `${m.durationMin} min`}</small></div>
                    <div className="at"><b>{time12(m.localTime)}</b><small>{m.localDate === today ? 'Today' : dayLabel(m.localDate, { weekday: 'short', day: 'numeric', month: 'short' })}</small></div>
                  </li>
                ))}</ul>
              )}
            </section>
          </div>
          <div className="sec-head"><h2>Latest calls</h2><button className="link" onClick={() => go('calls')}>All calls</button></div>
          {d.calls.length === 0 ? <Blank figure="calls" title="No calls yet"><p>Calls show up here as soon as they end.</p></Blank> : <CallTable calls={d.calls.slice(0, 5)} showBusiness={false} />}
        </>
      )}
    </>
  );
}
