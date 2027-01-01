import 'dotenv/config';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { createLiveNotifier } from './src/notify.js';
import { calendarFromEnv } from './src/calendar.js';
import { createGrokClient } from './src/grok.js';
import { createSarvamClient } from './src/sarvam.js';

const env = process.env;
const config = {
  jwtSecret: env.JWT_SECRET,
  toolToken: env.INBOUND_TOOL_TOKEN,
  webhookSecret: env.WEBHOOK_SECRET,
  webhookUrlToken: env.WEBHOOK_URL_TOKEN,
  staticNumber: env.STATIC_NUMBER,
  webhookToleranceSec: Number(env.WEBHOOK_TOLERANCE_SEC) || 600,
  meetingOffsetMin: env.MEETING_UTC_OFFSET_MIN ? Number(env.MEETING_UTC_OFFSET_MIN) : 330,
  meetingLink: env.MEETING_LINK || '',
  organizerEmail: env.SMTP_FROM || env.SMTP_USER || '',
  publicUrl: env.PUBLIC_URL || '',
  outbound: {
    appId: env.SARVAM_OUTBOUND_APP_ID || '',
    appVersion: Number(env.SARVAM_OUTBOUND_APP_VERSION) || 0,
    connectionId: env.SARVAM_CONNECTION_ID || '',
    allowedEmails: (env.OUTBOUND_ALLOWED_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean),
    openTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(env.OUTBOUND_OPEN ?? '') ? env.OUTBOUND_OPEN : '10:00',
    closeTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(env.OUTBOUND_CLOSE ?? '') ? env.OUTBOUND_CLOSE : '19:00',
    dailyLimit: Number(env.OUTBOUND_DAILY_LIMIT) || 50,
  },
  leadMode: env.LEAD_MODE === 'interested' ? 'interested' : 'all',
  corsOrigin: env.CORS_ORIGIN || undefined,
  staticDir: fileURLToPath(new URL('../frontend/dist', import.meta.url)),
  recordingCacheDir: fileURLToPath(new URL('./.cache/recordings', import.meta.url)),
};

const required = { MONGODB_URI: env.MONGODB_URI, JWT_SECRET: env.JWT_SECRET };
const missing = Object.entries(required).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) { console.error(`Missing required env: ${missing.join(', ')} (see .env.example)`); process.exit(1); }
if (env.JWT_SECRET.length < 24) { console.error('JWT_SECRET must be at least 24 characters'); process.exit(1); }
if (!env.INBOUND_TOOL_TOKEN) console.warn('Note: INBOUND_TOOL_TOKEN is not set; the voice platform cannot use the inbound endpoints.');
if (!env.WEBHOOK_SECRET && !env.WEBHOOK_URL_TOKEN) console.warn('Note: set WEBHOOK_SECRET or WEBHOOK_URL_TOKEN, or call records cannot be saved.');
if (!env.STATIC_NUMBER) console.warn('Note: STATIC_NUMBER is not set; the dashboard will not show the phone number.');
if (!env.GROK_API_KEY) console.warn('Note: GROK_API_KEY is not set; "Draft with AI" will be unavailable.');

// Keep a few connections open so requests never wait for a new connection to the remote database.
// MONGODB_DB, when set, picks the database and overrides the name in MONGODB_URI.
await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB || undefined, minPoolSize: 5, maxPoolSize: 20, maxIdleTimeMS: 0 });
const grok = createGrokClient({ apiKey: env.GROK_API_KEY, model: env.GROK_MODEL || 'grok-4.7' });

const port = Number(env.PORT) || 3002;
const sarvam = createSarvamClient({ apiKey: env.SARVAM_API_KEY, orgId: env.SARVAM_ORG_ID, workspaceId: env.SARVAM_WORKSPACE_ID, defaultAppId: env.SARVAM_APP_ID });
if (!sarvam.configured) console.warn('Note: SARVAM_API_KEY, SARVAM_ORG_ID and SARVAM_WORKSPACE_ID are not all set; call recordings cannot be fetched.');
const notifier = createLiveNotifier(env);
console.log(`Invites: email ${notifier.channels.email}, WhatsApp ${notifier.channels.whatsapp}`);
const calendar = calendarFromEnv(env);
console.log(`Google Calendar: ${calendar.configured ? 'connected' : 'not set up'}`);
const app = createApp({ config, grok, sarvam, notifier, calendar });
app.listen(port, () => console.log(`Voice agent backend listening on :${port}`));
app.warmRecordings().then(() => console.log('Recordings cached locally')).catch((e) => console.error('recording warm-up failed:', e.message));
