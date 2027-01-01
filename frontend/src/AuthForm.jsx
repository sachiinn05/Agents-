import { useState } from 'react';
import { api, setToken } from './api.js';
import Brand from './Brand.jsx';

export default function AuthForm({ onDone }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const signup = mode === 'signup';

  async function submit(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try { const r = await api(`/auth/${mode}`, { method: 'POST', body: f }); setToken(r.token); onDone(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <main className="auth">
      <div className="scene">
        <Brand />
        <div className="scene-text">
          <p className="scene-title">It answers the call and books the meeting</p>
          <p>Every caller is saved as a lead, with the recording and transcript ready for your team</p>
        </div>
      </div>
      <div className="auth-form">
      <h1>{signup ? 'Create an account' : 'Sign in'}</h1>
      <p className="sub">{signup ? 'Set up a phone assistant for your school, clinic or business' : 'Manage your phone assistants'}</p>
      <form onSubmit={submit}>
        {signup && <label className="field"><span className="lbl">Your name</span><input value={f.name} onChange={set('name')} autoComplete="name" required /></label>}
        <label className="field"><span className="lbl">Email</span><input type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></label>
        <label className="field"><span className="lbl">Password</span>
          <input type="password" value={f.password} onChange={set('password')} minLength={8} autoComplete={signup ? 'new-password' : 'current-password'} required />
          {signup && <small>Use at least 8 characters</small>}
        </label>
        {error && <p className="err" role="alert">{error}</p>}
        <button className="btn full" type="submit" disabled={busy}>{busy ? 'Please wait...' : signup ? 'Create account' : 'Sign in'}</button>
      </form>
      <p className="swap">{signup ? 'Already have an account? ' : 'New here? '}
        <button type="button" className="link" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(''); }}>{signup ? 'Sign in' : 'Create an account'}</button>
      </p>
      </div>
    </main>
  );
}
