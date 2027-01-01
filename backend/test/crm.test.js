import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { Call } from '../src/models/Call.js';
import { Lead } from '../src/models/Lead.js';
import { Meeting } from '../src/models/Meeting.js';

let mongo, server, base;
test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  server = createApp({ config: { jwtSecret: 'x'.repeat(32), toolToken: 'tool', webhookUrlToken: 'w' }, grok: {} }).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(async () => { server.close(); await mongoose.disconnect(); await mongo.stop(); });

const get = async (path, token) => { const r = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } }); return { status: r.status, body: await r.json() }; };
const post = async (path, body, token) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();

test('CRM: call list, lead page, next booking and timezone-safe calendar day, all private to the owner', async () => {
  const me = await post('/auth/signup', { email: 'crm@x.com', name: 'A', password: 'password123' });
  const other = await post('/auth/signup', { email: 'crm2@x.com', name: 'B', password: 'password123' });
  const agent = await post('/agents', { orgName: 'City Clinic', agentName: 'Riya', greeting: 'Hi', instructions: 'Help' }, me.token);
  const owner = me.user.id, phone = '+919876500001';
  const old = await Call.create({ owner, agent: agent.id, interactionId: 'c1', caller: phone, startedAt: new Date(Date.now() - 864e5), transcript: [{ role: 'agent', text: 'Hi' }, { role: 'user', text: 'I need an appointment' }] });
  const recent = await Call.create({ owner, agent: agent.id, interactionId: 'c2', caller: phone, startedAt: new Date(), recordingUrl: 'https://example.com/a.wav' });
  const lead = await Lead.create({ owner, name: 'Ravi', phone, call: recent._id, source: 'call' });
  // 20:00 UTC is 01:30 the next day in India, so the calendar day must move forward.
  const startsAt = new Date(Date.now() + 5 * 864e5); startsAt.setUTCHours(20, 0, 0, 0);
  await Meeting.create({ owner, agent: agent.id, lead: lead._id, name: 'Ravi', phone, startsAt, uid: 'm1' });
  await Meeting.create({ owner, agent: agent.id, phone, startsAt: new Date(Date.now() - 864e5), uid: 'm2' });

  const calls = (await get('/calls', me.token)).body;
  assert.deepEqual(calls.map((c) => c.id), [recent.id, old.id]);
  assert.equal(calls[1].lines, 2);
  assert.equal(calls[0].orgName, 'City Clinic');
  assert.deepEqual(calls[0].lead, { id: lead.id, name: 'Ravi' });
  assert.deepEqual([calls[0].hasRecording, calls[1].hasRecording], [true, false]);

  const page = (await get(`/leads/${lead.id}`, me.token)).body;
  assert.equal(page.calls.length, 2);
  assert.equal(page.meetings.length, 2); // one linked, one matched by phone
  const nextDay = new Date(startsAt.getTime() + 864e5).toISOString().slice(0, 10);
  assert.deepEqual([page.meetings[0].localDate, page.meetings[0].localTime], [nextDay, '01:30']);
  assert.equal((await get('/leads', me.token)).body.leads[0].nextMeeting.localDate, nextDay);
  assert.equal((await get('/live', me.token)).body.offsetMin, 330);

  assert.equal((await get('/calls', other.token)).body.length, 0);
  assert.equal((await get(`/leads/${lead.id}`, other.token)).status, 404);
  assert.equal((await get('/leads/not-an-id', me.token)).status, 404);
});
