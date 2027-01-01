import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { sign } from '../src/signature.js';

const config = { recordingRetryMs: [0], jwtSecret: 'x'.repeat(32), toolToken: 'tool', webhookSecret: 'whsec', staticNumber: '+918044620704', webhookToleranceSec: 600 };
const fakeWav = Buffer.from('RIFFfakewav');
const asked = [];
const sarvam = { configured: true, async fetchRecording(a) { asked.push(a); return a.interactionId === 'none' ? new Response('', { status: 404 }) : new Response(fakeWav, { headers: { 'content-type': 'audio/wav' } }); } };
const grok = { async draftInstructions() { return 'Help with admissions.'; } };

let mongo, server, base;
test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  server = createApp({ config, grok, sarvam }).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await mongoose.disconnect(); await mongo.stop(); });

const call = (path, { method = 'GET', body, token, headers = {} } = {}) =>
  fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
const signup = async (email) => (await (await call('/api/auth/signup', { method: 'POST', body: { email, name: 'T', password: 'password123' } })).json()).token;
const mk = async (t, over = {}) => (await call('/api/agents', { method: 'POST', token: t, body: { orgName: 'City School', type: 'school', agentName: 'Asha', greeting: 'Hi {{org}}', instructions: 'Help.', knowledge: 'Timings: 8-2', ...over } })).json();
const lookup = (body = {}, token = 'tool') => call('/api/inbound/lookup', { method: 'POST', token, body });
const hook = (payload, secret = 'whsec') => {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  return call('/api/inbound/webhook', { method: 'POST', body: raw, headers: { 'sarvam-timestamp': ts, 'sarvam-signature': sign(secret, ts, raw) } });
};

test('signup, login, wrong password, duplicate email, auth required', async () => {
  assert.equal((await call('/api/auth/signup', { method: 'POST', body: { email: 'bad', name: 'x', password: 'password123' } })).status, 400);
  await signup('a@x.com');
  assert.equal((await call('/api/auth/signup', { method: 'POST', body: { email: 'A@x.com', name: 'x', password: 'password123' } })).status, 409);
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'a@x.com', password: 'nope' } })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'a@x.com', password: 'password123' } })).status, 200);
  assert.equal((await call('/api/agents')).status, 401);
});

test('users only see and change their own agents', async () => {
  const t1 = await signup('u1@x.com'), t2 = await signup('u2@x.com');
  const a = await mk(t1);
  assert.equal((await (await call('/api/agents', { token: t2 })).json()).length, 0);
  assert.equal((await call(`/api/agents/${a.id}`, { method: 'PUT', token: t2, body: { agentName: 'Evil' } })).status, 404);
  assert.equal((await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t2 })).status, 404);
  assert.equal((await call(`/api/agents/${a.id}`, { method: 'PUT', token: t1, body: { transferNumber: '12345' } })).status, 400);
  assert.equal((await call(`/api/agents/${a.id}`, { method: 'PUT', token: t1, body: { agentName: 'Meera' } })).status, 200);
});

test('lookup: token required, fallback when nobody is live, serves the live agent', async () => {
  assert.equal((await lookup({}, 'wrong')).status, 401);
  const none = await (await lookup()).json();
  assert.match(none.greeting, /cannot take your call/);

  const t = await signup('l@x.com');
  const a = await mk(t);
  assert.equal((await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t })).status, 200);
  const j = await (await lookup({ interaction_id: 'i-live' })).json();
  assert.equal(j.greeting, 'Hi City School');
  assert.match(j.instructions, /Timings: 8-2/);
  const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // India time
  assert.ok(j.instructions.startsWith('Today is ') && j.instructions.includes(`(${day})`), j.instructions);

  const live = await (await call('/api/live', { token: t })).json();
  assert.equal(live.number, '+918044620704');
  assert.equal(live.mineId, a.id);
  const other = await (await call('/api/live', { token: await signup('l2@x.com') })).json();
  assert.equal(other.someoneLive, true);
  assert.equal(other.mineId, null);

  assert.equal((await call(`/api/agents/${a.id}/make-offline`, { method: 'POST', token: t })).status, 200);
  assert.match((await (await lookup()).json()).greeting, /cannot take your call/);
});

test('switching live agent mid-call keeps the call on the agent that answered it', async () => {
  const t = await signup('s@x.com');
  const school = await mk(t, { orgName: 'School A' }), clinic = await mk(t, { orgName: 'Clinic B', type: 'hospital' });
  await call(`/api/agents/${school.id}/make-live`, { method: 'POST', token: t });
  await lookup({ interaction_id: 'int-switch' });                           // call starts on School A
  await call(`/api/agents/${clinic.id}/make-live`, { method: 'POST', token: t }); // owner switches mid-call
  assert.equal((await hook({ interaction_id: 'int-switch', user_phone_number: '+917948229484', agent_phone_number: '+918044620704', duration: 30, interaction_transcript: [{ role: 'agent', en_text: 'Hello' }] })).status, 200);
  assert.equal((await hook({ interaction_id: 'int-switch', duration: 30 })).status, 200); // retry, no duplicate
  const schoolCalls = await (await call(`/api/agents/${school.id}/calls`, { token: t })).json();
  const clinicCalls = await (await call(`/api/agents/${clinic.id}/calls`, { token: t })).json();
  assert.equal(schoolCalls.length, 1);
  assert.equal(clinicCalls.length, 0);
  const one = await (await call(`/api/calls/${schoolCalls[0].id}`, { token: t })).json();
  assert.equal(one.transcript[0].text, 'Hello');
});

test('webhook: bad signature rejected, other users cannot read the call, unknown call is 404', async () => {
  const t = await signup('w@x.com'), other = await signup('w2@x.com');
  const a = await mk(t);
  await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
  assert.equal((await hook({ interaction_id: 'int-bad' }, 'wrong-secret')).status, 401);
  assert.equal((await hook({ interaction_id: 'int-ok', duration: 5 })).status, 200);
  const calls = await (await call(`/api/agents/${a.id}/calls`, { token: t })).json();
  assert.equal(calls.length, 1);
  assert.equal((await call(`/api/calls/${calls[0].id}`, { token: other })).status, 404);
  assert.equal((await call(`/api/agents/${a.id}/calls`, { token: other })).status, 404);
  await call(`/api/agents/${a.id}`, { method: 'DELETE', token: t });
  assert.equal((await hook({ interaction_id: 'int-after-delete' })).status, 404);
});

test('draft instructions uses the LLM client', async () => {
  const t = await signup('g@x.com');
  const r = await call('/api/agents/draft-instructions', { method: 'POST', token: t, body: { orgName: 'S', type: 'school', description: 'admissions help' } });
  assert.equal((await r.json()).instructions, 'Help with admissions.');
});

test('webhook accepts a secret URL token when no signing secret is set', async () => {
  const s2 = createApp({ config: { ...config, webhookSecret: '', webhookUrlToken: 'urltok' }, grok }).listen(0);
  const u = `http://127.0.0.1:${s2.address().port}/api/inbound/webhook`;
  try {
    assert.equal((await fetch(u, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await fetch(`${u}?token=urltok`, { method: 'POST', body: '{"interaction_id":"x"}' })).status, 404); // authorised, but no live agent
  } finally { s2.close(); }
});

test('working hours: lookup says closed outside the hours', async () => {
  const { isOpenNow } = await import('../src/app.js');
  const a = { hoursEnabled: true, openTime: '08:00', closeTime: '17:00' };
  assert.equal(isOpenNow(a, new Date('2026-12-04T05:00:00Z')), true);   // 10:30 India
  assert.equal(isOpenNow(a, new Date('2026-12-04T13:00:00Z')), false);  // 18:30 India
  assert.equal(isOpenNow({ ...a, hoursEnabled: false }, new Date('2026-12-04T13:00:00Z')), true);
  assert.equal(isOpenNow({ hoursEnabled: true, openTime: '22:00', closeTime: '06:00' }, new Date('2026-12-04T20:00:00Z')), true); // 01:30 India
});

test('phase 2: call creates a lead with summary, recording and dummy confirmations', async () => {
  const t = await signup('p2@x.com');
  const a = await mk(t);
  await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
  await lookup({ interaction_id: 'p2-call' });
  assert.equal((await hook({
    interaction_id: 'p2-call', user_phone_number: '+919800000001', agent_phone_number: '+918044620704', duration: 42,
    app_id: 'app-1', final_agent_variables: { name: 'Ravi', email: 'ravi@x.com' },
    interaction_transcript: [{ role: 'agent', en_text: 'Hello' }, { role: 'user', en_text: 'I want admission for class 5' }],
  })).status, 200);

  let leads;
  for (let i = 0; i < 50; i++) { // post-call work runs in the background
    leads = await (await call('/api/leads', { token: t })).json();
    if (leads.leads[0]?.notifications.length) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const l = leads.leads[0];
  assert.equal(l.name, 'Ravi'); assert.equal(l.source, 'call'); assert.equal(leads.stats.total, 1);
  assert.deepEqual(l.notifications.map((n) => [n.channel, n.status, n.provider]), [['email', 'sent', 'dummy'], ['whatsapp', 'sent', 'dummy']]);
  const c = await (await call(`/api/leads/${l.id}/call`, { token: t })).json();
  assert.equal(c.hasRecording, true);
  for (let i = 0; i < 50 && (await mongoose.connection.db.collection('recordings.files').countDocuments()) === 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await mongoose.connection.db.collection('recordings.files').countDocuments(), 1); // fetched on its own when the call ended
  const [{ id: callId }] = await (await call(`/api/agents/${a.id}/calls`, { token: t })).json();
  const audio = await call(`/api/calls/${callId}/audio`, { token: t });
  assert.equal(audio.status, 200); assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.equal(Buffer.from(await audio.arrayBuffer()).toString(), 'RIFFfakewav');
  assert.deepEqual(asked.at(-1), { appId: 'app-1', interactionId: 'p2-call' });
  assert.equal((await call(`/api/calls/${callId}/audio`, { token: await signup('p5@x.com') })).status, 404);
  assert.equal((await call(`/api/calls/${callId}/audio`)).status, 401);
  assert.match(c.summary, /admission/);

  // a repeat call from the same number updates the same lead
  await hook({ interaction_id: 'p2-call-2', user_phone_number: '+919800000001', interaction_transcript: [{ role: 'user', text: 'x', en_text: 'Hi again' }] });
  for (let i = 0; i < 50; i++) { leads = await (await call('/api/leads', { token: t })).json(); if (leads.leads[0].notifications.length > 2) break; await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(leads.leads.length, 1);
});

test('phase 2: manual leads, status, confirm, recording link, isolation', async () => {
  const t1 = await signup('p3@x.com'), t2 = await signup('p4@x.com');
  assert.equal((await call('/api/leads', { method: 'POST', token: t1, body: {} })).status, 400);
  assert.equal((await call('/api/leads', { method: 'POST', token: t1, body: { name: 'A', phone: '123' } })).status, 400);
  const l = await (await call('/api/leads', { method: 'POST', token: t1, body: { name: 'Asha', phone: '+919811111111', email: 'asha@x.com' } })).json();
  assert.equal((await call(`/api/leads/${l.id}`, { method: 'PUT', token: t1, body: { status: 'bogus' } })).status, 400);
  assert.equal((await (await call(`/api/leads/${l.id}`, { method: 'PUT', token: t1, body: { status: 'contacted' } })).json()).status, 'contacted');
  assert.equal((await call(`/api/leads/${l.id}`, { method: 'PUT', token: t2, body: { status: 'closed' } })).status, 404);
  assert.equal((await call(`/api/leads/${l.id}/confirm`, { method: 'POST', token: t2 })).status, 404);
  const done = await (await call(`/api/leads/${l.id}/confirm`, { method: 'POST', token: t1 })).json();
  assert.equal(done.notifications.length, 2);

  const a = await mk(t1);
  await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t1 });
  await hook({ interaction_id: 'rec-1', duration: 3 });
  const [{ id }] = await (await call(`/api/agents/${a.id}/calls`, { token: t1 })).json();
  assert.equal((await call(`/api/calls/${id}/recording`, { method: 'PUT', token: t1, body: { url: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await call(`/api/calls/${id}/recording`, { method: 'PUT', token: t2, body: { url: 'https://a.b/c.mp3' } })).status, 404);
  assert.equal((await call(`/api/calls/${id}/recording`, { method: 'PUT', token: t1, body: { url: 'https://a.b/c.mp3' } })).status, 200);
  assert.equal((await call(`/api/leads/${l.id}`, { method: 'DELETE', token: t1 })).status, 200);
});

test('phase 2: uploaded recording is stored, played back, replaced and removed', async () => {
  const t1 = await signup('up1@x.com'), t2 = await signup('up2@x.com');
  const a = await mk(t1);
  await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t1 });
  await hook({ interaction_id: 'up-1', duration: 3 }); // no app id, so nothing to fetch from the voice platform
  const [{ id }] = await (await call(`/api/agents/${a.id}/calls`, { token: t1 })).json();
  const put = (token, type, body) => fetch(`${base}/api/calls/${id}/recording-file`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body });
  assert.equal((await put(t1, 'text/plain', 'hello')).status, 415);
  assert.equal((await put(t2, 'audio/wav', Buffer.from('RIFFx'))).status, 404);
  assert.equal((await put(t1, 'audio/wav', Buffer.from('RIFFuploaded'))).status, 200);
  assert.equal((await (await call(`/api/calls/${id}`, { token: t1 })).json()).hasRecording, true);
  const r = await call(`/api/calls/${id}/audio`, { token: t1 });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/wav');
  assert.equal(Buffer.from(await r.arrayBuffer()).toString(), 'RIFFuploaded');
  assert.equal((await call(`/api/calls/${id}/audio`, { token: t2 })).status, 404);
  assert.equal((await put(t1, 'audio/mpeg', Buffer.from('ID3second'))).status, 200); // replaces the first file
  const stored = () => mongoose.connection.db.collection('recordings.files').countDocuments({ filename: id });
  for (let i = 0; i < 40 && await stored() !== 1; i++) await new Promise((r) => setTimeout(r, 50)); // the old file is deleted after the reply
  assert.equal(await stored(), 1); // replaced, not duplicated
  assert.equal((await call(`/api/calls/${id}/recording-file`, { method: 'DELETE', token: t1 })).status, 200);
  assert.equal((await (await call(`/api/calls/${id}`, { token: t1 })).json()).hasRecording, false);
});

test('phase 2: older call without a stored recording is fetched on first play and kept', async () => {
  const t = await signup('old@x.com');
  const a = await mk(t);
  await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
  await hook({ interaction_id: 'old-1', duration: 3 }); // no app id in the payload
  const [{ id }] = await (await call(`/api/agents/${a.id}/calls`, { token: t })).json();
  assert.equal((await call(`/api/calls/${id}/audio`, { token: t })).status, 404); // nothing to fetch from
  sarvam.defaultAppId = 'app-default';
  try {
    assert.equal((await (await call(`/api/calls/${id}`, { token: t })).json()).hasRecording, true);
    const before = asked.length;
    const r = await call(`/api/calls/${id}/audio`, { token: t });
    assert.equal(Buffer.from(await r.arrayBuffer()).toString(), 'RIFFfakewav');
    assert.deepEqual(asked.at(-1), { appId: 'app-default', interactionId: 'old-1' });
    await call(`/api/calls/${id}/audio`, { token: t }); // second play comes from our database
    assert.equal(asked.length, before + 1);
  } finally { delete sarvam.defaultAppId; }
});

test('phase 2: two players asking for the same new recording at once both get it', async () => {
  const t = await signup('race@x.com');
  const a = await mk(t);
  await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
  await hook({ interaction_id: 'race-1', duration: 3 });
  const [{ id }] = await (await call(`/api/agents/${a.id}/calls`, { token: t })).json();
  sarvam.defaultAppId = 'app-default';
  try {
    const rs = await Promise.all([1, 2, 3].map(() => call(`/api/calls/${id}/audio`, { token: t })));
    for (const r of rs) { assert.equal(r.status, 200); assert.equal(Buffer.from(await r.arrayBuffer()).toString(), 'RIFFfakewav'); }
  } finally { delete sarvam.defaultAppId; }
});

test('book_meeting tool: creates meeting and lead, sends email + WhatsApp invites, rejects bad or taken times, cancel notifies', async () => {
  const sent = [];
  const notifier = {
    async sendEmail(m) { sent.push(['email', m]); return { provider: 'fake' }; },
    async sendWhatsApp(m) { sent.push(['whatsapp', m]); return { provider: 'fake' }; },
  };
  const s = createApp({ config: { ...config, organizerEmail: 'org@x.com' }, grok, notifier }).listen(0);
  const b = `http://127.0.0.1:${s.address().port}`;
  const post = (path, body, token) => fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  try {
    const t = await signup('meet@x.com');
    const a = await mk(t);
    await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
    const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    const req = { interaction_id: 'meet-1', caller: '+919876543210', name: 'Ravi', email: 'ravi@x.com', date: day, time: '15:30', purpose: 'Admission talk' };

    assert.equal((await post('/api/inbound/book-meeting', req, 'wrong'))[0], 401);
    assert.equal((await post('/api/inbound/book-meeting', { ...req, date: '2020-01-01' }, 'tool'))[1].ok, false); // past
    assert.equal((await post('/api/inbound/book-meeting', { ...req, time: '25:99' }, 'tool'))[1].ok, false);
    assert.equal((await post('/api/inbound/book-meeting', { ...req, email: 'nope', caller: '' }, 'tool'))[1].ok, false);

    const [, ok] = await post('/api/inbound/book-meeting', req, 'tool');
    assert.equal(ok.ok, true);
    assert.match(ok.message, /email and WhatsApp/);
    const email = sent.find(([c]) => c === 'email')[1];
    assert.equal(email.to, 'ravi@x.com');
    assert.match(email.ics, /BEGIN:VCALENDAR[\s\S]*DTSTART:\d{8}T\d{6}Z[\s\S]*ATTENDEE[\s\S]*mailto:ravi@x\.com/);
    assert.match(email.ics, /DTSTART:\d{8}T100000Z/); // 15:30 IST = 10:00 UTC
    assert.equal(sent.find(([c]) => c === 'whatsapp')[1].to, '+919876543210');

    assert.match((await post('/api/inbound/book-meeting', { ...req, time: '15:45' }, 'tool'))[1].message, /already taken/); // overlaps

    const list = await (await call('/api/meetings', { token: t })).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].notifications.length, 2);
    const leads = (await (await call('/api/leads', { token: t })).json()).leads;
    assert.equal(leads.length, 1);
    assert.equal(leads[0].status, 'qualified');
    assert.equal(leads[0].name, 'Ravi');

    const before = sent.length;
    const [, cancelled] = await post(`/api/meetings/${list[0].id}/cancel`, {}, t);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(sent.length, before + 2);
    assert.match(sent.at(-2)[1].subject, /Cancelled/);
    // another user cannot touch it
    assert.equal((await post(`/api/meetings/${list[0].id}/cancel`, {}, await signup('other@x.com')))[0], 404);
  } finally { s.close(); }
});

test('create_lead and check_availability tools, and interested-only lead mode', async () => {
  const s = createApp({ config: { ...config, leadMode: 'interested' }, grok }).listen(0);
  const b = `http://127.0.0.1:${s.address().port}`;
  const post = (path, body, token = 'tool') => fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  try {
    const t = await signup('tools@x.com');
    const a = await mk(t);
    await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
    const leads = async () => (await (await call('/api/leads', { token: t })).json()).leads;

    assert.equal((await post('/api/inbound/create-lead', {}, 'wrong'))[0], 401);
    assert.equal((await post('/api/inbound/create-lead', { interaction_id: 'x' }))[1].ok, false); // no way to reach them
    const body = { interaction_id: 'tool-1', caller: '9876500000', name: 'Neha', interest: 'Class 5 admission' };
    assert.equal((await post('/api/inbound/create-lead', body))[1].ok, true);
    assert.equal((await post('/api/inbound/create-lead', body))[1].ok, true); // retry, no duplicate
    let list = await leads();
    assert.equal(list.length, 1);
    assert.equal(list[0].phone, '+919876500000');
    assert.equal(list[0].interested, true);
    assert.equal(list[0].interest, 'Class 5 admission');
    assert.equal(await mongoose.connection.db.collection('leads_generated').countDocuments({ phone: '+919876500000' }), 1);

    // an email-only lead made mid-call is reused when the same call books a meeting
    await post('/api/inbound/create-lead', { interaction_id: 'tool-2', email: 'web@x.com' });
    const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    assert.equal((await post('/api/inbound/book-meeting', { interaction_id: 'tool-2', email: 'web@x.com', date: day, time: '10:00' }))[1].ok, true);
    assert.equal((await leads()).length, 2);
    assert.equal(await mongoose.connection.db.collection('meetings_booked').countDocuments({ interactionId: 'tool-2' }), 1);

    const taken = (await post('/api/inbound/check-availability', { date: day, time: '10:00' }))[1];
    assert.equal(taken.available, false);
    assert.equal(taken.slots.includes('10:00'), false);
    assert.equal(taken.slots.length, 3);
    assert.equal((await post('/api/inbound/check-availability', { date: day, time: '11:15' }))[1].available, true);
    assert.equal((await post('/api/inbound/check-availability', { date: day, time: '22:00' }))[1].available, false); // outside hours
    assert.equal((await post('/api/inbound/check-availability', { date: day }))[1].available, true);
    assert.equal((await post('/api/inbound/check-availability', { date: 'tomorrow' }))[1].ok, false);
    assert.equal((await post('/api/inbound/check-availability', { date: '2020-01-01' }))[1].available, false);

    // interested-only mode: a caller who showed no interest is saved as a call but not as a lead
    const raw = JSON.stringify({ interaction_id: 'tool-3', user_phone_number: '+919800009999' });
    const ts = String(Math.floor(Date.now() / 1000));
    await fetch(`${b}/api/inbound/webhook`, { method: 'POST', body: raw, headers: { 'sarvam-timestamp': ts, 'sarvam-signature': sign('whsec', ts, raw) } });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await leads()).length, 2);
  } finally { s.close(); }
});

test('google calendar: busy times block booking, events are created and cancelled, failures are honest', async () => {
  const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  const made = [], removed = [], mails = [];
  let down = false;
  const calendar = {
    configured: true,
    async busyTimes() { if (down) throw new Error('offline'); return [{ start: new Date(`${day}T05:30:00Z`), end: new Date(`${day}T06:30:00Z`) }]; }, // 11:00-12:00 IST
    async createEvent(e) { made.push(e); return 'ev-1'; },
    async deleteEvent(id) { removed.push(id); },
  };
  const notifier = { async sendEmail(m) { mails.push(m); return { provider: 'fake' }; }, async sendWhatsApp() { return { provider: 'dummy' }; } };
  const s = createApp({ config, grok, notifier, calendar }).listen(0);
  const b = `http://127.0.0.1:${s.address().port}`;
  const post = (path, body, token = 'tool') => fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    const t = await signup('cal@x.com');
    const a = await mk(t);
    await call(`/api/agents/${a.id}/make-live`, { method: 'POST', token: t });
    assert.equal((await post('/api/inbound/check-availability', { date: day, time: '11:00' })).available, false);
    assert.match((await post('/api/inbound/book-meeting', { date: day, time: '11:30', email: 'c@x.com' })).message, /already taken/);

    const ok = await post('/api/inbound/book-meeting', { date: day, time: '14:00', email: 'c@x.com', caller: '+919800012345' });
    assert.equal(ok.ok, true);
    assert.match(ok.message, /sent by email\./); // WhatsApp is in test mode, so it is not claimed
    assert.equal(made[0].attendeeEmail, 'c@x.com');
    assert.equal(mails.length, 0); // Google sends the invite; no second email
    await post(`/api/meetings/${ok.meeting_id}/cancel`, {}, t);
    assert.deepEqual(removed, ['ev-1']);
    assert.equal(mails.length, 0);

    down = true;
    assert.equal((await post('/api/inbound/book-meeting', { date: day, time: '16:00', email: 'c@x.com' })).ok, false);
    assert.equal((await post('/api/inbound/check-availability', { date: day })).ok, false);
  } finally { s.close(); }
});

test('google calendar client: signs in once and sends the right requests', async () => {
  const { createGoogleCalendar, calendarFromEnv } = await import('../src/calendar.js');
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push([opts.method, url]);
    if (url.includes('/token')) return Response.json({ access_token: 'at', expires_in: 3600 });
    if (url.endsWith('/freeBusy')) return Response.json({ calendars: { primary: { busy: [{ start: '2027-01-01T10:00:00Z', end: '2027-01-01T11:00:00Z' }] } } });
    if (opts.method === 'DELETE') return new Response(null, { status: 410 });
    return Response.json({ id: 'ev-9' });
  };
  const c = createGoogleCalendar({ getCredentials: async () => ({ clientId: 'i', clientSecret: 's', refreshToken: 'r' }), fetchImpl });
  assert.equal((await c.busyTimes(new Date('2027-01-01T00:00:00Z'), new Date('2027-01-02T00:00:00Z'))).length, 1);
  assert.equal(await c.createEvent({ startsAt: new Date('2027-01-01T12:00:00Z'), durationMin: 30, title: 'M' }), 'ev-9');
  await c.deleteEvent('ev-9'); // already gone is fine
  assert.equal(seen.filter(([, u]) => u.includes('/token')).length, 1);
  assert.match(seen[2][1], /\/calendars\/primary\/events\?sendUpdates=all$/);
  assert.equal(calendarFromEnv({}).configured, false);
});
