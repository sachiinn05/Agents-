// Google Calendar: read busy times, create the meeting (Google emails the invite from the connected account), cancel it.
// Off until credentials exist. To take them from the database later, only getCredentials needs to change.
const API = 'https://www.googleapis.com/calendar/v3';

export function createGoogleCalendar({ getCredentials, calendarId = 'primary', fetchImpl = fetch, timeoutMs = 6000 }) {
  let cached = { token: '', until: 0 };
  async function accessToken() {
    if (Date.now() < cached.until) return cached.token;
    const { clientId, clientSecret, refreshToken } = await getCredentials();
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }).toString(),
      signal: AbortSignal.timeout(timeoutMs), // a caller is waiting on the line
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(`Google sign-in failed: ${data.error_description || data.error || res.status}`);
    cached = { token: data.access_token, until: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000 };
    return cached.token;
  }

  async function request(method, path, body) {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (method === 'DELETE' && (res.ok || res.status === 404 || res.status === 410)) return {};
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Google Calendar returned ${res.status}`);
    return data;
  }

  const events = `/calendars/${encodeURIComponent(calendarId)}/events`;
  return {
    configured: true,
    async busyTimes(from, to) {
      const data = await request('POST', '/freeBusy', { timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: calendarId }] });
      const cal = data.calendars?.[calendarId];
      if (!cal || cal.errors?.length) throw new Error(`Google Calendar cannot read "${calendarId}"`);
      return (cal.busy ?? []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
    },
    async createEvent({ startsAt, durationMin, title, description, location, attendeeEmail, attendeeName }) {
      const data = await request('POST', `${events}?sendUpdates=all`, {
        summary: title,
        description,
        ...(location ? { location } : {}),
        start: { dateTime: startsAt.toISOString() },
        end: { dateTime: new Date(startsAt.getTime() + durationMin * 60000).toISOString() },
        ...(attendeeEmail ? { attendees: [{ email: attendeeEmail, ...(attendeeName ? { displayName: attendeeName } : {}) }] } : {}),
      });
      return data.id;
    },
    deleteEvent: (id) => request('DELETE', `${events}/${encodeURIComponent(id)}?sendUpdates=all`),
  };
}

export function calendarFromEnv(env) {
  const creds = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, refreshToken: env.GOOGLE_REFRESH_TOKEN };
  if (!creds.clientId || !creds.clientSecret || !creds.refreshToken) return { configured: false };
  return createGoogleCalendar({ getCredentials: async () => creds, calendarId: env.GOOGLE_CALENDAR_ID || 'primary' });
}
