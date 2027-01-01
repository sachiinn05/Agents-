// Booking follow-up: the voice agent rings someone who booked a meeting and asks them to confirm it.
import mongoose from 'mongoose';
import { User } from './models/User.js';
import { Agent } from './models/Agent.js';
import { Call } from './models/Call.js';
import { Lead } from './models/Lead.js';
import { Meeting } from './models/Meeting.js';
import { FollowUpCall } from './models/FollowUpCall.js';
import { formatWhen } from './meetings.js';
import { summarizeCall } from './summary.js';

const E164 = /^\+[1-9]\d{6,14}$/;
// What the agent can report after a call that connected (the values of its "booking_outcome" variable).
export const OUTCOMES = ['confirmed', 'reschedule', 'cancel', 'callback', 'wrong_person', 'do_not_call', 'voicemail', 'unclear'];
// If no result arrives in this time the call is treated as lost, and the person can be called again.
export const STALE_MS = 30 * 60000;

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const fail = (status, message) => Object.assign(new Error(message), { status });

export const publicFollowUp = (m) => {
  const f = m.followUp;
  if (!f?.status) return null;
  const lost = f.status === 'calling' && Date.now() - new Date(f.at).getTime() > STALE_MS;
  return { status: lost ? 'no_result' : f.status, note: f.note ?? '', at: f.at, call: f.call ? String(f.call) : null };
};

export function createFollowUps({ config, sarvam, grok, offsetMin, pullRecording }) {
  const o = { openTime: '10:00', closeTime: '19:00', dailyLimit: 50, perMeetingLimit: 3, allowedEmails: [], ...config.outbound };
  const ready = Boolean(sarvam.placeCall && sarvam.configured && o.appId && o.appVersion && o.connectionId && config.staticNumber && config.publicUrl && config.webhookUrlToken);

  // Why this user cannot place calls, or '' when they can. Calls cost money, so the default is "nobody".
  async function blockedReason(userId) {
    if (!ready) return 'Follow-up calls are not set up yet';
    const u = await User.findById(userId).select('email').lean();
    return u && o.allowedEmails.includes(u.email.toLowerCase()) ? '' : 'Your account is not allowed to place calls';
  }

  async function start(m, userId, now = new Date()) {
    const blocked = await blockedReason(userId);
    if (blocked) throw fail(403, blocked);
    if (m.status !== 'booked') throw fail(400, 'This meeting is cancelled');
    if (m.startsAt <= now) throw fail(400, 'This meeting has already started');
    if (!E164.test(m.phone)) throw fail(400, 'This booking has no valid phone number');
    const local = new Date(now.getTime() + offsetMin * 60000);
    const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (mins < toMin(o.openTime) || mins >= toMin(o.closeTime)) throw fail(400, `Calls can only be placed between ${o.openTime} and ${o.closeTime}`);
    if (await Lead.exists({ owner: m.owner, doNotCall: true, $or: [{ phone: m.phone }, ...(m.lead ? [{ _id: m.lead }] : [])] })) throw fail(400, 'This person asked not to be called');
    const agent = m.agent ? await Agent.findOne({ _id: m.agent, owner: m.owner }) : null;
    if (!agent) throw fail(400, 'The assistant that took this booking no longer exists');

    const dayStart = new Date(Math.floor(local.getTime() / 864e5) * 864e5 - offsetMin * 60000);
    const [today, forMeeting] = await Promise.all([
      FollowUpCall.countDocuments({ createdAt: { $gte: dayStart } }),
      FollowUpCall.countDocuments({ meeting: m._id, createdAt: { $gte: dayStart } }),
    ]);
    if (today >= o.dailyLimit) throw fail(429, `The limit of ${o.dailyLimit} calls a day is reached`);
    if (forMeeting >= o.perMeetingLimit) throw fail(429, `This person was already called ${forMeeting} times today`);

    await FollowUpCall.init(); // the unique index must exist before it can protect anyone
    await FollowUpCall.updateMany({ activePhone: m.phone, createdAt: { $lt: new Date(now.getTime() - STALE_MS) } }, { $set: { status: 'no_result', endedAt: now }, $unset: { activePhone: 1 } });
    let f;
    try { f = await FollowUpCall.create({ owner: m.owner, agent: agent._id, meeting: m._id, lead: m.lead, to: m.phone, activePhone: m.phone }); }
    catch (e) { if (e.code === 11000) throw fail(409, 'This person is already being called'); throw e; }
    // Saved before dialling: a very short call can report back before placeCall() returns.
    await Meeting.updateOne({ _id: m._id }, { $set: { followUp: { status: 'calling', note: '', at: now, attempt: f._id } } });

    try {
      const { attempt_id: attemptId } = await sarvam.placeCall({
        appId: o.appId, appVersion: o.appVersion, connectionId: o.connectionId, from: config.staticNumber, to: m.phone,
        variables: {
          customer_name: m.name || 'the person who made the booking',
          org_name: agent.orgName,
          agent_name: agent.agentName,
          meeting_time: formatWhen(m.startsAt, offsetMin).replace(/ (IST|UTC\S+)$/, ''),
          meeting_topic: m.purpose || 'your meeting',
          today: formatWhen(now, offsetMin).split(',').slice(0, 2).join(','),
        },
        webhook: { url: `${config.publicUrl.replace(/\/$/, '')}/api/outbound/webhook?token=${encodeURIComponent(config.webhookUrlToken)}`, metadata: { follow_up_id: f.id } },
      });
      if (attemptId) await FollowUpCall.updateOne({ _id: f._id }, { $set: { attemptId } });
    } catch (e) {
      console.error('follow-up call failed:', e.message);
      // No HTTP status (timeout, lost connection) or a 5xx: the phone may be ringing anyway, so stay locked until a result arrives or it goes stale.
      if (!e.status || e.status >= 500) throw fail(502, 'The voice platform did not answer clearly. The call may still go through, so please wait before trying again');
      await finish(f._id, { status: 'failed', note: String(e.message).slice(0, 200) });
      throw fail(502, 'The voice platform refused the call');
    }
    return Meeting.findById(m._id).lean();
  }

  // Closes a call once. Returns it, or null when it is unknown or was closed already (the platform may send a result twice).
  async function finish(id, { status, note = '', interactionId = '', call }) {
    const now = new Date();
    const f = await FollowUpCall.findOneAndUpdate({ _id: id, endedAt: null }, { $set: { status, error: status === 'failed' ? note : '', interactionId, endedAt: now }, $unset: { activePhone: 1 } }, { new: true });
    // Only the newest call for a booking may change what the booking shows.
    if (f) await Meeting.updateOne({ _id: f.meeting, 'followUp.attempt': f._id }, { $set: { followUp: { status, note, at: now, attempt: f._id, call } } });
    return f;
  }

  async function saveResult(p) {
    const id = p?.webhook_config?.metadata?.follow_up_id;
    const open = mongoose.isValidObjectId(id) ? await FollowUpCall.findById(id) : p?.attempt_id ? await FollowUpCall.findOne({ attemptId: String(p.attempt_id) }) : null;
    if (!open) return null;
    // A late result for a call already marked lost still counts.
    if (open.status === 'no_result') await FollowUpCall.updateOne({ _id: open._id }, { $unset: { endedAt: 1 } });
    else if (open.endedAt) return open;

    if (p.status !== 'connected') {
      const status = ['no_answer', 'busy'].includes(p.status) ? p.status : 'failed';
      return finish(open._id, { status, note: status === 'failed' ? String(p.failure_reason ?? '').slice(0, 200) : '' });
    }
    const vars = p.final_agent_variables ?? {};
    const said = String(vars.booking_outcome ?? '').trim().toLowerCase();
    const status = OUTCOMES.includes(said) ? said : 'unclear';
    const note = ['reschedule', 'callback', 'cancel'].includes(status) ? String(vars.customer_request ?? '').trim().slice(0, 300) : '';
    let call;
    if (p.interaction_id) {
      const endedAt = new Date(), duration = Number(p.duration) || 0;
      await Call.updateOne({ interactionId: String(p.interaction_id) }, { $setOnInsert: {
        owner: open.owner, agent: open.agent, direction: 'outbound', caller: open.to, called: config.staticNumber, duration,
        startedAt: new Date(endedAt.getTime() - duration * 1000), endedAt, reason: 'Booking follow-up', outcome: status,
        transcript: (p.interaction_transcript ?? []).map((t) => ({ role: t.role, text: t.en_text ?? '' })), variables: vars, appId: String(p.app_id ?? o.appId),
      } }, { upsert: true });
      call = await Call.findOne({ interactionId: String(p.interaction_id) });
    }
    const f = await finish(open._id, { status, note, interactionId: String(p.interaction_id ?? ''), call: call?._id });
    if (!f) return open;
    const who = { owner: f.owner, $or: [{ phone: f.to }, ...(f.lead ? [{ _id: f.lead }] : [])] };
    if (status === 'do_not_call') await Lead.updateMany(who, { $set: { doNotCall: true } });
    if (call) {
      pullRecording(call.id).catch((e) => console.error('recording fetch failed', e));
      summarizeCall(grok, call.transcript).then((summary) => Call.updateOne({ _id: call._id }, { $set: { summary } })).catch((e) => console.error('summary failed', e));
    }
    return f;
  }

  return { start, saveResult, blockedReason, hours: { openTime: o.openTime, closeTime: o.closeTime } };
}
