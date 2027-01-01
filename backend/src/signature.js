import crypto from 'node:crypto';

// Header format per the voice platform docs:
//   Sarvam-Signature: sha256=<hex>   (HMAC-SHA256 of "<timestamp>.<raw body>")
//   Sarvam-Timestamp: unix seconds
export function sign(secret, timestamp, rawBody) {
  const mac = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `sha256=${mac}`;
}

export function verify({ secret, signature, timestamp, rawBody, toleranceSec = 600, now = Date.now() / 1000 }) {
  if (!secret || !signature || !timestamp) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > toleranceSec) return false;
  const expected = Buffer.from(sign(secret, timestamp, rawBody));
  const got = Buffer.from(String(signature));
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}
