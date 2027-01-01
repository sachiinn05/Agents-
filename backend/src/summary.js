// Call summary: asks the LLM when configured, otherwise builds a plain one from the transcript.
export function basicSummary(transcript = []) {
  const caller = transcript.filter((t) => t.role !== 'agent' && t.text?.trim()).map((t) => t.text.trim());
  if (!caller.length) return transcript.length ? 'The caller did not say anything we could record.' : '';
  const first = caller[0].length > 200 ? caller[0].slice(0, 200) + '...' : caller[0];
  return `Caller said: "${first}" (${caller.length} caller ${caller.length === 1 ? 'message' : 'messages'}, ${transcript.length} lines in total).`;
}

export async function summarizeCall(grok, transcript = []) {
  if (!transcript.length) return '';
  if (grok?.configured && grok.summarize) {
    try { const s = await grok.summarize(transcript); if (s) return s; } catch { /* fall back below */ }
  }
  return basicSummary(transcript);
}

// ---- Caller details (name, email, reason) pulled from what the caller said ------------------
const STOP = new Set(['calling', 'looking', 'from', 'here', 'interested', 'not', 'a', 'an', 'the', 'just', 'trying', 'want', 'wanting', 'having', 'also', 'ok', 'okay', 'sure', 'fine', 'good', 'great', 'thanks', 'thank', 'yes', 'no']);
const titleCase = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export function extractEmail(text = '') {
  const plain = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
  if (plain) return plain[0].toLowerCase();
  // Spoken form: "john dot smith at gmail dot com"
  const spoken = text.toLowerCase().match(/([a-z0-9]+(?:\s+(?:dot|underscore|dash)\s+[a-z0-9]+)*)\s+(?:at the rate(?: of)?|at)\s+([a-z0-9]+(?:\s+dot\s+[a-z0-9]+)+)/);
  if (!spoken) return '';
  const fix = (p) => p.replace(/\s+dot\s+/g, '.').replace(/\s+underscore\s+/g, '_').replace(/\s+dash\s+/g, '-').replace(/\s+/g, '');
  return `${fix(spoken[1])}@${fix(spoken[2])}`;
}

export function extractName(text = '') {
  const m = text.match(/(?:\bmy name is|\bmy name's|\bthis is|\bi am|\bi'm|\bname is)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)/i);
  if (!m) return '';
  const words = m[1].split(/\s+/).filter((w, i) => i === 0 || !STOP.has(w.toLowerCase()));
  if (!words.length || STOP.has(words[0].toLowerCase())) return '';
  return titleCase(words.slice(0, 2).join(' '));
}

export function extractReason(transcript = []) {
  const lines = transcript.filter((t) => t.role !== 'agent' && t.text?.trim()).map((t) => t.text.trim());
  // Prefer an explicit "I want / I need / calling about / looking for" sentence; otherwise the longest early line.
  const hit = lines.find((l) => /\b(want|need|calling (?:about|for|regarding)|looking for|interested in|enquir|inquir|book|appointment|admission|price|cost|how much|help)\b/i.test(l));
  const pick = hit ?? [...lines.slice(0, 3)].sort((a, b) => b.length - a.length)[0] ?? '';
  return pick.length > 300 ? `${pick.slice(0, 300)}...` : pick;
}

export function extractDetails(transcript = []) {
  const said = transcript.filter((t) => t.role !== 'agent').map((t) => t.text ?? '').join('\n');
  return { name: extractName(said), email: extractEmail(said), reason: extractReason(transcript) };
}
