import { useEffect, useMemo, useState } from 'react';
import { supabase } from './lib/supabase';

const starterEvents = [
  { id: 1, name: 'Demo City Marathon 2027', date: '2027-01-24', location: 'Yangon, Myanmar', status: 'Draft', categories: [{ name: 'Full Marathon', distance: '42', unit: 'KM', prefix: 'A', pattern: 'A[0-9]{4}' }, { name: 'Half Marathon', distance: '21', unit: 'KM', prefix: 'B', pattern: 'B[0-9]{4}' }] },
];

function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) { setSession(data.session); setAuthLoading(false); }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthLoading(false);
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [hasWorkspace, setHasWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceBusy, setWorkspaceBusy] = useState(false);

  useEffect(() => {
    if (!session) return;
    let active = true;
    async function loadWorkspace() {
      setWorkspaceLoading(true);
      setWorkspaceError('');
      const { data, error } = await supabase
        .from('organizer_members')
        .select('organizer_id')
        .eq('user_id', session.user.id)
        .limit(1)
        .maybeSingle();
      if (!active) return;
      if (error) {
        setWorkspaceError(error.message);
      } else {
        setHasWorkspace(Boolean(data));
      }
      setWorkspaceLoading(false);
    }
    loadWorkspace();
    return () => { active = false; };
  }, [session]);

  async function createWorkspace(event) {
    event.preventDefault();
    if (!workspaceName.trim()) return;
    setWorkspaceBusy(true);
    setWorkspaceError('');
    const { error } = await supabase.rpc('create_organizer', {
      organizer_name: workspaceName.trim()
    });
    if (error) {
      setWorkspaceError(error.message);
    } else {
      setHasWorkspace(true);
    }
    setWorkspaceBusy(false);
  }

  const [events, setEvents] = useState(starterEvents);
  const [activePage, setActivePage] = useState('Overview');
  const [showCreate, setShowCreate] = useState(false);
  const [eventName, setEventName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventLocation, setEventLocation] = useState('');
  const [categories, setCategories] = useState([{ name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' }]);
  const [notice, setNotice] = useState('');
  const [supabaseStatus, setSupabaseStatus] = useState({ state: 'checking', message: 'Checking Supabase connection…' });

  useEffect(() => {
    if (!session) {
      setSupabaseStatus({ state: 'checking', message: 'Sign in to check your organizer database access.' });
      return;
    }
    let active = true;
    async function checkSupabase() {
      setSupabaseStatus({ state: 'checking', message: 'Checking Supabase access for your signed-in account…' });
      try {
        const { error } = await supabase.from('events').select('id').limit(1);
        if (!active) return;
        if (error) {
          setSupabaseStatus({ state: 'warning', message: error.code === '42P01' ? 'Supabase is reachable, but the events table was not found. Check the SQL setup.' : 'You are signed in, but this account cannot access the events table yet. Please check its table permissions and RLS policy.' });
          return;
        }
        setSupabaseStatus({ state: 'connected', message: 'Supabase is connected. Your signed-in account can access the events table.' });
      } catch {
        if (!active) return;
        setSupabaseStatus({ state: 'error', message: 'Could not reach Supabase. Check the Project URL, Publishable Key, and internet connection.' });
      }
    }
    checkSupabase();
    return () => { active = false; };
  }, [session]);

  const totalCategories = useMemo(() => events.reduce((sum, event) => sum + event.categories.length, 0), [events]);

  function updateCategory(index, field, value) {
    setCategories(current => current.map((category, i) => i === index ? { ...category, [field]: value } : category));
  }

  function addCategory() {
    setCategories(current => [...current, { name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' }]);
  }

  function removeCategory(index) {
    setCategories(current => current.filter((_, i) => i !== index));
  }

  function createEvent(event) {
    event.preventDefault();
    if (!eventName.trim()) return;
    const cleanCategories = categories.filter(category => category.name.trim());
    setEvents(current => [...current, { id: Date.now(), name: eventName.trim(), date: eventDate, location: eventLocation.trim(), status: 'Draft', categories: cleanCategories }]);
    setEventName('');
    setEventDate('');
    setEventLocation('');
    setCategories([{ name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' }]);
    setShowCreate(false);
    setActivePage('Events');
    setNotice('Event created in this browser preview. Connect Supabase to save it permanently.');
  }

  if (authLoading) return <AuthMessage text="Checking your organizer session…" />;
  if (!session) return <AuthScreen />;
  if (workspaceLoading) return <AuthMessage text="Checking your organizer workspace…" />;
  if (!hasWorkspace) return <WorkspaceSetup
    name={workspaceName}
    setName={setWorkspaceName}
    busy={workspaceBusy}
    error={workspaceError}
    onSubmit={createWorkspace}
    email={session.user.email}
  />;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview"><span className="brand-mark">B</span><span>BIB Photo Finder<small>ORGANIZER WORKSPACE</small></span></a>
        <div className="side-label">WORKSPACE</div>
        {['Overview', 'Events', 'Photo Imports', 'BIB Review', 'Settings'].map(item => (
          <button key={item} className={activePage === item ? 'side-link active' : 'side-link'} onClick={() => { setActivePage(item); setNotice(''); }}>
            <span className="side-icon">{({ Overview: '▦', Events: '◇', 'Photo Imports': '⇧', 'BIB Review': '⌕', Settings: '⚙' })[item]}</span>{item}
            {item === 'BIB Review' && <span className="side-soon">SOON</span>}
          </button>
        ))}
        <div className="sidebar-bottom"><div className="workspace-avatar">O</div><div><strong>Organizer workspace</strong><small>Local preview · Not connected</small></div></div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div><span className="breadcrumb">Workspace</span><span className="crumb-sep">/</span><strong>{activePage}</strong></div><div className="top-actions"><span className="signed-in-email">{session.user.email}</span><button className="signout-btn" onClick={async () => { await supabase.auth.signOut(); }}>Sign out</button><a href="https://github.com/swalsoneserviceweb-lab/bib-photo-finder" target="_blank" rel="noreferrer" className="top-github">GitHub ↗</a></div></header>

        <div className="page-content">
          {notice && <div className="notice"><span>✓</span>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
          <div role="status" style={{ marginBottom: 20, padding: "13px 16px", borderRadius: 12, border: "1px solid #dce4e8", background: "#fff", color: "#26343b", fontSize: 15, lineHeight: 1.6 }}>
            <strong style={{ marginRight: 8 }}>{supabaseStatus.state === "checking" ? "Checking" : supabaseStatus.state === "connected" ? "Supabase reachable" : supabaseStatus.state === "warning" ? "Supabase access check" : "Supabase connection issue"}</strong>
            {supabaseStatus.message}
          </div>

          {activePage === 'Overview' && <>
            <div className="page-heading"><div><div className="eyebrow">YOUR RACE PHOTO CONTROL CENTER</div><h1>Good day, Organizer.</h1><p>Manage your race events, photo imports, and bib recognition workflow.</p></div><button className="primary-btn" onClick={() => setShowCreate(true)}>＋ Create Event</button></div>
            <div className="stats-grid">
              <div className="stat-card"><span className="stat-icon lime">◇</span><span className="stat-label">TOTAL EVENTS</span><strong>{events.length}</strong><small>In this workspace</small></div>
              <div className="stat-card"><span className="stat-icon blue">▧</span><span className="stat-label">RACE CATEGORIES</span><strong>{totalCategories}</strong><small>Organizer-defined</small></div>
              <div className="stat-card"><span className="stat-icon purple">▤</span><span className="stat-label">PHOTOS IMPORTED</span><strong>—</strong><small>Drive import not connected</small></div>
              <div className="stat-card"><span className="stat-icon orange">⌕</span><span className="stat-label">BIBS TO REVIEW</span><strong>—</strong><small>Recognition not connected</small></div>
            </div>
            <section className="panel">
              <div className="panel-heading"><div><h2>Recent events</h2><p>Your events and their current setup status.</p></div><button className="text-btn" onClick={() => setActivePage('Events')}>View all events →</button></div>
              <EventTable events={events.slice(0, 4)} />
            </section>
            <section className="next-step"><div className="next-icon">✦</div><div><strong>Next up: Connect your storage</strong><p>Configure Supabase and Cloudflare R2 after the event setup flow is ready.</p></div><span className="status-pill">PLANNED</span></section>
          </>}

          {activePage === 'Events' && <>
            <div className="page-heading"><div><div className="eyebrow">EVENT MANAGEMENT</div><h1>Your events</h1><p>Create events and define the bib rules that match each race.</p></div><button className="primary-btn" onClick={() => setShowCreate(true)}>＋ Create Event</button></div>
            <section className="panel"><div className="panel-heading"><div><h2>All events</h2><p>{events.length} event(s) in this browser preview.</p></div></div><EventTable events={events} /></section>
          </>}

          {activePage === 'Photo Imports' && <Placeholder icon="⇧" title="Photo imports" text="Google Drive intake and Cloudflare R2 import will be added in the next development phase." />}
          {activePage === 'BIB Review' && <Placeholder icon="⌕" title="BIB recognition review" text="Detected bibs, confidence scores, and manual corrections will appear here after the recognition worker is connected." />}
          {activePage === 'Settings' && <Placeholder icon="⚙" title="Workspace settings" text="Supabase, Cloudflare R2, and Google Drive credentials will be configured securely here. Secret keys will never be stored in frontend code." />}
        </div>
      </main>

      {showCreate && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowCreate(false); }}>
        <form className="modal" onSubmit={createEvent}>
          <div className="modal-head"><div><div className="eyebrow">EVENT SETUP</div><h2>Create a new event</h2><p>Start with event details, then define any race categories you need.</p></div><button type="button" className="close-btn" onClick={() => setShowCreate(false)}>×</button></div>
          <div className="form-grid">
            <label className="field full">Event name<input required value={eventName} onChange={e => setEventName(e.target.value)} placeholder="e.g. City Night Run 2027" /></label>
            <label className="field">Event date<input type="date" value={eventDate} onChange={e => setEventDate(e.target.value)} /></label>
            <label className="field">Location<input value={eventLocation} onChange={e => setEventLocation(e.target.value)} placeholder="City, Country" /></label>
          </div>
          <div className="category-head"><div><h3>Race categories & BIB rules</h3><p>Optional now. You can add any distance, unit, prefix, and pattern.</p></div><button type="button" className="outline-btn" onClick={addCategory}>＋ Add category</button></div>
          <div className="category-list">{categories.map((category, index) => <div className="category-row" key={index}>
            <label className="field">Category name<input value={category.name} onChange={e => updateCategory(index, 'name', e.target.value)} placeholder="e.g. Open Run" /></label>
            <label className="field">Distance<input value={category.distance} onChange={e => updateCategory(index, 'distance', e.target.value)} placeholder="e.g. 5" /></label>
            <label className="field">Unit<select value={category.unit} onChange={e => updateCategory(index, 'unit', e.target.value)}><option>KM</option><option>Mile</option><option>Other</option></select></label>
            <label className="field">Prefix<select value={category.prefix} onChange={e => updateCategory(index, 'prefix', e.target.value)}>{'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => <option key={letter}>{letter}</option>)}</select></label>
            <label className="field pattern-field">BIB pattern<input value={category.pattern} onChange={e => updateCategory(index, 'pattern', e.target.value)} placeholder="e.g. A[0-9]{4}" /></label>
            <button type="button" className="remove-btn" onClick={() => removeCategory(index)} aria-label="Remove category" title="Remove category">×</button>
          </div>)}</div>
          <div className="modal-foot"><span>Saved locally for preview only</span><button type="button" className="cancel-btn" onClick={() => setShowCreate(false)}>Cancel</button><button className="primary-btn" type="submit">Create Event →</button></div>
        </form>
      </div>}
    </div>
  );
}

function WorkspaceSetup({ name, setName, busy, error, onSubmit, email }) {
  return (
    <div className="auth-screen"><form className="auth-card" onSubmit={onSubmit}>
      <div className="brand-mark auth-mark">B</div><div className="eyebrow">FIRST-TIME SETUP</div>
      <h1>Create your organizer workspace</h1>
      <p className="auth-intro">Your account is signed in as {email}. Give your organization a name to create its private workspace.</p>
      <label className="field">Organizer / organization name<input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. City Run Organizer" /></label>
      {error && <div className="auth-error" role="alert">Workspace setup failed: {error}</div>}
      <button className="primary-btn auth-submit" type="submit" disabled={busy}>{busy ? 'Creating workspace…' : 'Create workspace →'}</button>
      <small className="auth-footnote">Your workspace is private to its authorized organizer members.</small>
    </form></div>
  );
}
function AuthMessage({ text }) {
  return <div className="auth-screen"><div className="auth-card"><div className="brand-mark auth-mark">B</div><h1>BIB Photo Finder</h1><p>{text}</p></div></div>;
}

function AuthScreen() {
  const [mode, setMode] = useState('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setBusy(true); setMessage(''); setError('');
    try {
      if (mode === 'signup') {
        const { data, error: authError } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { organizer_name: name.trim() } } });
        if (authError) throw authError;
        setMessage(data.session ? 'Account created. Your organizer workspace setup is next.' : 'Account request received. Check your email and confirm your address, then return here to sign in.');
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
      }
    } catch (err) { setError(err.message || 'Authentication failed. Please try again.'); }
    finally { setBusy(false); }
  }
  return (
    <div className="auth-screen"><form className="auth-card" onSubmit={submit}>
      <div className="brand-mark auth-mark">B</div><div className="eyebrow">ORGANIZER WORKSPACE</div>
      <h1>{mode === 'signup' ? 'Create your account' : 'Welcome back'}</h1>
      <p className="auth-intro">Sign in to manage your race events and BIB photo workflow.</p>
      <div className="auth-tabs">
        <button type="button" className={mode === 'signup' ? 'auth-tab active' : 'auth-tab'} onClick={() => { setMode('signup'); setMessage(''); setError(''); }}>Create account</button>
        <button type="button" className={mode === 'signin' ? 'auth-tab active' : 'auth-tab'} onClick={() => { setMode('signin'); setMessage(''); setError(''); }}>Sign in</button>
      </div>
      {mode === 'signup' && <label className="field">Organizer / organization name<input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. City Run Organizer" /></label>}
      <label className="field">Email address<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></label>
      <label className="field">Password<input required type="password" minLength={6} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 6 characters" /></label>
      {error && <div className="auth-error" role="alert">{error}</div>}
      {message && <div className="auth-message" role="status">{message}</div>}
      <button className="primary-btn auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'} →</button>
      <small className="auth-footnote">Your account is stored in your own Supabase project. Never share your password with anyone.</small>
    </form></div>
  );
}
function EventTable({ events }) {
  if (!events.length) return <div className="empty-state">No events yet. Create your first event to get started.</div>;
  return <div className="table-wrap"><table className="events-table"><thead><tr><th>EVENT</th><th>DATE</th><th>LOCATION</th><th>CATEGORIES</th><th>STATUS</th></tr></thead><tbody>{events.map(event => <tr key={event.id}><td><strong>{event.name}</strong><small>Event #{String(event.id).slice(-5)}</small></td><td>{event.date || 'Not set'}</td><td>{event.location || 'Not set'}</td><td>{event.categories.length}</td><td><span className="draft-pill">{event.status}</span></td></tr>)}</tbody></table></div>;
}

function Placeholder({ icon, title, text }) {
  return <section className="placeholder-panel"><div className="placeholder-icon">{icon}</div><div className="eyebrow">COMING IN A FUTURE PHASE</div><h1>{title}</h1><p>{text}</p></section>;
}

export default App;
