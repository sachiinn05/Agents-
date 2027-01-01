// One-off: turn calls already stored in the database into leads.
//   node scripts/backfill-leads.js          dry run, prints what would happen
//   node scripts/backfill-leads.js --apply  writes the leads
// Safe to re-run: calls that already have a lead are skipped, and repeat callers (same number) merge into one lead.
import 'dotenv/config';
import mongoose from 'mongoose';
import { Call } from '../src/models/Call.js';
import { Lead } from '../src/models/Lead.js';
import { extractDetails } from '../src/summary.js';

const apply = process.argv.includes('--apply');
const E164 = /^\+[1-9]\d{6,14}$/;
const EMAIL = /^\S+@\S+\.\S+$/;
const firstVar = (vars, keys) => String(keys.map((k) => vars?.[k]).find((v) => v) ?? '').trim();

await mongoose.connect(process.env.MONGODB_URI);
const calls = await Call.find({}).sort({ startedAt: 1, createdAt: 1 });
console.log(`${calls.length} calls found${apply ? '' : ' (dry run, nothing will be written)'}`);

let created = 0, merged = 0, skipped = 0;
for (const call of calls) {
  if (await Lead.exists({ call: call._id })) { skipped++; continue; }
  const found = extractDetails(call.transcript ?? []);
  const reason = call.reason || firstVar(call.variables, ['reason', 'call_reason', 'purpose', 'intent', 'query']).slice(0, 300) || found.reason;
  const phone = E164.test(call.caller ?? '') ? call.caller : '';
  const emailVar = firstVar(call.variables, ['email', 'caller_email', 'lead_email']);
  const email = EMAIL.test(emailVar) ? emailVar : found.email;
  const name = firstVar(call.variables, ['name', 'caller_name', 'lead_name']) || found.name;
  const when = call.startedAt ?? call.createdAt;

  let lead = phone ? await Lead.findOne({ owner: call.owner, phone }) : null;
  const isNew = !lead;
  if (!lead) lead = new Lead({ owner: call.owner, phone, source: 'call', createdAt: when });
  const latest = !lead.lastCallAt || when >= lead.lastCallAt; // calls are processed oldest first
  lead.agent = call.agent;
  if (latest) { lead.call = call._id; lead.lastCallAt = when; if (reason) lead.reason = reason; }
  if (name && !lead.name) lead.name = name;
  if (EMAIL.test(email) && !lead.email) lead.email = email;
  isNew ? created++ : merged++;
  console.log(`  ${isNew ? 'new  ' : 'merge'} ${(lead.name || 'Unknown').padEnd(18)} ${(lead.phone || '-').padEnd(15)} ${(lead.email || '-').padEnd(26)} ${reason.slice(0, 60)}`);
  if (apply) {
    if (!call.reason && reason) call.reason = reason;
    await call.save();
    await lead.save();
  }
}
console.log(`${apply ? 'Done' : 'Would do'}: ${created} new leads, ${merged} merged into existing leads, ${skipped} calls already had a lead.`);
await mongoose.disconnect();
