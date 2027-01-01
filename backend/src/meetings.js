// Meeting helpers: turn what the caller said into a time, build the calendar invite (.ics) and the invite texts.

// date "2026-12-10", time "15:30", in a fixed UTC offset (minutes). Default is India time (+330). Returns a Date or null.
export function parseWhen(date, time, offsetMin = 330) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? '').trim());
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? '').trim());
  if (!d || !t) return null;
  const [y, mo, da, h, mi] = [+d[1], +d[2], +d[3], +t[1], +t[2]];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null;
  const when = new Date(Date.UTC(y, mo - 1, da, h, mi) - offsetMin * 60000);
  return Number.isNaN(when.getTime()) ? null : when;
}

export function formatWhen(date, offsetMin = 330) {
  const local = new Date(date.getTime() + offsetMin * 60000);
  const day = local.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const time = local.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });
  const sign = offsetMin >= 0 ? '+' : '-', a = Math.abs(offsetMin);
  const zone = offsetMin === 330 ? 'IST' : `UTC${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  return `${day}, ${time} ${zone}`;
}

const utc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const fold = (line) => (line.length <= 73 ? line : line.match(/.{1,73}/g).join('\r\n '));

export function buildIcs({ uid, startsAt, durationMin = 30, title, description = '', location = '', organizerEmail = '', attendeeEmail = '', attendeeName = '', cancel = false }) {
  const end = new Date(startsAt.getTime() + durationMin * 60000);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Inbound Voice Agent//EN', 'CALSCALE:GREGORIAN', `METHOD:${cancel ? 'CANCEL' : 'REQUEST'}`,
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${utc(new Date())}`, `DTSTART:${utc(startsAt)}`, `DTEND:${utc(end)}`,
    `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(description)}`,
    ...(location ? [`LOCATION:${esc(location)}`] : []),
    ...(organizerEmail ? [`ORGANIZER:mailto:${organizerEmail}`] : []),
    ...(attendeeEmail ? [`ATTENDEE;CN=${esc(attendeeName || attendeeEmail)};RSVP=TRUE:mailto:${attendeeEmail}`] : []),
    `STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`, 'SEQUENCE:0', 'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function inviteText({ name, orgName, purpose, startsAt, durationMin, location, offsetMin, cancel = false }) {
  const hi = name ? `Hello ${name}` : 'Hello';
  const when = formatWhen(startsAt, offsetMin);
  if (cancel) return { subject: `Cancelled: your meeting with ${orgName}`, text: `${hi},\n\nYour meeting with ${orgName} on ${when} has been cancelled.\n\nRegards,\n${orgName}` };
  return {
    subject: `Meeting confirmed with ${orgName}: ${when}`,
    text: `${hi},\n\nYour meeting with ${orgName} is confirmed.\n\nWhen: ${when} (${durationMin} min)\n${purpose ? `About: ${purpose}\n` : ''}${location ? `Where: ${location}\n` : ''}\nA calendar invite is attached to this email.\n\nRegards,\n${orgName}`,
  };
}

// Start times ("HH:MM", every 30 minutes) for a meeting that fits between open and close.
export function daySlots(date, open, close, durationMin) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '').trim())) return [];
  const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const out = [];
  for (let m = min(open); m + durationMin <= min(close); m += 30) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}
