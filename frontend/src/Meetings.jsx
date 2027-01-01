import { useState } from 'react';
import { api } from './api.js';
import { usePoll } from './usePoll.js';

const CH = { email: 'Email', whatsapp: 'WhatsApp' };

export default function Meetings() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  async function load() { try { setList(await api('/meetings')); setError(''); } catch (e) { setError(e.message); } }
  usePoll(load, 30000);
  async function act(m, what) {
    if (what === 'cancel' && !confirm(`Cancel the meeting with ${m.name || m.phone || m.email}? They will be notified.`)) return;
    setBusy(m.id); setError('');
    try { await api(`/meetings/${m.id}/${what}`, { method: 'POST' }); await load(); } catch (e) { setError(e.message); } finally { setBusy(''); }
  }

  if (!list) return error ? <p className="err" role="alert">{error}</p> : null;
  return (
    <>
      <div className="head-row"><div><h1>Meetings</h1><p className="sub">Booked by the voice agent during calls. Invites go out by email and WhatsApp.</p></div></div>
      {error && <p className="err" role="alert">{error}</p>}
      {list.length === 0 ? (
        <div className="blank"><h2>No meetings yet</h2><p>When a caller agrees to a time, the agent books it and it shows up here.</p></div>
      ) : (
        <div className="table-wrap">
          <table className="leads-table">
            <thead><tr><th>When</th><th>Who</th><th>About</th><th>Invites</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td><b>{m.whenText}</b><br /><small>{m.durationMin} min</small></td>
                  <td><b>{m.name || 'Unknown'}</b><br /><small>{[m.phone, m.email].filter(Boolean).join(' · ')}</small></td>
                  <td className="reason">{m.purpose || '-'}</td>
                  <td>{m.notifications.length === 0 ? '-' : m.notifications.map((n, i) => (
                    <div key={i}><small>{CH[n.channel]}: {n.status}{n.provider === 'dummy' ? ' (test mode)' : ''}{n.error ? ` - ${n.error}` : ''}</small></div>
                  ))}</td>
                  <td>{m.status === 'booked' ? 'Booked' : 'Cancelled'}</td>
                  <td>{m.status === 'booked' && (
                    <span className="actions">
                      <button className="btn quiet" disabled={busy === m.id} onClick={() => act(m, 'resend')}>Resend</button>
                      <button className="btn quiet" disabled={busy === m.id} onClick={() => act(m, 'cancel')}>Cancel</button>
                    </span>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
