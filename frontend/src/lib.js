export const KIND_LABEL = { school: 'School', hospital: 'Hospital', custom: 'Custom' };
export const STATUSES = ['new', 'contacted', 'qualified', 'closed'];
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

export const when = (s) => (s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\b[ap]m\b/, (x) => x.toUpperCase()) : '-');
export const dur = (sec) => { const s = Math.round(sec || 0); return s < 60 ? `${s} sec` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} sec` : ''}`; };

// Calendar days are plain "YYYY-MM-DD" strings in the business's timezone (sent by the backend), never the browser's.
export const isoDay = (d) => d.toISOString().slice(0, 10);
export const todayIso = (offsetMin = 330) => isoDay(new Date(Date.now() + offsetMin * 60000));
export const dayLabel = (iso, opts = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });
export const time12 = (t) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3)} ${h < 12 ? 'AM' : 'PM'}`; };

export const isPast = (m) => new Date(m.startsAt).getTime() + m.durationMin * 60000 < Date.now();
export const bookingState = (m) => (m.status === 'cancelled' ? 'cancelled' : isPast(m) ? 'past' : 'booked');
export const BOOKING_LABEL = { booked: 'Booked', past: 'Past', cancelled: 'Cancelled' };
