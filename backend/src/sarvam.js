// Only used by scripts/setup-webhook.js: creates one signed webhook target on the voice platform.
const SCHEDULING = 'https://apps.sarvam.ai/api/scheduling/v1';

export function createSarvamClient({ apiKey, orgId, workspaceId, defaultAppId = '', fetchImpl = fetch }) {
  return {
    defaultAppId, // used for calls saved before we stored each call's app id
    configured: Boolean(apiKey && orgId && workspaceId),
    // Call recording as a WAV stream. Returns the raw fetch Response (404 if the call has no recording).
    fetchRecording({ appId, interactionId }) {
      const url = `https://apps.sarvam.ai/api/analytics/v1/${orgId}/${workspaceId}/${encodeURIComponent(appId)}/recordings/${encodeURIComponent(interactionId)}`;
      return fetchImpl(url, { headers: { 'X-API-Key': apiKey } });
    },
    // Rings one person now. Returns { attempt_id }; the result is posted to webhook.url when the call ends.
    async placeCall({ appId, appVersion, connectionId, from, to, variables, webhook }) {
      const res = await fetchImpl(`https://apps.sarvam.ai/api/outbounds/v1/orgs/${orgId}/workspaces/${workspaceId}/outbounds`, {
        method: 'POST',
        headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_config: { app_id: appId, app_version: appVersion, connection_config: { connection_id: connectionId, agent_phone_number: from }, agent_variables: variables },
          user_config: { user_phone_number: to },
          webhook_config: webhook,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data?.error?.message || (data?.detail && JSON.stringify(data.detail)) || `Voice platform error (${res.status})`), { status: res.status });
      return data;
    },
    async createWebhookConfig(name, url) {
      if (!apiKey || !orgId || !workspaceId) throw new Error('Set SARVAM_API_KEY, SARVAM_ORG_ID and SARVAM_WORKSPACE_ID in .env');
      const res = await fetchImpl(`${SCHEDULING}/orgs/${orgId}/workspaces/${workspaceId}/webhooks`, {
        method: 'POST',
        headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Voice platform error (${res.status})`);
      return data;
    },
  };
}
