import { useState } from 'react';
import { downloadRecording, downloadTranscript } from './download.js';
import { when, dur } from './lib.js';
import Avatar from './Avatar.jsx';
import CallSheet from './CallSheet.jsx';

// Rows come from GET /calls. Each row opens the call; the two buttons download its files directly.
export default function CallTable({ calls, showBusiness = true }) {
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function get(c, kind) {
    setBusy(c.id + kind); setError('');
    try { await (kind === 'rec' ? downloadRecording(c) : downloadTranscript(c)); }
    catch (e) { setError(`${c.lead?.name || c.caller || 'Call'}: ${e.message}`); } finally { setBusy(''); }
  }

  return (
    <>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>Caller</th><th>Why they called</th>{showBusiness && <th>Answered for</th>}<th>When</th><th>Length</th><th>Download</th></tr></thead>
          <tbody>
            {calls.map((c) => (
              <tr key={c.id} className="click" onClick={() => setOpen(c.id)}>
                <td><div className="person"><Avatar name={c.lead?.name} /><div><button className="rowlink" onClick={(e) => { e.stopPropagation(); setOpen(c.id); }}>{c.lead?.name || c.caller || 'Unknown caller'}</button>{c.lead?.name && <small>{c.caller}</small>}{c.direction === 'outbound' && <small>We called them</small>}</div></div></td>
                <td className="reason">{c.reason || c.summary || '-'}</td>
                {showBusiness && <td>{c.orgName || '-'}</td>}
                <td className="nowrap">{when(c.startedAt)}</td>
                <td className="nowrap">{dur(c.duration)}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  <span className="rowbtns">
                    <button className="btn quiet sm" disabled={!c.hasRecording || busy === `${c.id}rec`} title={c.hasRecording ? undefined : 'No recording for this call'} onClick={() => get(c, 'rec')}>{busy === `${c.id}rec` ? 'Getting...' : 'Recording'}</button>
                    <button className="btn quiet sm" disabled={!c.lines || busy === `${c.id}txt`} title={c.lines ? undefined : 'No transcript for this call'} onClick={() => get(c, 'txt')}>Transcript</button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <CallSheet key={open} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
