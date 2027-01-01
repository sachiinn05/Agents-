import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import mongoose from 'mongoose';
import { PRESETS } from './presets.js';
import { verify } from './signature.js';
import { hashPassword, checkPassword, signToken, requireUser } from './auth.js';
import { User } from './models/User.js';
import { Agent } from './models/Agent.js';
import { Call } from './models/Call.js';
import { Live, CallSession } from './models/Live.js';
import { Lead, LEAD_STATUSES } from './models/Lead.js';
import { Meeting } from './models/Meeting.js';
import { parseWhen, formatWhen, buildIcs, inviteText, daySlots } from './meetings.js';
import { createDummyNotifier, sendConfirmation } from './notify.js';
import { createFollowUps, publicFollowUp } from './followup.js';
import { summarizeCall, extractDetails } from './summary.js';

const E164 = /^\+[1-9]\d{6,14}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const CLOSED_TEXT = 'Hello, thank you for calling {{org}}. We cannot take your call at this time. Our hours are {{open}} to {{close}}. Please call again later. Goodbye.';

// India time, so the server's own timezone does not matter. Hours may run past midnight.
export function isOpenNow(a, now = new Date()) {
  if (!a.hoursEnabled || !HHMM.test(a.openTime) || !HHMM.test(a.closeTime)) return true;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const cur = Number(parts.find((p) => p.type === 'hour').value) * 60 + Number(parts.find((p) => p.type === 'minute').value);
  const open = toMin(a.openTime), close = toMin(a.closeTime);
  if (open === close) return true;
  return open < close ? cur >= open && cur < close : cur >= open || cur < close;
}

const hour12 = (t) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}${t.slice(3) === '00' ? '' : ':' + t.slice(3)} ${h < 12 ? 'AM' : 'PM'}`; };
const isId = (v) => mongoose.isValidObjectId(v);

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const publicAgent = (a) => {
  const o = a.toObject ? a.toObject() : a;
  return { ...o, id: String(o._id), owner: undefined, _id: undefined, __v: undefined };
};

function validateAgent(b, { partial = false } = {}) {
  const errors = [];
  if (!partial) for (const f of ['orgName', 'agentName', 'greeting', 'instructions']) if (!String(b[f] ?? '').trim()) errors.push(`${f} is required`);
  if (b.type !== undefined && !PRESETS[b.type]) errors.push('type must be school, hospital or custom');
  if (b.transferNumber && !E164.test(b.transferNumber)) errors.push('transferNumber must be in E.164 format, e.g. +919876543210');
  for (const f of ['orgName', 'agentName', 'greeting', 'instructions']) if (b[f] !== undefined && !String(b[f]).trim()) errors.push(`${f} cannot be empty`);
  for (const f of ['openTime', 'closeTime']) if (b[f] !== undefined && !HHMM.test(b[f])) errors.push(`${f} must be a time like 08:00`);
  if (String(b.closedMessage ?? '').length > 500) errors.push('closedMessage is too long');
  if (String(b.instructions ?? '').length > 8000 || String(b.knowledge ?? '').length > 20000) errors.push('text is too long');
  return errors;
}

const AGENT_FIELDS = ['orgName', 'type', 'agentName', 'greeting', 'instructions', 'knowledge', 'language', 'transferNumber', 'hoursEnabled', 'openTime', 'closeTime', 'closedMessage'];
const pickAgent = (b) => Object.fromEntries(AGENT_FIELDS.filter((f) => b[f] !== undefined).map((f) => [f, b[f]]));

const FALLBACK = {
  org_name: '',
  agent_name: 'Assistant',
  greeting: 'Hello, thank you for calling. We cannot take your call right now. Please try again later. Goodbye.',
  instructions: 'Say the greeting, then politely end the call. Do not answer any questions.',
  language: 'en-IN',
  transfer_number: '',
};

const EMAIL = /^\S+@\S+\.\S+$/;
const AUDIO_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/webm']);
const MAX_UPLOAD = 50 * 1024 * 1024;
const HTTP_URL = /^https?:\/\/\S+$/i;
const firstVar = (vars, keys) => String(keys.map((k) => vars?.[k]).find((v) => v) ?? '').trim();

// Why the caller rang: an explicit variable from the voice agent if present, else the first thing the caller said.
function callReason(c) {
  if (c.reason) return c.reason;
  const v = firstVar(c.variables, ['reason', 'call_reason', 'purpose', 'intent', 'query']);
  if (v) return v.slice(0, 300);
  const first = (c.transcript ?? []).find((t) => t.role !== 'agent' && t.text?.trim());
  return first ? first.text.trim().slice(0, 300) : '';
}
const publicCall = (c) => ({
  id: c.id, direction: c.direction ?? 'inbound', startedAt: c.startedAt ?? c.createdAt, duration: c.duration, outcome: c.outcome,
  reason: callReason(c), summary: c.summary, transcript: c.transcript ?? [],
});

const publicLead = (l) => ({
  id: l.id, name: l.name, phone: l.phone, email: l.email, reason: l.reason, notes: l.notes, status: l.status, source: l.source,
  interested: Boolean(l.interested), interest: l.interest ?? '',
  agent: l.agent ? String(l.agent) : null, call: l.call ? String(l.call) : null,
  doNotCall: Boolean(l.doNotCall), lastCallAt: l.lastCallAt, createdAt: l.createdAt, notifications: l.notifications,
});

function validateLead(b, { partial = false } = {}) {
  const errors = [];
  if (!partial && !String(b.name ?? '').trim() && !String(b.phone ?? '').trim() && !String(b.email ?? '').trim()) errors.push('enter at least a name, phone or email');
  if (b.phone && !E164.test(b.phone)) errors.push('phone must be in E.164 format, e.g. +919876543210');
  if (b.email && !EMAIL.test(b.email)) errors.push('enter a valid email');
  if (b.status !== undefined && !LEAD_STATUSES.includes(b.status)) errors.push(`status must be one of ${LEAD_STATUSES.join(', ')}`);
  if (b.doNotCall !== undefined && typeof b.doNotCall !== 'boolean') errors.push('doNotCall must be true or false');
  if (String(b.notes ?? '').length > 2000 || String(b.name ?? '').length > 200) errors.push('text is too long');
  return errors;
}
const LEAD_FIELDS = ['name', 'phone', 'email', 'reason', 'notes', 'status', 'doNotCall'];
const pickLead = (b) => Object.fromEntries(LEAD_FIELDS.filter((f) => b[f] !== undefined).map((f) => [f, typeof b[f] === 'string' ? b[f].trim() : b[f]]));

// Same person = same phone number, else the lead already made on this call.
async function findLead(owner, { phone, interactionId }) {
  const byPhone = phone ? await Lead.findOne({ owner, phone }) : null;
  return byPhone ?? (interactionId ? Lead.findOne({ owner, interactionId }) : null);
}

function callerPhone(b) {
  let phone = String(b.phone || b.caller || '').replace(/[\s-]/g, '');
  if (/^\d{10}$/.test(phone)) phone = `+91${phone}`;
  return E164.test(phone) ? phone : '';
}

// The agent serving this call: the one recorded at call start, else the live one.
async function agentForCall(interactionId) {
  if (interactionId) {
    const session = await CallSession.findOne({ interactionId });
    const a = session ? await Agent.findById(session.agent) : null;
    if (a) return a;
  }
  const live = await Live.findOne({ key: 'static-number' });
  return live?.agent ? Agent.findById(live.agent) : null;
}

// Everything already taken between two times: our own bookings plus the connected calendar. One query each.
async function busyBetween(calendar, owner, from, to) {
  const [ours, theirs] = await Promise.all([
    Meeting.find({ owner, status: 'booked', startsAt: { $lt: to, $gte: new Date(from.getTime() - 240 * 60000) } }),
    calendar.configured ? calendar.busyTimes(from, to) : [],
  ]);
  return [...ours.map((m) => ({ start: m.startsAt, end: new Date(m.startsAt.getTime() + m.durationMin * 60000) })), ...theirs];
}
const clashes = (busy, startsAt, durationMin) => busy.some((b) => b.start.getTime() < startsAt.getTime() + durationMin * 60000 && b.end > startsAt);
const CALENDAR_DOWN = 'Sorry, I cannot reach the calendar right now. Our team will call you back to fix a time.';

const clampDuration = (v) => Math.min(Math.max(Number(v) || 30, 10), 240);

export function createApp({ config, grok, notifier = createDummyNotifier(), sarvam = { configured: false }, calendar = { configured: false } }) {
  // After a call is saved: summary, lead, confirmation. Runs in the background; a failure here never loses the call.
  async function afterCall(call, agent) {
    call.summary = await summarizeCall(grok, call.transcript);
    const found = extractDetails(call.transcript);
    call.reason = firstVar(call.variables, ['reason', 'call_reason', 'purpose', 'intent', 'query']).slice(0, 300) || found.reason;
    await call.save();
    const phone = E164.test(call.caller ?? '') ? call.caller : '';
    const emailVar = firstVar(call.variables, ['email', 'caller_email', 'lead_email']);
    const email = EMAIL.test(emailVar) ? emailVar : found.email;
    const name = firstVar(call.variables, ['name', 'caller_name', 'lead_name']) || found.name;
    const when = call.startedAt ?? new Date();
    // Every call becomes a lead. Repeat callers (same number) update their existing lead.
    let lead = await findLead(call.owner, { phone, interactionId: call.interactionId });
    if (!lead && config.leadMode === 'interested') return;
    if (!lead) lead = new Lead({ owner: call.owner, phone, source: 'call' });
    lead.agent = agent._id; lead.call = call._id; lead.lastCallAt = when;
    if (call.reason) lead.reason = call.reason;
    if (name && !lead.name) lead.name = name;
    if (EMAIL.test(email) && !lead.email) lead.email = email;
    const sent = await sendConfirmation(notifier, { name: lead.name, email: lead.email, phone: lead.phone, orgName: agent.orgName, summary: call.summary });
    lead.notifications.push(...sent);
    await lead.save();
  }

  const app = express();
  app.use(cors({ origin: config.corsOrigin || true }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // ---- Voice platform -> backend -------------------------------------------------

  // Raw body is needed to verify the signature, so this is mounted before express.json().
  app.post('/api/inbound/webhook', express.raw({ type: '*/*', limit: '5mb' }), async (req, res, next) => {
    try {
      const rawBody = req.body?.toString('utf8') ?? '';
      // Signed delivery (webhook config) is preferred. A secret token in the URL is the fallback for a plain URL.
      if (config.webhookSecret) {
        const ok = verify({
          secret: config.webhookSecret,
          signature: req.get('Sarvam-Signature'),
          timestamp: req.get('Sarvam-Timestamp'),
          rawBody,
          toleranceSec: config.webhookToleranceSec,
        });
        if (!ok) return res.status(401).json({ error: 'invalid signature' });
      } else if (config.webhookUrlToken) {
        if (!safeEqual(req.query.token, config.webhookUrlToken)) return res.status(401).json({ error: 'unauthorized' });
      } else {
        return res.status(503).json({ error: 'Set WEBHOOK_SECRET or WEBHOOK_URL_TOKEN' });
      }

      let p;
      try { p = JSON.parse(rawBody); } catch { return res.status(400).json({ error: 'invalid JSON' }); }
      if (!p?.interaction_id) return res.status(400).json({ error: 'interaction_id missing' });

      // The agent comes from our own records: the one that served this call at its start, else the live one.
      const session = await CallSession.findOne({ interactionId: p.interaction_id });
      let agent = session ? await Agent.findById(session.agent) : null;
      if (!agent) {
        const live = await Live.findOne({ key: 'static-number' });
        agent = live?.agent ? await Agent.findById(live.agent) : null;
      }
      if (!agent) return res.status(404).json({ error: 'no agent matches this call' });

      const vars = p.final_agent_variables ?? {};
      const r = await Call.updateOne(
        { interactionId: p.interaction_id },
        {
          $setOnInsert: {
            agent: agent._id, owner: agent.owner, interactionId: p.interaction_id,
            caller: p.user_phone_number, called: p.agent_phone_number,
            duration: Number(p.duration) || 0,
            startedAt: p.start_datetime ? new Date(p.start_datetime) : undefined,
            endedAt: p.end_datetime ? new Date(p.end_datetime) : undefined,
            transcript: (p.interaction_transcript ?? []).map((t) => ({ role: t.role, text: t.en_text ?? '' })),
            variables: vars,
            outcome: String(p.output_agent_variables?.call_outcome ?? vars.call_outcome ?? 'completed'),
            appId: p.app_id ? String(p.app_id) : undefined,
          },
        },
        { upsert: true },
      );
      res.json({ ok: true });
      if (r.upsertedCount === 1) {
        const saved = await Call.findOne({ interactionId: p.interaction_id });
        if (saved) {
          afterCall(saved, agent).catch((e) => console.error('post-call processing failed', e));
          pullWithRetry(saved.id).catch((e) => console.error('recording fetch failed', e));
        }
      }
    } catch (e) { next(e); }
  });

  app.use(express.json({ limit: '1mb' }));

  // On-start API tool: runs before the agent speaks and returns the live agent's settings.
  app.post('/api/inbound/lookup', async (req, res, next) => {
    try {
      const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!config.toolToken || !safeEqual(token, config.toolToken)) return res.status(401).json({ error: 'unauthorized' });
      const live = await Live.findOne({ key: 'static-number' });
      const a = live?.agent ? await Agent.findById(live.agent) : null;
      if (!a) return res.json(FALLBACK);
      const interactionId = String(req.body?.interaction_id ?? '').slice(0, 200);
      if (interactionId) {
        await CallSession.updateOne({ interactionId }, { $setOnInsert: { agent: a._id } }, { upsert: true });
      }
      if (!isOpenNow(a)) {
        const text = (a.closedMessage.trim() || CLOSED_TEXT).replaceAll('{{org}}', a.orgName).replaceAll('{{open}}', hour12(a.openTime)).replaceAll('{{close}}', hour12(a.closeTime));
        return res.json({ org_name: a.orgName, agent_name: a.agentName, greeting: text, instructions: 'Say the greeting, then politely end the call. Do not answer any questions.', language: a.language, transfer_number: '' });
      }
      // The voice agent has no clock of its own, and needs the date to turn "tomorrow" into a real day.
      const local = new Date(Date.now() + offsetMin * 60000);
      const today = `Today is ${local.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} (${local.toISOString().slice(0, 10)}).\n\n`;
      const facts = a.knowledge.trim() ? `\n\nFacts you may use:\n${a.knowledge.trim()}` : '';
      res.json({
        org_name: a.orgName,
        agent_name: a.agentName,
        greeting: a.greeting.replaceAll('{{org}}', a.orgName),
        instructions: today + a.instructions + facts,
        language: a.language,
        transfer_number: a.transferNumber,
      });
    } catch (e) { next(e); }
  });

  // ---- Meetings: booked by the voice agent mid-call, invites sent by email and WhatsApp -----------------
  const offsetMin = config.meetingOffsetMin ?? 330; // India time unless set
  const localIso = (d) => new Date(d.getTime() + offsetMin * 60000).toISOString();
  const publicMeeting = (m) => ({
    id: String(m._id), name: m.name, phone: m.phone, email: m.email, purpose: m.purpose, startsAt: m.startsAt, durationMin: m.durationMin,
    location: m.location, status: m.status, lead: m.lead ? String(m.lead) : null, whenText: formatWhen(m.startsAt, offsetMin), notifications: m.notifications, followUp: publicFollowUp(m),
    // Day and time in the business's timezone, so the calendar is right wherever it is opened.
    localDate: localIso(m.startsAt).slice(0, 10), localTime: localIso(m.startsAt).slice(11, 16),
  });

  // Sends the invite (or the cancellation) on every channel we have an address for. Never throws; outcomes are stored on the meeting.
  async function sendInvite(m, orgName, { cancel = false, viaCalendar = false } = {}) {
    const info = { name: m.name, orgName, purpose: m.purpose, startsAt: m.startsAt, durationMin: m.durationMin, location: m.location, offsetMin, cancel };
    const { subject, text } = inviteText(info);
    const ics = buildIcs({ uid: m.uid, startsAt: m.startsAt, durationMin: m.durationMin, title: `Meeting with ${orgName}`, description: m.purpose, location: m.location, organizerEmail: config.organizerEmail, attendeeEmail: m.email, attendeeName: m.name, cancel });
    const jobs = [];
    // viaCalendar: Google has just emailed the invite or cancellation itself, so we must not send a second one.
    // A later resend of a calendar meeting goes without the .ics file, which would add a duplicate entry.
    const attach = m.calendarEventId && !cancel ? undefined : ics;
    const body = attach ? text : text.replace('\nA calendar invite is attached to this email.\n', '');
    if (m.email && viaCalendar) m.notifications.push({ channel: 'email', to: m.email, status: 'sent', provider: 'google-calendar', at: new Date() });
    else if (m.email) jobs.push(['email', m.email, () => notifier.sendEmail({ to: m.email, subject, text: body, ics: attach, cancel })]);
    if (m.phone) jobs.push(['whatsapp', m.phone, () => notifier.sendWhatsApp({ to: m.phone, text: `${subject}\n\n${text.replace('\nA calendar invite is attached to this email.\n', '')}`, template: [m.name, orgName, formatWhen(m.startsAt, offsetMin), m.location || m.purpose] })]);
    for (const [channel, to, run] of jobs) {
      try { const r = await run(); m.notifications.push({ channel, to, status: 'sent', provider: r?.provider ?? 'unknown', at: new Date() }); }
      catch (e) { m.notifications.push({ channel, to, status: 'failed', provider: 'unknown', at: new Date(), error: String(e.message ?? e).slice(0, 200) }); }
    }
    await m.save();
  }

  // Tools the voice agent calls mid-call. Same bearer token as lookup.
  const toolAllowed = (req, res) => {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (config.toolToken && safeEqual(token, config.toolToken)) return true;
    res.status(401).json({ error: 'unauthorized' });
    return false;
  };

  // Voice-agent tool: "create_lead" (the caller showed interest).
  app.post('/api/inbound/create-lead', async (req, res, next) => {
    try {
      if (!toolAllowed(req, res)) return;
      const b = req.body ?? {};
      const interactionId = String(b.interaction_id ?? '').slice(0, 200);
      const a = await agentForCall(interactionId);
      if (!a) return res.json({ ok: false, message: 'Sorry, I cannot save your details right now.' });
      const phone = callerPhone(b);
      const email = String(b.email ?? '').trim().toLowerCase();
      if (email && !EMAIL.test(email)) return res.json({ ok: false, message: 'That email address does not look right. Please ask the caller to spell it again.' });
      if (!phone && !email) return res.json({ ok: false, message: 'I need a phone number or email address. Please ask the caller for one.' });
      const name = String(b.name ?? '').trim().slice(0, 200);
      const interest = String(b.interest ?? '').trim().slice(0, 300);

      const lead = (await findLead(a.owner, { phone, interactionId })) ?? new Lead({ owner: a.owner, phone, source: 'call' });
      lead.agent = a._id; lead.interested = true; lead.interactionId = interactionId; lead.lastCallAt = new Date();
      if (name) lead.name = name;
      if (email) lead.email = email;
      if (interest) lead.interest = interest;
      await lead.save();
      res.json({ ok: true, lead_id: String(lead._id), message: 'Your interest has been noted. Our team will get in touch.' });
    } catch (e) { next(e); }
  });

  // Voice-agent tool: "check_availability". Looks at our own bookings and the agent's hours (09:00 to 18:00 if unset).
  app.post('/api/inbound/check-availability', async (req, res, next) => {
    try {
      if (!toolAllowed(req, res)) return;
      const b = req.body ?? {};
      const a = await agentForCall(String(b.interaction_id ?? '').slice(0, 200));
      if (!a) return res.json({ ok: false, message: 'Sorry, I cannot check the calendar right now.' });
      const useHours = a.hoursEnabled && HHMM.test(a.openTime) && HHMM.test(a.closeTime) && a.openTime < a.closeTime;
      const duration = clampDuration(b.duration_min);
      const all = daySlots(b.date, useHours ? a.openTime : '09:00', useHours ? a.closeTime : '18:00', duration);
      if (!all.length || !parseWhen(b.date, '00:00', offsetMin)) return res.json({ ok: false, message: 'I did not understand the date. Ask for it as year-month-day.' });
      const asked = String(b.time ?? '').trim();
      const wanted = asked ? parseWhen(b.date, asked, offsetMin) : null;
      if (asked && !wanted) return res.json({ ok: false, message: 'I did not understand the time. Ask for it as hours and minutes.' });

      const dayStart = parseWhen(b.date, '00:00', offsetMin);
      let busy;
      try { busy = await busyBetween(calendar, a.owner, dayStart, new Date(dayStart.getTime() + 864e5 + duration * 60000)); }
      catch (e) { console.error('calendar check failed:', e.message); return res.json({ ok: false, message: CALENDAR_DOWN }); }
      const isFree = (at) => at.getTime() > Date.now() && !clashes(busy, at, duration);
      const free = all.map((time) => ({ time, at: parseWhen(b.date, time, offsetMin) })).filter((s) => isFree(s.at));
      // A requested time need not sit on the half hour: it must be inside the hours, in the future and not booked.
      const inHours = wanted && toMin(asked.padStart(5, '0')) >= toMin(all[0]) && toMin(asked.padStart(5, '0')) <= toMin(all.at(-1));
      const available = wanted ? Boolean(inHours && isFree(wanted)) : free.length > 0;
      if (wanted) free.sort((x, y) => Math.abs(x.at - wanted) - Math.abs(y.at - wanted));
      const slots = free.slice(0, 3).sort((x, y) => x.at - y.at).map((s) => s.time);
      const offer = slots.length ? `Free times: ${slots.map(hour12).join(', ')}.` : 'There is nothing free that day. Please offer another date.';
      const message = wanted ? (available ? 'That time is free.' : `That time is not available. ${offer}`) : offer;
      res.json({ ok: true, available, slots, message });
    } catch (e) { next(e); }
  });

  // Voice-agent tool: "book_meeting". Always answers 200 with { ok, message }; the agent reads the message to the caller.
  app.post('/api/inbound/book-meeting', async (req, res, next) => {
    try {
      const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!config.toolToken || !safeEqual(token, config.toolToken)) return res.status(401).json({ error: 'unauthorized' });
      const b = req.body ?? {};
      const interactionId = String(b.interaction_id ?? '').slice(0, 200);
      const a = await agentForCall(interactionId);
      if (!a) return res.json({ ok: false, message: 'Sorry, I cannot book meetings right now.' });

      const name = String(b.name ?? '').trim().slice(0, 200);
      const email = String(b.email ?? '').trim().toLowerCase();
      const phone = callerPhone(b);
      const purpose = String(b.purpose ?? '').trim().slice(0, 500);
      const durationMin = clampDuration(b.duration_min);
      if (email && !EMAIL.test(email)) return res.json({ ok: false, message: 'That email address does not look right. Please ask the caller to spell it again.' });
      if (!email && !phone) return res.json({ ok: false, message: 'I need an email address or phone number to send the invite. Please ask the caller for one.' });
      const startsAt = parseWhen(b.date, b.time, offsetMin);
      if (!startsAt) return res.json({ ok: false, message: 'I did not understand the date or time. Ask for the date as year-month-day and the time as hours and minutes.' });
      if (startsAt.getTime() < Date.now()) return res.json({ ok: false, message: 'That time is already in the past. Please ask for a future date and time.' });
      let busy;
      try { busy = await busyBetween(calendar, a.owner, startsAt, new Date(startsAt.getTime() + durationMin * 60000)); }
      catch (e) { console.error('calendar check failed:', e.message); return res.json({ ok: false, message: CALENDAR_DOWN }); }
      if (clashes(busy, startsAt, durationMin)) {
        return res.json({ ok: false, message: `That slot is already taken. Please offer a different time.` });
      }

      let lead = await findLead(a.owner, { phone, interactionId });
      if (!lead) lead = new Lead({ owner: a.owner, phone, source: 'call', agent: a._id });
      lead.interested = true;
      if (interactionId) lead.interactionId = interactionId;
      if (name && !lead.name) lead.name = name;
      if (email && !lead.email) lead.email = email;
      if (purpose) lead.reason = purpose;
      if (lead.status === 'new') lead.status = 'qualified';
      await lead.save();

      const m = await Meeting.create({ owner: a.owner, agent: a._id, lead: lead._id, interactionId, name: name || lead.name, phone, email: email || lead.email, purpose, startsAt, durationMin, location: config.meetingLink || '', uid: `${crypto.randomUUID()}@inbound-voice-agent` });
      let viaCalendar = false;
      if (calendar.configured) {
        try {
          m.calendarEventId = await calendar.createEvent({ startsAt, durationMin, title: `Meeting with ${a.orgName}${m.name ? `: ${m.name}` : ''}`, description: purpose, location: m.location, attendeeEmail: m.email, attendeeName: m.name });
          viaCalendar = true;
        } catch (e) { m.calendarError = String(e.message ?? e).slice(0, 200); console.error('calendar event failed:', e.message); }
      }
      await sendInvite(m, a.orgName, { viaCalendar });
      // Test-mode ("dummy") sends reach nobody, so the caller is never told about them.
      const sentTo = m.notifications.filter((n) => n.status === 'sent' && n.provider !== 'dummy').map((n) => (n.channel === 'email' ? 'email' : 'WhatsApp'));
      res.json({ ok: true, meeting_id: String(m._id), when: formatWhen(startsAt, offsetMin), message: `The meeting is booked for ${formatWhen(startsAt, offsetMin)}.${sentTo.length ? ` An invite has been sent by ${sentTo.join(' and ')}.` : ' Our team will send you the confirmation.'}` });
    } catch (e) { next(e); }
  });

  // ---- Booking follow-up calls (outbound) -------------------------------------------
  const followUps = createFollowUps({ config, sarvam, grok, offsetMin, pullRecording: (id) => pullWithRetry(id) });
  // The voice platform posts the result of each call here. The secret token in the URL proves it is ours.
  app.post('/api/outbound/webhook', async (req, res, next) => {
    try {
      if (!config.webhookUrlToken || !safeEqual(req.query.token, config.webhookUrlToken)) return res.status(401).json({ error: 'unauthorized' });
      const f = await followUps.saveResult(req.body);
      if (!f) return res.status(404).json({ error: 'unknown call' });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // ---- Accounts --------------------------------------------------------------------

  app.post('/api/auth/signup', async (req, res, next) => {
    try {
      const { email, name, password } = req.body ?? {};
      if (!/^\S+@\S+\.\S+$/.test(email ?? '')) return res.status(400).json({ error: 'enter a valid email' });
      if (!String(name ?? '').trim()) return res.status(400).json({ error: 'name is required' });
      if (String(password ?? '').length < 8) return res.status(400).json({ error: 'password must be at least 8 characters' });
      if (await User.exists({ email: email.toLowerCase() })) return res.status(409).json({ error: 'this email is already registered' });
      const u = await User.create({ email, name, passwordHash: hashPassword(password) });
      res.status(201).json({ token: signToken(u._id, config.jwtSecret), user: { id: u.id, email: u.email, name: u.name } });
    } catch (e) { next(e); }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const { email, password } = req.body ?? {};
      const u = await User.findOne({ email: String(email ?? '').toLowerCase() });
      if (!u || !checkPassword(String(password ?? ''), u.passwordHash)) return res.status(401).json({ error: 'wrong email or password' });
      res.json({ token: signToken(u._id, config.jwtSecret), user: { id: u.id, email: u.email, name: u.name } });
    } catch (e) { next(e); }
  });

  // ---- Signed-in user: agents, calls --------------------------------------------------

  const api = express.Router();
  api.use(requireUser(config.jwtSecret));

  api.get('/presets', (_req, res) => res.json(PRESETS));

  const mine = async (req, res) => {
    if (!isId(req.params.id)) { res.status(404).json({ error: 'not found' }); return null; }
    const a = await Agent.findOne({ _id: req.params.id, owner: req.userId });
    if (!a) res.status(404).json({ error: 'not found' });
    return a;
  };

  api.get('/agents', async (req, res, next) => {
    try { res.json((await Agent.find({ owner: req.userId }).sort({ createdAt: 1 })).map(publicAgent)); } catch (e) { next(e); }
  });

  api.post('/agents', async (req, res, next) => {
    try {
      const errors = validateAgent(req.body ?? {});
      if (errors.length) return res.status(400).json({ errors });
      res.status(201).json(publicAgent(await Agent.create({ ...pickAgent(req.body), owner: req.userId })));
    } catch (e) { next(e); }
  });

  api.put('/agents/:id', async (req, res, next) => {
    try {
      const a = await mine(req, res); if (!a) return;
      const errors = validateAgent(req.body ?? {}, { partial: true });
      if (errors.length) return res.status(400).json({ errors });
      a.set(pickAgent(req.body));
      await a.save();
      res.json(publicAgent(a));
    } catch (e) { next(e); }
  });

  api.delete('/agents/:id', async (req, res, next) => {
    try {
      const a = await mine(req, res); if (!a) return;
      await Live.updateOne({ key: 'static-number', agent: a._id }, { $set: { agent: null } });
      await a.deleteOne();
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // Draft instructions with the LLM from a short description.
  api.post('/agents/draft-instructions', async (req, res, next) => {
    try {
      const { orgName, type = 'school', description } = req.body ?? {};
      if (!String(description ?? '').trim()) return res.status(400).json({ error: 'describe what the agent should do' });
      res.json({ instructions: await grok.draftInstructions({ orgName, type, description: String(description).slice(0, 2000) }) });
    } catch (e) { res.status(e.status ?? 500).json({ error: e.message }); }
  });

  // ---- The static number: which agent answers it (POC) ----------------------------

  const liveDoc = () => Live.findOne({ key: 'static-number' });

  api.get('/live', async (req, res, next) => {
    try {
      const live = await liveDoc();
      const a = live?.agent ? await Agent.findById(live.agent) : null;
      const blocked = await followUps.blockedReason(req.userId);
      res.json({ followUp: { allowed: !blocked, reason: blocked, ...followUps.hours }, offsetMin, number: config.staticNumber || '', someoneLive: Boolean(a), mineId: a && String(a.owner) === req.userId ? String(a._id) : null });
    } catch (e) { next(e); }
  });

  api.post('/agents/:id/make-live', async (req, res, next) => {
    try {
      const a = await mine(req, res); if (!a) return;
      await Live.updateOne({ key: 'static-number' }, { $set: { agent: a._id } }, { upsert: true });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  api.post('/agents/:id/make-offline', async (req, res, next) => {
    try {
      const a = await mine(req, res); if (!a) return;
      await Live.updateOne({ key: 'static-number', agent: a._id }, { $set: { agent: null } });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  api.get('/agents/:id/calls', async (req, res, next) => {
    try {
      const a = await mine(req, res); if (!a) return;
      const limit = Math.min(Number(req.query.limit) || 50, 200);
      const calls = await Call.find({ agent: a._id, owner: req.userId }).select('-transcript -variables').sort({ startedAt: -1, createdAt: -1 }).limit(limit);
      res.json(calls.map((c) => ({ id: c.id, caller: c.caller, startedAt: c.startedAt, duration: c.duration, outcome: c.outcome })));
    } catch (e) { next(e); }
  });

  // Every call on every assistant of this user, newest first. Transcripts stay in the database; only their length is sent.
  api.get('/calls', async (req, res, next) => {
    try {
      const calls = await Call.aggregate([
        { $match: { owner: new mongoose.Types.ObjectId(req.userId) } },
        { $addFields: { at: { $ifNull: ['$startedAt', '$createdAt'] } } },
        { $project: { at: 1, agent: 1, direction: 1, caller: 1, duration: 1, outcome: 1, reason: 1, summary: 1, appId: 1, recordingFileId: 1, recordingUrl: 1, lines: { $size: { $ifNull: ['$transcript', []] } } } },
        { $sort: { at: -1 } }, { $limit: 200 },
      ]);
      const [agents, leads] = await Promise.all([
        Agent.find({ owner: req.userId }).select('orgName').lean(),
        Lead.find({ owner: req.userId, $or: [{ phone: { $in: calls.map((c) => c.caller).filter(Boolean) } }, { call: { $in: calls.map((c) => c._id) } }] }).select('name phone call').lean(),
      ]);
      const orgs = new Map(agents.map((a) => [String(a._id), a.orgName]));
      const byPhone = new Map(leads.filter((l) => l.phone).map((l) => [l.phone, l])), byCall = new Map(leads.filter((l) => l.call).map((l) => [String(l.call), l]));
      res.json(calls.map((c) => {
        const lead = byPhone.get(c.caller) ?? byCall.get(String(c._id));
        return { id: String(c._id), direction: c.direction ?? 'inbound', caller: c.caller ?? '', startedAt: c.at, duration: c.duration, outcome: c.outcome, reason: c.reason ?? '', summary: c.summary ?? '', orgName: orgs.get(String(c.agent)) ?? '', lead: lead ? { id: String(lead._id), name: lead.name } : null, lines: c.lines, hasRecording: hasRecording(c) };
      }));
    } catch (e) { next(e); }
  });

  api.get('/calls/:id', async (req, res, next) => {
    try {
      if (!isId(req.params.id)) return res.status(404).json({ error: 'not found' });
      const c = await Call.findOne({ _id: req.params.id, owner: req.userId });
      if (!c) return res.status(404).json({ error: 'not found' });
      const agent = await Agent.findById(c.agent).select('agentName orgName').lean();
      res.json({ id: c.id, agentName: agent?.agentName ?? '', orgName: agent?.orgName ?? '', caller: c.caller, startedAt: c.startedAt ?? c.createdAt, duration: c.duration, outcome: c.outcome, reason: callReason(c), transcript: c.transcript, variables: c.variables, summary: c.summary, recordingUrl: c.recordingUrl, hasRecording: hasRecording(c) });
    } catch (e) { next(e); }
  });

  const myCall = async (req, res) => {
    if (!isId(req.params.id)) { res.status(404).json({ error: 'not found' }); return null; }
    const c = await Call.findOne({ _id: req.params.id, owner: req.userId });
    if (!c) res.status(404).json({ error: 'not found' });
    return c;
  };

  // ---- Recordings: pulled from the voice platform and kept in MongoDB (GridFS) ------------

  const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'recordings' });
  const sarvamAppId = (c) => c.appId || sarvam.defaultAppId;
  const canFetch = (c) => Boolean(sarvam.configured && sarvamAppId(c));
  const hasRecording = (c) => Boolean(c.recordingFileId || c.recordingUrl || canFetch(c));

  // Local disk copy of each recording. The database is remote and slow to stream from, so it is read at most once per file.
  const cacheDir = config.recordingCacheDir || path.join(os.tmpdir(), 'voice-agent-recordings');
  fs.mkdirSync(cacheDir, { recursive: true });
  const cacheFile = (id) => path.join(cacheDir, `${id}.audio`);
  const hasCache = (id) => fs.existsSync(cacheFile(id));
  const dropCache = (id) => fs.rm(cacheFile(id), { force: true }, () => {});
  const writeCache = async (id, buffer) => { const tmp = `${cacheFile(id)}.${process.pid}.tmp`; await fs.promises.writeFile(tmp, buffer); await fs.promises.rename(tmp, cacheFile(id)); };
  const caching = new Map();
  function cacheFromDb(c) {
    if (!caching.has(c.id)) {
      const tmp = `${cacheFile(c.id)}.${process.pid}.tmp`;
      caching.set(c.id, pipeline(bucket().openDownloadStream(c.recordingFileId), fs.createWriteStream(tmp))
        .then(() => fs.promises.rename(tmp, cacheFile(c.id)))
        .catch((e) => { fs.rm(tmp, { force: true }, () => {}); throw e; })
        .finally(() => caching.delete(c.id)));
    }
    return caching.get(c.id);
  }

  async function storeRecording(c, buffer, contentType, { cached = false } = {}) {
    if (!cached) await writeCache(c.id, buffer); // rewriting a file that is being played fails on Windows
    const old = c.recordingFileId;
    const id = await new Promise((resolve, reject) => {
      const up = bucket().openUploadStream(c.id, { contentType });
      up.once('error', reject).once('finish', () => resolve(up.id));
      up.end(buffer);
    });
    c.recordingFileId = id; c.recordingType = contentType; c.recordingSize = buffer.length;
    await c.save();
    if (old) bucket().delete(old).catch(() => {});
  }

  // Downloads the recording from the voice platform into our database. True when we hold it afterwards.
  const pulling = new Map();
  function pullOnce(c) {
    if (c.recordingFileId || hasCache(c.id)) return Promise.resolve(true);
    if (!canFetch(c)) return Promise.resolve(false);
    if (!pulling.has(c.id)) {
      pulling.set(c.id, (async () => {
        const up = await sarvam.fetchRecording({ appId: sarvamAppId(c), interactionId: c.interactionId });
        if (up.status === 404) return false;
        if (!up.ok) throw new Error(`voice platform returned ${up.status}`);
        const buffer = Buffer.from(await up.arrayBuffer());
        const type = up.headers.get('content-type') || 'audio/wav';
        await writeCache(c.id, buffer); // playable right away
        c.recordingType = type; c.recordingSize = buffer.length;
        storeRecording(c, buffer, type, { cached: true }).catch((e) => console.error('saving recording to the database failed:', e.message)); // slow, in the background
        return true;
      })().finally(() => pulling.delete(c.id)));
    }
    return pulling.get(c.id);
  }

  // The recording may not be ready the moment the call ends, so try a few times.
  async function pullWithRetry(callId) {
    for (const wait of config.recordingRetryMs ?? [0, 15000, 60000, 180000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      try { const c = await Call.findById(callId); if (!c || await pullOnce(c)) return; } catch (e) { console.error('recording fetch failed:', e.message); }
    }
  }

  // Plays the stored recording. If we do not hold it yet (older calls), fetch it now and keep it.
  api.get('/calls/:id/audio', async (req, res, next) => {
    try {
      const c = await myCall(req, res); if (!c) return;
      if (!hasCache(c.id)) {
        if (c.recordingFileId) {
          try { await cacheFromDb(c); } catch (e) { return next(e); }
        } else {
          let got = false;
          try { got = await pullOnce(c); } catch (e) { console.error('recording fetch failed:', e.message); return res.status(502).json({ error: 'could not fetch the recording from the voice platform right now' }); }
          if (!got || !hasCache(c.id)) return res.status(404).json({ error: 'no recording is available for this call' });
        }
      }
      res.set('Content-Type', c.recordingType || 'audio/wav');
      res.set('Cache-Control', 'private, max-age=3600');
      res.sendFile(cacheFile(c.id), (err) => { if (err && !res.headersSent) next(err); });
    } catch (e) { next(e); }
  });

  // Manual upload, as a fallback when the voice platform has nothing for a call. Body is the raw audio.
  api.put('/calls/:id/recording-file', express.raw({ type: 'audio/*', limit: MAX_UPLOAD }), async (req, res, next) => {
    try {
      const c = await myCall(req, res); if (!c) return;
      const type = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!AUDIO_TYPES.has(type)) return res.status(415).json({ error: 'upload a wav, mp3, m4a, ogg or webm audio file' });
      if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'the file is empty' });
      await storeRecording(c, req.body, type);
      res.json({ ok: true, hasRecording: true });
    } catch (e) { next(e); }
  });

  api.delete('/calls/:id/recording-file', async (req, res, next) => {
    try {
      const c = await myCall(req, res); if (!c) return;
      const old = c.recordingFileId;
      c.recordingFileId = undefined; c.recordingType = ''; c.recordingSize = 0; await c.save(); dropCache(c.id);
      if (old) bucket().delete(old).catch(() => {});
      res.json({ ok: true, hasRecording: hasRecording(c) });
    } catch (e) { next(e); }
  });

  // Attach or clear a recording link by hand (for when the voice platform does not send one).
  api.put('/calls/:id/recording', async (req, res, next) => {
    try {
      const c = await myCall(req, res); if (!c) return;
      const url = String(req.body?.url ?? '').trim();
      if (url && !HTTP_URL.test(url)) return res.status(400).json({ error: 'enter a full link starting with http:// or https://' });
      c.recordingUrl = url; await c.save();
      res.json({ recordingUrl: c.recordingUrl });
    } catch (e) { next(e); }
  });

  api.post('/calls/:id/summary', async (req, res, next) => {
    try {
      const c = await myCall(req, res); if (!c) return;
      c.summary = await summarizeCall(grok, c.transcript); await c.save();
      res.json({ summary: c.summary });
    } catch (e) { next(e); }
  });

  // ---- Meetings (dashboard) ----
  api.get('/meetings', async (req, res, next) => {
    try { res.json((await Meeting.find({ owner: req.userId }).sort({ startsAt: -1 }).limit(500).lean()).map(publicMeeting)); } catch (e) { next(e); }
  });
  const myMeeting = async (req, res) => {
    const m = isId(req.params.id) ? await Meeting.findOne({ _id: req.params.id, owner: req.userId }) : null;
    if (!m) res.status(404).json({ error: 'not found' });
    return m;
  };
  const orgOf = async (m) => (m.agent ? (await Agent.findById(m.agent))?.orgName : '') || 'our team';
  // A meeting added by hand, with its lead. No invite goes out: "Resend invite" sends one when wanted.
  api.post('/meetings', async (req, res, next) => {
    try {
      const b = req.body ?? {};
      const phone = callerPhone({ phone: b.phone });
      const startsAt = parseWhen(b.date, b.time, offsetMin);
      const errors = validateLead({ name: b.name, email: b.email, notes: b.notes, phone });
      if (!phone) errors.push('enter a phone number with country code, e.g. +919876543210');
      if (!startsAt) errors.push('choose a date and time for the meeting');
      else if (startsAt <= new Date()) errors.push('choose a meeting time in the future');
      if (errors.length) return res.status(400).json({ errors });
      const live = await Live.findOne({ key: 'static-number' }).lean();
      const a = (live?.agent && await Agent.findOne({ _id: live.agent, owner: req.userId })) || await Agent.findOne({ owner: req.userId }).sort({ _id: -1 });
      if (!a) return res.status(400).json({ error: 'Create an assistant first' });
      const durationMin = clampDuration(b.durationMin);
      let busy;
      try { busy = await busyBetween(calendar, req.userId, startsAt, new Date(startsAt.getTime() + durationMin * 60000)); }
      catch (e) { console.error('calendar check failed:', e.message); return res.status(502).json({ error: 'Could not check the calendar. Try again' }); }
      if (clashes(busy, startsAt, durationMin)) return res.status(409).json({ error: 'That time is already booked. Choose another time' });

      const given = pickLead({ name: b.name, email: b.email, reason: b.reason, notes: b.notes });
      const lead = (await findLead(req.userId, { phone })) ?? new Lead({ owner: req.userId, phone, source: 'manual', agent: a._id });
      for (const [k, v] of Object.entries(given)) if (v) lead[k] = v;
      if (lead.status === 'new') lead.status = 'qualified';
      await lead.save();
      const m = await Meeting.create({ owner: req.userId, agent: a._id, lead: lead._id, name: lead.name, phone, email: lead.email, purpose: given.reason || '', startsAt, durationMin, location: config.meetingLink || '', uid: `${crypto.randomUUID()}@inbound-voice-agent` });
      res.status(201).json(publicMeeting(m));
    } catch (e) { next(e); }
  });
  api.post('/meetings/:id/resend', async (req, res, next) => {
    try { const m = await myMeeting(req, res); if (!m) return; if (m.status !== 'booked') return res.status(400).json({ error: 'this meeting is cancelled' }); await sendInvite(m, await orgOf(m)); res.json(publicMeeting(m)); } catch (e) { next(e); }
  });
  // Rings the person who booked and asks them to confirm.
  api.post('/meetings/:id/follow-up', async (req, res, next) => {
    try { const m = await myMeeting(req, res); if (!m) return; res.json(publicMeeting(await followUps.start(m, req.userId))); }
    catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
  });
  api.post('/meetings/:id/cancel', async (req, res, next) => {
    try { const m = await myMeeting(req, res); if (!m) return; m.status = 'cancelled';
      let viaCalendar = false;
      if (calendar.configured && m.calendarEventId) {
        try { await calendar.deleteEvent(m.calendarEventId); viaCalendar = true; }
        catch (e) { m.calendarError = String(e.message ?? e).slice(0, 200); console.error('calendar cancel failed:', e.message); }
      }
      await sendInvite(m, await orgOf(m), { cancel: true, viaCalendar }); res.json(publicMeeting(m)); } catch (e) { next(e); }
  });

  // ---- Leads ----------------------------------------------------------------------------

  const myLead = async (req, res) => {
    if (!isId(req.params.id)) { res.status(404).json({ error: 'not found' }); return null; }
    const l = await Lead.findOne({ _id: req.params.id, owner: req.userId });
    if (!l) res.status(404).json({ error: 'not found' });
    return l;
  };

  // A booking belongs to a lead by its link, or by phone number when it has none.
  const belongsTo = (m, l) => (m.lead ? String(m.lead) === String(l._id) : Boolean(l.phone) && m.phone === l.phone);

  api.get('/leads', async (req, res, next) => {
    try {
      // Two queries run at the same time (the database is remote, so each round trip is slow). No transcripts are loaded.
      const [all, calls, upcoming] = await Promise.all([
        Lead.find({ owner: req.userId }).sort({ createdAt: -1 }).limit(500).lean({ virtuals: true }),
        Call.find({ owner: req.userId }).select('caller reason summary duration startedAt createdAt variables').lean(),
        Meeting.find({ owner: req.userId, status: 'booked', startsAt: { $gte: new Date() } }).sort({ startsAt: 1 }).limit(500).lean(),
      ]);
      const day = Date.now() - 864e5;
      const stats = { total: all.length, today: all.filter((l) => l.createdAt.getTime() > day).length, fromCalls: all.filter((l) => l.source === 'call').length };
      for (const s of LEAD_STATUSES) stats[s] = all.filter((l) => l.status === s).length;
      const byId = new Map(); const counts = new Map();
      for (const c of calls) { byId.set(String(c._id), c); if (c.caller) counts.set(c.caller, (counts.get(c.caller) ?? 0) + 1); }
      res.json({ stats, leads: all.map((l) => {
        const c = l.call ? byId.get(String(l.call)) : null;
        const next = upcoming.find((m) => belongsTo(m, l));
        return { ...publicLead({ ...l, id: String(l._id) }), callCount: counts.get(l.phone) ?? 0, nextMeeting: next ? publicMeeting(next) : null, lastCall: c ? { startedAt: c.startedAt ?? c.createdAt, duration: c.duration, reason: callReason(c), summary: c.summary } : null };
      }) });
    } catch (e) { next(e); }
  });

  api.post('/leads', async (req, res, next) => {
    try {
      const errors = validateLead(req.body ?? {});
      if (errors.length) return res.status(400).json({ errors });
      res.status(201).json(publicLead(await Lead.create({ ...pickLead(req.body), owner: req.userId, source: 'manual' })));
    } catch (e) { next(e); }
  });

  api.put('/leads/:id', async (req, res, next) => {
    try {
      const l = await myLead(req, res); if (!l) return;
      const errors = validateLead(req.body ?? {}, { partial: true });
      if (errors.length) return res.status(400).json({ errors });
      l.set(pickLead(req.body)); await l.save();
      res.json(publicLead(l));
    } catch (e) { next(e); }
  });

  api.delete('/leads/:id', async (req, res, next) => {
    try {
      const l = await myLead(req, res); if (!l) return;
      await l.deleteOne(); res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // Everything about one lead for its page: profile, calls and bookings.
  api.get('/leads/:id', async (req, res, next) => {
    try {
      const l = await myLead(req, res); if (!l) return;
      const mineCalls = [...(l.phone ? [{ caller: l.phone }] : []), ...(l.call ? [{ _id: l.call }] : [])];
      const mineMeetings = [{ lead: l._id }, ...(l.phone ? [{ lead: null, phone: l.phone }] : [])];
      const [calls, meetings] = await Promise.all([
        mineCalls.length ? Call.find({ owner: req.userId, $or: mineCalls }).sort({ startedAt: -1, createdAt: -1 }).limit(50) : [],
        Meeting.find({ owner: req.userId, $or: mineMeetings }).sort({ startsAt: -1 }).limit(50).lean(),
      ]);
      res.json({ lead: publicLead(l), calls: calls.map((c) => ({ ...publicCall(c), transcript: undefined, lines: c.transcript.length, hasRecording: hasRecording(c) })), meetings: meetings.map(publicMeeting) });
    } catch (e) { next(e); }
  });

  // Every call from this lead's number, newest first, with reason, summary and transcript.
  api.get('/leads/:id/calls', async (req, res, next) => {
    try {
      const l = await myLead(req, res); if (!l) return;
      const calls = l.phone ? await Call.find({ owner: req.userId, caller: l.phone }).sort({ createdAt: -1 }).limit(50) : [];
      res.json(calls.map(publicCall));
    } catch (e) { next(e); }
  });

  // Details of the lead's latest call: summary and recording.
  api.get('/leads/:id/call', async (req, res, next) => {
    try {
      const l = await myLead(req, res); if (!l) return;
      const c = l.call ? await Call.findOne({ _id: l.call, owner: req.userId }) : null;
      res.json(c ? { id: c.id, startedAt: c.startedAt, duration: c.duration, summary: c.summary, recordingUrl: c.recordingUrl, hasRecording: hasRecording(c) } : null);
    } catch (e) { next(e); }
  });

  api.post('/leads/:id/confirm', async (req, res, next) => {
    try {
      const l = await myLead(req, res); if (!l) return;
      if (!l.phone && !l.email) return res.status(400).json({ error: 'this lead has no phone or email to send to' });
      const agent = l.agent ? await Agent.findById(l.agent) : null;
      const call = l.call ? await Call.findById(l.call) : null;
      const sent = await sendConfirmation(notifier, { name: l.name, email: l.email, phone: l.phone, orgName: agent?.orgName ?? 'our team', summary: call?.summary });
      l.notifications.push(...sent); await l.save();
      res.json(publicLead(l));
    } catch (e) { next(e); }
  });

  app.use('/api', api);

  // In hosting, this server also serves the built dashboard (frontend/dist).
  if (config.staticDir) app.use(express.static(config.staticDir));

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  // Brings every recording onto local disk in the background: copies from our database, and downloads from the voice
  // platform the ones we never stored. Both are slow and unpredictable, so they should not wait for someone to press play.
  app.warmRecordings = async () => {
    for (const c of await Call.find({}).select('_id appId interactionId recordingFileId recordingType recordingSize')) {
      if (hasCache(c.id)) continue;
      try { c.recordingFileId ? await cacheFromDb(c) : await pullOnce(c); } catch (e) { console.error('recording warm-up failed:', e.message); }
    }
  };
  return app;
}
