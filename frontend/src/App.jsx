import { useEffect, useState } from 'react';
import { api, hasToken, setToken } from './api.js';
import AuthForm from './AuthForm.jsx';
import Home from './Home.jsx';
import Editor from './Editor.jsx';
import Leads from './Leads.jsx';
import Meetings from './Meetings.jsx';
import { api as call } from './api.js';

export default function App() {
  const [signedIn, setSignedIn] = useState(hasToken());
  const [agents, setAgents] = useState([]);
  const [presets, setPresets] = useState({});
  const [live, setLive] = useState({ number: '', someoneLive: false, mineId: null });
  const [view, setView] = useState({ page: 'home' }); // home | new | edit
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  async function load() {
    try {
      const [a, p, l] = await Promise.all([api('/agents'), api('/presets'), api('/live')]);
      setAgents(a); setPresets(p); setLive(l); setReady(true); setLoadError('');
    } catch (e) { if (e.status === 401) logout(); else setLoadError(e.message); }
  }
  function logout() { setToken(''); setSignedIn(false); setAgents([]); setReady(false); setView({ page: 'home' }); }
  useEffect(() => { if (signedIn) load(); /* eslint-disable-next-line */ }, [signedIn]);

  if (!signedIn) return <AuthForm onDone={() => setSignedIn(true)} />;

  const agent = view.page === 'edit' ? agents.find((a) => a.id === view.id) : null;
  const agent0 = view.page === 'created' ? agents.find((a) => a.id === view.id) : null;
  const home = () => setView({ page: 'home' });

  return (
    <>
      <header className="top">
        <button className="logo" onClick={home}>Voice Assistants</button>
        <span className="nav">
          <button className="link" onClick={() => setView({ page: 'leads' })}>Leads</button>
          <button className="link" onClick={() => setView({ page: 'meetings' })}>Meetings</button>
          <a className="link" href="/dubai-migration-workflow.html" target="_blank" rel="noopener">Dubai migration</a>
          <button className="link" onClick={logout}>Sign out</button>
        </span>
      </header>
      <main className="page">
        {loadError && <p className="err" role="alert">Could not load your data: {loadError}</p>}
        {!ready && !loadError && <p className="sub">Loading...</p>}
        {ready && view.page === 'home' && (
          <Home agents={agents} live={live} onChanged={load}
            onNew={() => setView({ page: 'new' })}
            onOpen={(id) => setView({ page: 'edit', id, tab: 'details' })}
            onCalls={(id) => setView({ page: 'edit', id, tab: 'calls' })} />
        )}
        {ready && view.page === 'leads' && <Leads />}
        {ready && view.page === 'meetings' && <Meetings />}
        {ready && view.page === 'new' && (
          <Editor key="new" agent={null} presets={presets} live={live} onBack={home}
            onCreated={async (a) => { await load(); setView({ page: 'created', id: a.id }); }} />
        )}
        {ready && view.page === 'created' && agent0 && (
          <div className="narrow">
            <div className="done">
              <h1>{agent0.orgName} is ready</h1>
              <p>Your assistant <b>{agent0.agentName}</b> is saved. Switch it on and callers who dial your number will speak with it.</p>
              <div className="actions">
                <button className="btn" onClick={async () => { await call(`/agents/${agent0.id}/make-live`, { method: 'POST' }); await load(); setView({ page: 'edit', id: agent0.id, tab: 'details' }); }}>Start answering calls</button>
                <button className="btn quiet" onClick={() => setView({ page: 'edit', id: agent0.id, tab: 'details' })}>Not now</button>
              </div>
            </div>
          </div>
        )}
        {ready && view.page === 'edit' && agent && (
          <Editor key={agent.id} agent={agent} presets={presets} live={live} tab={view.tab}
            setTab={(tab) => setView({ ...view, tab })}
            onBack={home} onSaved={load} onChanged={load}
            onDeleted={async () => { await load(); home(); }} />
        )}
      </main>
    </>
  );
}
