import { useState } from 'react';
import { PhoneOutgoing } from 'lucide-react';
import { api } from './api.js';
import { bookingState, dayLabel, time12 } from './lib.js';

const LABEL = {
  calling: 'Calling now', confirmed: 'Confirmed by phone', reschedule: 'Wants another time', cancel: 'Wants to cancel', callback: 'Call back later',
  wrong_person: 'Wrong person', do_not_call: 'Do not call', voicemail: 'Reached voicemail', unclear: 'No clear answer', no_answer: 'Did not answer', busy: 'Line was busy', failed: 'Call failed', no_result: 'No result received',
};
const TONE = { confirmed: 's-qualified', reschedule: 's-contacted', cancel: 'b-cancelled', callback: 's-contacted', calling: 'b-booked' };

// What came of the latest follow-up call for a booking, with what the person asked for.
export function FollowUpResult({ m }) {
  const f = m.followUp;
  if (!f) return null;
  return <div className="follow"><span className={`chip ${TONE[f.status] ?? ''}`}>{LABEL[f.status] ?? f.status}</span>{f.note && <small>{f.note}</small>}</div>;
}

// Rings the person who booked. Shown only when the account may place calls and the booking is still ahead.
export function FollowUpButton({ m, followUp, onDone, onError }) {
  const [busy, setBusy] = useState(false);
  if (!followUp?.allowed || bookingState(m) !== 'booked' || !m.phone || new Date(m.startsAt) <= new Date() || m.followUp?.status === 'do_not_call') return null;
  const calling = m.followUp?.status === 'calling';
  async function call() {
    if (!confirm(`Call ${m.name || m.phone} on ${m.phone} now?\n\nThe assistant will ask them to confirm ${dayLabel(m.localDate)} at ${time12(m.localTime)}. This is a real phone call.`)) return;
    setBusy(true); onError('');
    let problem = '';
    try { await api(`/meetings/${m.id}/follow-up`, { method: 'POST' }); } catch (e) { problem = e.message; }
    await onDone(); // refresh first: it clears the page's error
    if (problem) onError(problem);
    setBusy(false);
  }
  return <button className={`btn sm with-icon ${m.followUp ? 'quiet' : ''}`} disabled={busy || calling} onClick={call}><PhoneOutgoing size={16} strokeWidth={1.75} aria-hidden="true" />{calling ? 'Calling' : m.followUp ? 'Call again' : 'Call to confirm'}</button>;
}
