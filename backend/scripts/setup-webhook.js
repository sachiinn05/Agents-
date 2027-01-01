import 'dotenv/config';
import { createSarvamClient } from '../src/sarvam.js';

const { SARVAM_API_KEY, SARVAM_ORG_ID, SARVAM_WORKSPACE_ID, PUBLIC_URL } = process.env;
if (!PUBLIC_URL?.startsWith('https://')) { console.error('Set PUBLIC_URL (https) in .env first.'); process.exit(1); }
const sarvam = createSarvamClient({ apiKey: SARVAM_API_KEY, orgId: SARVAM_ORG_ID, workspaceId: SARVAM_WORKSPACE_ID });
try {
  const wh = await sarvam.createWebhookConfig('demo-inbound-calls', `${PUBLIC_URL.replace(/\/$/, '')}/api/inbound/webhook`);
  console.log('Add this line to backend/.env (shown only once), restart the backend, and select this webhook config on the deployment:');
  console.log(`WEBHOOK_SECRET=${wh.signing_secret}`);
  console.log(`(webhook id for reference: ${wh.webhook_id})`);
} catch (e) { console.error(e.message); process.exit(1); }
