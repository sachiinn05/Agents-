import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { createSarvamClient } from '../src/sarvam.js';
import { createFollowUps } from '../src/followup.js';
import { Call } from '../src/models/Call.js';
import { Lead } from '../src/models/Lead.js';
import { Meeting } from '../src/models/Meeting.js';
import { FollowUpCall } from '../src/models/FollowUpCall.js';

let mongo, server, base, placed = [], reply;
const sarvam = { configured: true, fetchRecording: async () => ({ status: 404 }), placeCall: async (c) => { placed.push(c); return reply(); } };
const config = {
  jwtSecret: 'x'.repeat(32), toolToken: 'tool', webhookUrlToken: 'w', staticNumber: '+918000000000', publicUrl: 'https://app.example.com/', recordingRetryMs: [0],
  outbound: { appId: 'out', appVersion: 2, connectionId: 'conn', allowedEmails: ['boss@x.com'], openTime: '00:00', closeTime: '24:00', dailyLimit: 50 },
};
test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  server = createApp({ config, grok: {}, sarvam }).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(async () => { server.close(); await mongoose.disconnect(); await mongo.stop(); });
test.beforeEach(async () => { placed = []; reply = () => ({ attempt_id: 'at1' }); await FollowUpCall.deleteMany({}); });

const req = async (method, path, body, token) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
let boss, guest, n = 0;
async function booking(user = boss, over = {}) {
  boss ??= (await req('POST', '/auth/signup', { email: 'boss@x.com', name: 'B', password: 'password123' })).body;
  guest ??= (await req('POST', '/auth/signup', { email: 'guest@x.com', name: 'G', password: 'password123' })).body;
  user ??= boss;
  const agent = (await req('POST', '/agents', { orgName: 'Glow Salon', agentName: 'Riya', greeting: 'Hi', instructions: 'Help' }, user.token)).body;
  const phone = `+9198765${String(10000 + ++n)}`;
  const lead = await Lead.create({ owner: user.user.id, name: 'Anita', phone });
  const m = await Meeting.create({ owner: user.user.id, agent: agent.id, lead: lead._id, name: 'Anita', phone, purpose: 'Haircut', startsAt: new Date('2099-01-02T05:30:00Z'), uid: `u${n}`, ...over });
  return { m, lead, phone, call: (token = user.token) => req('POST', `/meetings/${m.id}/follow-up`, undefined, token), show: async () => (await req('GET', '/meetings', undefined, user.token)).body.find((x) => x.id === m.id).followUp };
}
const result = (over, token = 'w') => req('POST', `/outbound/webhook?token=${token}`, { attempt_id: 'at1', status: 'connected', app_id: 'out', duration: 42, interaction_id: `i${n}`, webhook_config: placed[0]?.webhook, interaction_transcript: [{ role: 'agent', en_text: 'Can you still come?' }, { role: 'user', en_text: 'Yes' }], ...over });

test('follow-up: dials with the booking details, then records a confirmed booking and the call', async () => {
  const b = await booking();
  const r = await b.call();
  assert.deepEqual([r.status, r.body.followUp.status], [200, 'calling']);
  assert.deepEqual([placed[0].to, placed[0].from, placed[0].appVersion], [b.phone, '+918000000000', 2]);
  assert.deepEqual(placed[0].variables, { customer_name: 'Anita', org_name: 'Glow Salon', agent_name: 'Riya', meeting_time: placed[0].variables.meeting_time, meeting_topic: 'Haircut', today: placed[0].variables.today });
  assert.match(placed[0].variables.meeting_time, /2 January,? 2099, 11:00 am$/i);
  assert.match(placed[0].webhook.url, /^https:\/\/app\.example\.com\/api\/outbound\/webhook\?token=w$/);

  assert.equal((await result({}, 'wrong')).status, 401);
  assert.equal((await result({ final_agent_variables: { booking_outcome: 'confirmed' } })).status, 200);
  assert.equal((await result({ final_agent_variables: { booking_outcome: 'cancel' } })).status, 200); // repeated delivery changes nothing
  assert.equal((await b.show()).status, 'confirmed');
  const calls = (await req('GET', `/leads/${b.lead.id}`, undefined, boss.token)).body.calls;
  assert.deepEqual(calls.map((c) => [c.direction, c.reason, c.lines, c.duration]), [['outbound', 'Booking follow-up', 2, 42]]);
});

test('follow-up: change requests are noted for the team and never change the booking by themselves', async () => {
  for (const [outcome, want] of [['reschedule', 'reschedule'], ['cancel', 'cancel'], ['something else', 'unclear'], [undefined, 'unclear']]) {
    placed = [];
    const b = await booking(); await b.call();
    await result({ final_agent_variables: { booking_outcome: outcome, customer_request: 'Monday 4 PM' } });
    const f = await b.show();
    assert.deepEqual([f.status, f.note], [want, want === 'unclear' ? '' : 'Monday 4 PM']);
    assert.equal((await Meeting.findById(b.m.id)).status, 'booked');
  }
});

test('follow-up: unanswered calls can be retried, up to three a day', async () => {
  const b = await booking();
  for (const status of ['no_answer', 'busy', 'failed']) {
    placed = [];
    assert.equal((await b.call()).status, 200);
    await result({ status, interaction_id: null, duration: null, final_agent_variables: null, interaction_transcript: null, failure_reason: status === 'failed' ? 'NDNC' : null });
    assert.equal((await b.show()).status, status);
  }
  assert.equal((await b.show()).note, 'NDNC');
  assert.equal((await b.call()).status, 429);
  assert.equal(await Call.countDocuments({ caller: b.phone }), 0);
});

test('follow-up: two clicks at once ring the person once', async () => {
  const b = await booking();
  const codes = (await Promise.all([b.call(), b.call(), b.call()])).map((r) => r.status).sort();
  assert.deepEqual([codes, placed.length], [[200, 409, 409], 1]);
});

test('follow-up: who may call, and who may be called', async () => {
  const b = await booking();
  assert.equal((await b.call(guest.token)).status, 404); // not their booking
  const g = await booking(guest);
  assert.equal((await g.call()).status, 403); // their booking, but not on the allowed list
  assert.equal((await req('GET', '/live', undefined, guest.token)).body.followUp.allowed, false);
  assert.equal((await req('GET', '/live', undefined, boss.token)).body.followUp.allowed, true);
  assert.equal((await (await booking(boss, { startsAt: new Date(Date.now() - 1000) })).call()).status, 400);
  assert.equal((await (await booking(boss, { status: 'cancelled' })).call()).status, 400);
  assert.equal((await (await booking(boss, { phone: '' })).call()).status, 400);
  assert.equal(placed.length, 0);

  await b.call();
  await result({ final_agent_variables: { booking_outcome: 'do_not_call' } });
  assert.equal((await Lead.findById(b.lead.id)).doNotCall, true);
  assert.match((await b.call()).body.error, /not to be called/);
  assert.equal(placed.length, 1);
});

test('follow-up: a refused call can be retried, an unclear one stays locked', async () => {
  const b = await booking();
  reply = () => { throw Object.assign(new Error('bad number'), { status: 422 }); };
  assert.equal((await b.call()).status, 502);
  assert.equal((await b.show()).status, 'failed');
  reply = () => { throw new Error('timeout'); };
  assert.equal((await b.call()).status, 502);
  assert.equal((await b.show()).status, 'calling');
  assert.equal((await b.call()).status, 409);
});

test('follow-up: refused outside calling hours and above the daily limit', async () => {
  const b = await booking();
  const make = (outbound) => createFollowUps({ config: { ...config, outbound: { ...config.outbound, ...outbound } }, sarvam, grok: {}, offsetMin: 330, pullRecording: async () => {} });
  const at = (t) => new Date(`2098-01-01T${t}:00Z`);
  const day = make({ openTime: '10:00', closeTime: '19:00' });
  await assert.rejects(day.start(b.m, boss.user.id, at('04:29')), /between 10:00 and 19:00/); // 09:59 in India
  await assert.rejects(day.start(b.m, boss.user.id, at('13:30')), /between 10:00 and 19:00/); // 19:00 in India
  await assert.rejects(make({ dailyLimit: 0 }).start(b.m, boss.user.id), /limit of 0/);
  await assert.rejects(make({ appId: '' }).start(b.m, boss.user.id), /not set up/);
  assert.equal(placed.length, 0);
});

test('sarvam client: sends the outbound call in the documented shape', async () => {
  let sent;
  const ok = createSarvamClient({ apiKey: 'k', orgId: 'o', workspaceId: 'w', fetchImpl: async (url, init) => { sent = { url, ...init, body: JSON.parse(init.body) }; return new Response('{"attempt_id":"a"}'); } });
  const args = { appId: 'app', appVersion: 3, connectionId: 'c', from: '+911', to: '+912', variables: { a: 'b' }, webhook: { url: 'https://x' } };
  assert.deepEqual(await ok.placeCall(args), { attempt_id: 'a' });
  assert.equal(sent.url, 'https://apps.sarvam.ai/api/outbounds/v1/orgs/o/workspaces/w/outbounds');
  assert.equal(sent.headers['X-API-Key'], 'k');
  assert.deepEqual(sent.body, { app_config: { app_id: 'app', app_version: 3, connection_config: { connection_id: 'c', agent_phone_number: '+911' }, agent_variables: { a: 'b' } }, user_config: { user_phone_number: '+912' }, webhook_config: { url: 'https://x' } });
  const no = createSarvamClient({ apiKey: 'k', orgId: 'o', workspaceId: 'w', fetchImpl: async () => new Response('{"detail":[{"msg":"bad"}]}', { status: 422 }) });
  await assert.rejects(no.placeCall(args), (e) => e.status === 422 && /bad/.test(e.message));
});

test('follow-up: a lead added by hand with a meeting can be called at once', async () => {
  await booking();
  const add = (over, token = boss.token) => req('POST', '/meetings', { name: 'Demo', phone: '9812345678', reason: 'AI agent demo', date: '2099-03-04', time: '16:30', ...over }, token);
  const r = await add();
  assert.deepEqual([r.status, r.body.phone, r.body.localDate, r.body.localTime, r.body.notifications], [201, '+919812345678', '2099-03-04', '16:30', []]);
  assert.equal((await req('POST', `/meetings/${r.body.id}/follow-up`, undefined, boss.token)).status, 200);
  assert.deepEqual([placed[0].to, placed[0].variables.customer_name, placed[0].variables.meeting_topic], ['+919812345678', 'Demo', 'AI agent demo']);

  assert.equal((await add()).status, 409); // same time again
  const second = await add({ time: '18:00' });
  assert.equal(second.body.lead, r.body.lead); // same phone, same lead
  for (const bad of [{ phone: '12' }, { phone: '' }, { date: '2020-01-01' }, { date: '' }, { time: '' }]) assert.equal((await add(bad)).status, 400);
  assert.equal(await Meeting.countDocuments({ phone: '+919812345678' }), 2);
});
