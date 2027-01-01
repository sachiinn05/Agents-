import { useEffect, useState } from 'react';
import { CalendarDays, FileText, Headset, LayoutDashboard, LogOut, Phone, Users } from 'lucide-react';
import Brand from './Brand.jsx';
import { api, hasToken, setToken } from './api.js';
import AuthForm from './AuthForm.jsx';
import Home from './Home.jsx';
import Editor from './Editor.jsx';
import Overview from './Overview.jsx';
import Calls from './Calls.jsx';
import Leads from './Leads.jsx';
import LeadPage from './LeadPage.jsx';
import Meetings from './Meetings.jsx';
import Blank from './Blank.jsx';

const NAV = [['overview', 'Overview', LayoutDashboard], ['leads', 'Leads', Users], ['calls', 'Calls', Phone], ['bookings', 'Bookings', CalendarDays], ['assistants', 'Assistants', Headset]];
const ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true };

// The address bar holds the page (#/leads/<id>), so refresh and the browser's back button work.
function readHash() {
  const [page, id, tab] = location.hash.replace(/^#\/?/, '').split('/');
  return NAV.some(([k]) => k === page) ? { page, id, tab } : { page: 'overview' };
}
const go = (...parts) => { location.hash = `/${parts.filter(Boolean).join('/')}`; };

export default function App() {
  const [signedIn, setSignedIn] = useState(hasToken());
  const [agents, setAgents] = useState([]);
  const [presets, setPresets] = useState({});
  const [live, setLive] = useState({ number: '', someoneLive: false, mineId: null });
  const [view, setView] = useState(readHash);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  async function load() {
    try {
      const [a, p, l] = await Promise.all([api('/agents'), api('/presets'), api('/live')]);
      setAgents(a); setPresets(p); setLive(l); setReady(true); setLoadError('');
    } catch (e) { if (e.status === 401) logout(); else setLoadError(e.message); }
  }
  function logout() { setToken(''); setSignedIn(false); setAgents([]); setReady(false); go(); }
  useEffect(() => { if (signedIn) load(); /* eslint-disable-next-line */ }, [signedIn]);
  useEffect(() => {
    const read = () => { setView(readHash()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  if (!signedIn) return <AuthForm onDone={() => setSignedIn(true)} />;

  // A new account has nothing to show yet, so it starts at creating an assistant.
  const page = view.page === 'overview' && ready && agents.length === 0 ? 'assistants' : view.page;
  const { id, tab } = view;
  const agent = page === 'assistants' && id ? agents.find((a) => a.id === id) : null;
  const home = () => go('assistants');

  return (
    <div className="shell">
      <header className="side">
        <button className="logo" onClick={() => go('overview')} aria-label="Alpha Software Voice Assistants, go to overview"><Brand /></button>
        <nav aria-label="Main">
          {NAV.map(([k, label, Icon]) => <a key={k} href={`#/${k}`} aria-current={page === k ? 'page' : undefined}><Icon {...ICON} />{label}</a>)}
        </nav>
        <div className="side-foot">
          <a href="/dubai-migration-workflow.html" target="_blank" rel="noopener"><FileText {...ICON} />Dubai migration</a>
          <button onClick={logout}><LogOut {...ICON} />Sign out</button>
        </div>
      </header>
      <main className="page">
        {loadError && <p className="err" role="alert">Could not load your data: {loadError}</p>}
        {!ready && !loadError && <p className="sub">Loading...</p>}
        {ready && page === 'overview' && <Overview live={live} agents={agents} go={go} />}
        {ready && page === 'leads' && (id ? <LeadPage key={id} id={id} followUp={live.followUp} onBack={() => go('leads')} /> : <Leads followUp={live.followUp} offsetMin={live.offsetMin} onLead={(x) => go('leads', x)} />)}
        {ready && page === 'calls' && <Calls />}
        {ready && page === 'bookings' && <Meetings followUp={live.followUp} offsetMin={live.offsetMin} onLead={(x) => go('leads', x)} />}
        {ready && page === 'assistants' && !id && (
          <Home agents={agents} live={live} onChanged={load} onNew={() => go('assistants', 'new')}
            onOpen={(x) => go('assistants', x)} onCalls={(x) => go('assistants', x, 'calls')} />
        )}
        {ready && page === 'assistants' && id === 'new' && (
          <Editor key="new" agent={null} presets={presets} live={live} onBack={home}
            onCreated={async (a) => { await load(); go('assistants', a.id, 'created'); }} />
        )}
        {ready && agent && tab === 'created' && (
          <div className="narrow">
            <div className="done">
              <h1>{agent.orgName} is ready</h1>
              <p>Your assistant <b>{agent.agentName}</b> is saved. Switch it on and callers who dial your number will speak with it.</p>
              <div className="actions">
                <button className="btn" onClick={async () => { try { await api(`/agents/${agent.id}/make-live`, { method: 'POST' }); await load(); go('assistants', agent.id); } catch (e) { setLoadError(e.message); } }}>Start answering calls</button>
                <button className="btn quiet" onClick={() => go('assistants', agent.id)}>Not now</button>
              </div>
            </div>
          </div>
        )}
        {ready && agent && tab !== 'created' && (
          <Editor key={agent.id} agent={agent} presets={presets} live={live} tab={tab === 'calls' ? 'calls' : 'details'}
            setTab={(t) => go('assistants', agent.id, t)}
            onBack={home} onSaved={load} onChanged={load}
            onDeleted={async () => { await load(); home(); }} />
        )}
        {ready && page === 'assistants' && id && id !== 'new' && !agent && (
          <Blank figure="nomatch" title="Assistant not found"><p>It may have been deleted.</p><button className="btn quiet" onClick={home}>All assistants</button></Blank>
        )}
      </main>
    </div>
  );
}
