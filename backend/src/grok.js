// Drafts agent instructions from a short description. Uses Grok's OpenAI-compatible chat API.
export function createGrokClient({ apiKey, model = 'grok-4.7', fetchImpl = fetch }) {
  return {
    configured: Boolean(apiKey),
    async draftInstructions({ orgName, type, description }) {
      if (!apiKey) throw Object.assign(new Error('GROK_API_KEY is not configured'), { status: 503 });
      const res = await fetchImpl('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You write instructions for a phone voice assistant. Output plain text only: short bullet-style lines covering what to help with, what to refuse, and tone. Max 12 lines. Never mention any AI vendor or technology.' },
            { role: 'user', content: `Organisation: ${orgName}\nType: ${type}\nOwner's description: ${description}` },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error('Could not draft instructions right now'), { status: 502 });
      return String(data.choices?.[0]?.message?.content ?? '').trim();
    },
    async summarize(transcript) {
      if (!apiKey) throw Object.assign(new Error('GROK_API_KEY is not configured'), { status: 503 });
      const convo = transcript.map((t) => `${t.role === 'agent' ? 'Agent' : 'Caller'}: ${t.text}`).join('\n').slice(0, 12000);
      const res = await fetchImpl('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'Summarise this phone call in 2 to 4 plain sentences: who called, what they wanted, and any follow-up needed. Plain text only.' },
            { role: 'user', content: convo },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error('Could not summarise right now'), { status: 502 });
      return String(data.choices?.[0]?.message?.content ?? '').trim();
    },
  };
}
