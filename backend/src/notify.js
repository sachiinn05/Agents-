// Confirmation messages for callers. No real email or WhatsApp account is connected yet, so the
// default notifier is a DUMMY: it only logs the message and reports it as "dummy-sent".
//
// To go live later, pass a real notifier to createApp() in server.js. It needs exactly this shape:
//   { async sendEmail({ to, subject, text }) -> { provider }, async sendWhatsApp({ to, text }) -> { provider } }
// Throw an Error to mark a delivery as failed. Nothing else in the app needs to change.
export function createDummyNotifier({ log = console.log } = {}) {
  return {
    async sendEmail({ to, subject, text, ics }) {
      log(`[dummy email] to=${to} subject="${subject}"${ics ? ' (+calendar invite)' : ''}\n${text}`);
      return { provider: 'dummy' };
    },
    async sendWhatsApp({ to, text }) {
      log(`[dummy whatsapp] to=${to}\n${text}`);
      return { provider: 'dummy' };
    },
  };
}

export function confirmationText({ name, orgName, summary }) {
  const hi = name ? `Hello ${name}` : 'Hello';
  return {
    subject: `Thank you for contacting ${orgName}`,
    text: `${hi},\n\nThank you for calling ${orgName}. We have noted your request and our team will get back to you.${summary ? `\n\nSummary of your call:\n${summary}` : ''}\n\nRegards,\n${orgName}`,
  };
}

// Sends on every channel we have an address for. Never throws: each outcome is returned as a record.
export async function sendConfirmation(notifier, { name, email, phone, orgName, summary }) {
  const { subject, text } = confirmationText({ name, orgName, summary });
  const jobs = [];
  if (email) jobs.push(['email', email, () => notifier.sendEmail({ to: email, subject, text })]);
  if (phone) jobs.push(['whatsapp', phone, () => notifier.sendWhatsApp({ to: phone, text: `${subject}\n\n${text}` })]);
  const out = [];
  for (const [channel, to, run] of jobs) {
    try { const r = await run(); out.push({ channel, to, status: 'sent', provider: r?.provider ?? 'unknown', at: new Date() }); }
    catch (e) { out.push({ channel, to, status: 'failed', provider: 'unknown', at: new Date(), error: String(e.message ?? e).slice(0, 200) }); }
  }
  return out;
}

// Real senders. Each channel switches on by itself when its settings exist; the others stay in test mode.
//   Email:    SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM        (Gmail app password, Brevo, SES, any SMTP)
//   WhatsApp: WHATSAPP_TOKEN, WHATSAPP_PHONE_ID                             (Meta WhatsApp Cloud API)
//             WHATSAPP_TEMPLATE, WHATSAPP_TEMPLATE_LANG (optional)          (approved template, needed to message people first)
export function createLiveNotifier(env, { dummy = createDummyNotifier(), mailer, fetchImpl = fetch } = {}) {
  const emailOn = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  const waOn = Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID);
  let transport = mailer;
  const getTransport = async () => {
    if (!transport) {
      const { default: nodemailer } = await import('nodemailer');
      const port = Number(env.SMTP_PORT) || 587;
      transport = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } });
    }
    return transport;
  };
  return {
    channels: { email: emailOn ? 'live' : 'test mode', whatsapp: waOn ? 'live' : 'test mode' },
    async sendEmail({ to, subject, text, ics, cancel }) {
      if (!emailOn) return dummy.sendEmail({ to, subject, text, ics });
      await (await getTransport()).sendMail({
        from: env.SMTP_FROM || env.SMTP_USER, to, subject, text,
        ...(ics ? { icalEvent: { method: cancel ? 'CANCEL' : 'REQUEST', content: ics }, attachments: [{ filename: 'invite.ics', content: ics, contentType: 'text/calendar; method=REQUEST' }] } : {}),
      });
      return { provider: 'smtp' };
    },
    async sendWhatsApp({ to, text, template }) {
      if (!waOn) return dummy.sendWhatsApp({ to, text });
      const phone = String(to).replace(/\D/g, '');
      const body = env.WHATSAPP_TEMPLATE && template
        ? { messaging_product: 'whatsapp', to: phone, type: 'template', template: { name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: [{ type: 'body', parameters: template.map((t) => ({ type: 'text', text: String(t || '-').slice(0, 200) })) }] } }
        : { messaging_product: 'whatsapp', to: phone, type: 'text', text: { body: text } };
      const res = await fetchImpl(`https://graph.facebook.com/v20.0/${env.WHATSAPP_PHONE_ID}/messages`, {
        method: 'POST', headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `WhatsApp returned ${res.status}`);
      return { provider: 'whatsapp-cloud' };
    },
  };
}
