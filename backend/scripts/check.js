import 'dotenv/config';
import mongoose from 'mongoose';

const env = process.env;
const ok = (m) => console.log(`  ok    ${m}`);
const bad = (m) => { console.log(`  FIX   ${m}`); failed = true; };
let failed = false;

console.log('Config');
env.JWT_SECRET?.length >= 24 ? ok('JWT_SECRET') : bad('JWT_SECRET must be 24+ characters');
env.INBOUND_TOOL_TOKEN ? ok('INBOUND_TOOL_TOKEN') : bad('INBOUND_TOOL_TOKEN is empty');
/^\+[1-9]\d{6,14}$/.test(env.STATIC_NUMBER ?? '') ? ok(`STATIC_NUMBER ${env.STATIC_NUMBER}`) : bad('STATIC_NUMBER must look like +918044620704 (the number you rented)');
env.WEBHOOK_SECRET || env.WEBHOOK_URL_TOKEN ? ok('webhook auth') : bad('set WEBHOOK_URL_TOKEN (or WEBHOOK_SECRET)');
env.GROK_API_KEY ? ok('GROK_API_KEY') : console.log('  note  GROK_API_KEY empty: "Draft with AI" is off (optional)');

console.log('Database');
try {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  ok(`connected to ${mongoose.connection.name}`);
  const live = await mongoose.connection.collection('lives').findOne({ key: 'static-number' });
  live?.agent ? ok('an agent is live') : console.log('  note  no agent is live yet (click "Make live" in the dashboard)');
  await mongoose.disconnect();
} catch (e) { bad(`MongoDB: ${e.message.split('\n')[0]}`); }

console.log('Public URL (what the voice platform will call)');
if (!env.PUBLIC_URL?.startsWith('https://')) {
  bad('PUBLIC_URL must be your https tunnel or server address, and the backend must be running');
} else {
  const base = env.PUBLIC_URL.replace(/\/$/, '');
  try {
    const wrong = await fetch(`${base}/api/inbound/lookup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    wrong.status === 401 ? ok('lookup rejects a missing token') : bad(`lookup without a token returned ${wrong.status}, expected 401`);
    const right = await fetch(`${base}/api/inbound/lookup`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.INBOUND_TOOL_TOKEN}` }, body: '{}' });
    const j = await right.json().catch(() => ({}));
    right.ok && j.greeting ? ok(`lookup works. Greeting: "${j.greeting.slice(0, 60)}"`) : bad(`lookup with the token returned ${right.status}`);
    if (env.WEBHOOK_URL_TOKEN) {
      const w = await fetch(`${base}/api/inbound/webhook?token=wrong`, { method: 'POST', body: '{}' });
      w.status === 401 ? ok('webhook rejects a wrong token') : bad(`webhook with a wrong token returned ${w.status}`);
      console.log(`  info  webhook URL for the console: ${base}/api/inbound/webhook?token=<WEBHOOK_URL_TOKEN from .env>`);
    }
  } catch (e) { bad(`cannot reach ${base}: ${e.message}`); }
}
console.log(failed ? '\nSome items need fixing.' : '\nAll good.');
process.exit(failed ? 1 : 0);
