import { useState } from 'react';
import { api } from './api.js';
import { usePoll } from './usePoll.js';
import CallTable from './CallTable.jsx';
import Blank from './Blank.jsx';

export default function Calls() {
  const [calls, setCalls] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  usePoll(async () => { try { setCalls(await api('/calls')); setError(''); } catch (e) { setError(e.message); } }, 30000);

  const find = q.trim().toLowerCase();
  const shown = (calls ?? []).filter((c) => !find || [c.caller, c.lead?.name, c.reason, c.summary, c.orgName].some((v) => v?.toLowerCase().includes(find)));
  return (
    <>
      <div className="head">
        <div><h1>Calls</h1><p className="sub">Every answered call, with its recording and transcript</p></div>
        {calls?.length > 0 && <input className="search" type="search" placeholder="Search name, number or reason" aria-label="Search calls" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      {error && <p className="err" role="alert">{error}</p>}
      {calls === null ? !error && <p className="sub">Loading...</p>
        : calls.length === 0 ? <Blank figure="calls" title="No calls yet"><p>When someone calls your number while an assistant is switched on, the call appears here.</p></Blank>
        : shown.length === 0 ? <Blank figure="nomatch" title="No match"><p>No call matches "{q}".</p></Blank>
        : <CallTable calls={shown} />}
    </>
  );
}
