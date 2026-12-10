import { useEffect, useMemo, useState } from 'react';
import { supabase } from './lib/supabase';

function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [publicSlug, setPublicSlug] = useState(() => window.location.hash.startsWith('#event/') ? decodeURIComponent(window.location.hash.slice(7)) : '');
  useEffect(() => {
    const syncPublicRoute = () => setPublicSlug(window.location.hash.startsWith('#event/') ? decodeURIComponent(window.location.hash.slice(7)) : '');
    window.addEventListener('hashchange', syncPublicRoute);
    return () => window.removeEventListener('hashchange', syncPublicRoute);
  }, []);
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

  const [events, setEvents] = useState([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventBusy, setEventBusy] = useState(false);
  const [activePage, setActivePage] = useState('Overview');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [eventDetailsBusy, setEventDetailsBusy] = useState(false);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [newDetailCategory, setNewDetailCategory] = useState({ name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' });
  const [eventName, setEventName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventLocation, setEventLocation] = useState('');
  const [categories, setCategories] = useState([{ name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' }]);
  const [notice, setNotice] = useState('');
  const [eventNotice, setEventNotice] = useState('');
  const [publicLinkCopied, setPublicLinkCopied] = useState(false);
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

  useEffect(() => {
    if (!session || !hasWorkspace) return;
    let active = true;
    async function loadEvents() {
      setEventsLoading(true);
      const { data, error } = await supabase
        .from('events')
        .select('id, name, slug, event_date, location, is_published, event_categories(id, name, distance, unit, bib_prefix, bib_pattern)')
        .order('created_at', { ascending: false });
      if (!active) return;
      if (error) {
        setNotice('Could not load events: ' + error.message);
      } else {
        setEvents((data || []).map(row => ({
          id: row.id, slug: row.slug, name: row.name, date: row.event_date || '', location: row.location || '',
          status: row.is_published ? 'Published' : 'Draft',
          categories: (row.event_categories || []).map(category => ({
            id: category.id, name: category.name, distance: category.distance || '',
            unit: category.unit || 'KM', prefix: category.bib_prefix || 'A', pattern: category.bib_pattern || ''
          }))
        })));
      }
      setEventsLoading(false);
    }
    loadEvents();
    return () => { active = false; };
  }, [session, hasWorkspace]);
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

  async function createEvent(event) {
    event.preventDefault();
    if (!eventName.trim() || eventBusy) return;
    setEventBusy(true);
    setNotice('');
    const { data: membership, error: membershipError } = await supabase
      .from('organizer_members').select('organizer_id')
      .eq('user_id', session.user.id).limit(1).maybeSingle();
    if (membershipError || !membership) {
      setNotice('Could not find your organizer workspace membership: ' + (membershipError?.message || 'No membership found.'));
      setEventBusy(false); return;
    }
    const baseSlug = eventName.trim().toLowerCase().normalize('NFKD')
      .replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'race-event';
    const slug = baseSlug + '-' + Date.now().toString(36);
    const { data: createdEvent, error: eventError } = await supabase.from('events').insert({
      organizer_id: membership.organizer_id, name: eventName.trim(), slug,
      event_date: eventDate || null, location: eventLocation.trim() || null, is_published: false
    }).select('id').single();
    if (eventError || !createdEvent) {
      setNotice('Event could not be saved: ' + (eventError?.message || 'No event record was returned.'));
      setEventBusy(false); return;
    }
    const cleanCategories = categories.filter(category => category.name.trim());
    let categoryNotice = 'Event saved to Supabase successfully.';
    if (cleanCategories.length) {
      const rows = cleanCategories.map(category => ({
        event_id: createdEvent.id, name: category.name.trim(), distance: category.distance.trim() || null,
        unit: category.unit, bib_prefix: category.prefix, bib_pattern: category.pattern.trim() || null
      }));
      const { error: categoryError } = await supabase.from('event_categories').insert(rows);
      categoryNotice = categoryError
        ? 'Event was saved, but its categories could not be saved: ' + categoryError.message
        : 'Event and race categories saved to Supabase successfully.';
    }
    const { data: savedCategories } = await supabase.from('event_categories')
      .select('id, name, distance, unit, bib_prefix, bib_pattern').eq('event_id', createdEvent.id);
    setEvents(current => [{
      id: createdEvent.id, slug, name: eventName.trim(), date: eventDate, location: eventLocation.trim(),
      status: 'Draft', categories: (savedCategories || []).map(category => ({
        id: category.id, name: category.name, distance: category.distance || '', unit: category.unit || 'KM',
        prefix: category.bib_prefix || 'A', pattern: category.bib_pattern || ''
      }))
    }, ...current]);
    setEventName(''); setEventDate(''); setEventLocation('');
    setCategories([{ name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' }]);
    setShowCreate(false); setActivePage('Events'); setNotice(categoryNotice); setEventBusy(false);
  }

  function updateSelectedEventField(field, value) {
    setSelectedEvent(current => current ? { ...current, [field]: value } : current);
  }

  async function toggleSelectedEventPublish() {
    if (!selectedEvent || eventDetailsBusy) return;
    const nextPublished = selectedEvent.status !== 'Published';
    setEventDetailsBusy(true);
    setEventNotice('');
    const { error } = await supabase.from('events')
      .update({ is_published: nextPublished })
      .eq('id', selectedEvent.id);
    if (error) {
      setEventNotice('Event status could not be updated: ' + error.message);
    } else {
      const updated = { ...selectedEvent, status: nextPublished ? 'Published' : 'Draft' };
      setSelectedEvent(updated);
      setEvents(current => current.map(item => item.id === updated.id ? updated : item));
      setEventNotice(nextPublished
        ? '✓ Event published successfully. It is now marked Public.'
        : '✓ Event changed to Draft successfully. It is no longer marked Public.');
    }
    setEventDetailsBusy(false);
  }

  async function saveSelectedEvent() {
    if (!selectedEvent || !selectedEvent.name.trim() || eventDetailsBusy) return;
    setEventDetailsBusy(true);
    setEventNotice('');
    const { error } = await supabase.from('events').update({
      name: selectedEvent.name.trim(),
      event_date: selectedEvent.date || null,
      location: selectedEvent.location.trim() || null
    }).eq('id', selectedEvent.id);
    if (error) {
      setEventNotice('Event could not be updated: ' + error.message);
    } else {
      const saved = { ...selectedEvent, name: selectedEvent.name.trim(), location: selectedEvent.location.trim() };
      setSelectedEvent(saved);
      setEvents(current => current.map(item => item.id === saved.id ? saved : item));
      setEventNotice('✓ Event details updated successfully.');
    }
    setEventDetailsBusy(false);
  }

  async function deleteSelectedEvent() {
    if (!selectedEvent || eventDetailsBusy) return;
    const confirmed = window.confirm(
      'Delete the event "' + selectedEvent.name + '" and all of its race categories? This cannot be undone.'
    );
    if (!confirmed) return;
    setEventDetailsBusy(true);
    setNotice('');
    const { error: categoryError } = await supabase
      .from('event_categories').delete().eq('event_id', selectedEvent.id);
    if (categoryError) {
      setNotice('Event categories could not be removed. The event was not deleted: ' + categoryError.message);
      setEventDetailsBusy(false);
      return;
    }
    const { error: eventError } = await supabase.from('events').delete().eq('id', selectedEvent.id);
    if (eventError) {
      setNotice('Categories were removed, but the event could not be deleted: ' + eventError.message);
      setEventDetailsBusy(false);
      return;
    }
    setEvents(current => current.filter(item => item.id !== selectedEvent.id));
    setSelectedEvent(null);
    setNotice('Event and its race categories deleted successfully.');
    setEventDetailsBusy(false);
  }

  function updateSelectedCategoryField(categoryId, field, value) {
    setSelectedEvent(current => current ? ({
      ...current,
      categories: current.categories.map(category => category.id === categoryId ? { ...category, [field]: value } : category)
    }) : current);
  }

  async function saveSelectedCategory(category) {
    if (!category.name.trim() || categoryBusy) return;
    setCategoryBusy(true); setNotice('');
    const { error } = await supabase.from('event_categories').update({
      name: category.name.trim(), distance: String(category.distance || '').trim() || null,
      unit: category.unit, bib_prefix: category.prefix, bib_pattern: String(category.pattern || '').trim() || null
    }).eq('id', category.id);
    if (error) setNotice('Category could not be updated: ' + error.message);
    else {
      setNotice('Race category updated successfully.');
      setEvents(current => current.map(event => event.id === selectedEvent.id ? { ...event, categories: selectedEvent.categories } : event));
    }
    setCategoryBusy(false);
  }

  async function addSelectedCategory(event) {
    event.preventDefault();
    if (!selectedEvent || !newDetailCategory.name.trim() || categoryBusy) return;
    setCategoryBusy(true); setNotice('');
    const { data, error } = await supabase.from('event_categories').insert({
      event_id: selectedEvent.id, name: newDetailCategory.name.trim(),
      distance: String(newDetailCategory.distance || '').trim() || null,
      unit: newDetailCategory.unit, bib_prefix: newDetailCategory.prefix,
      bib_pattern: newDetailCategory.pattern.trim() || null
    }).select('id, name, distance, unit, bib_prefix, bib_pattern').single();
    if (error) setNotice('Category could not be added: ' + error.message);
    else {
      const category = { id: data.id, name: data.name, distance: data.distance || '', unit: data.unit || 'KM', prefix: data.bib_prefix || 'A', pattern: data.bib_pattern || '' };
      setSelectedEvent(current => ({ ...current, categories: [...current.categories, category] }));
      setEvents(current => current.map(item => item.id === selectedEvent.id ? { ...item, categories: [...item.categories, category] } : item));
      setNewDetailCategory({ name: '', distance: '', unit: 'KM', prefix: 'A', pattern: '' });
      setNotice('Race category added successfully.');
    }
    setCategoryBusy(false);
  }

  async function deleteSelectedCategory(category) {
    if (!selectedEvent || categoryBusy) return;
    if (!window.confirm('Delete the "' + category.name + '" category? This cannot be undone.')) return;
    setCategoryBusy(true); setNotice('');
    const { error } = await supabase.from('event_categories').delete().eq('id', category.id);
    if (error) setNotice('Category could not be deleted: ' + error.message);
    else {
      setSelectedEvent(current => ({ ...current, categories: current.categories.filter(item => item.id !== category.id) }));
      setEvents(current => current.map(item => item.id === selectedEvent.id ? { ...item, categories: item.categories.filter(item => item.id !== category.id) } : item));
      setNotice('Race category deleted successfully.');
    }
    setCategoryBusy(false);
  }

  if (publicSlug) return <PublicEventPage slug={publicSlug} />;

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
              {eventsLoading ? <div className="empty-state">Loading events from Supabase…</div> : <EventTable events={events.slice(0, 4)} onSelect={setSelectedEvent} />}
            </section>
            <section className="next-step"><div className="next-icon">✦</div><div><strong>Next up: Connect your storage</strong><p>Configure Supabase and Cloudflare R2 after the event setup flow is ready.</p></div><span className="status-pill">PLANNED</span></section>
          </>}

          {activePage === 'Events' && <>
            <div className="page-heading"><div><div className="eyebrow">EVENT MANAGEMENT</div><h1>Your events</h1><p>Create events and define the bib rules that match each race.</p></div><button className="primary-btn" onClick={() => setShowCreate(true)}>＋ Create Event</button></div>
            <section className="panel"><div className="panel-heading"><div><h2>All events</h2><p>{events.length} event(s) in this organizer workspace.</p></div></div>{eventsLoading ? <div className="empty-state">Loading events from Supabase…</div> : <EventTable events={events} onSelect={setSelectedEvent} />}</section>
          </>}

          {activePage === 'Photo Imports' && <PhotoImportsPage events={events} />}
          {activePage === 'BIB Review' && <Placeholder icon="⌕" title="BIB recognition review" text="Detected bibs, confidence scores, and manual corrections will appear here after the recognition worker is connected." />}
          {activePage === 'Settings' && <Placeholder icon="⚙" title="Workspace settings" text="Supabase, Cloudflare R2, and Google Drive credentials will be configured securely here. Secret keys will never be stored in frontend code." />}
        </div>
      </main>

      {selectedEvent && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedEvent(null); }}>
        <section className="modal">
          <div className="modal-head"><div><div className="eyebrow">EVENT DETAILS</div><h2>{selectedEvent.name}</h2><p>Review the event setup and organizer-defined BIB rules.</p></div><button type="button" className="close-btn" onClick={() => setSelectedEvent(null)}>×</button></div>
          {eventNotice && <div className="notice modal-notice" role="status">{eventNotice}<button type="button" onClick={() => setEventNotice('')} aria-label="Dismiss">×</button></div>}
          {selectedEvent.status === 'Published' && selectedEvent.slug && <div className="public-share-panel">
            <div><strong>Public event page</strong><p>Share this link with runners and visitors.</p><a href={window.location.href.split('#')[0] + '#event/' + encodeURIComponent(selectedEvent.slug)} target="_blank" rel="noreferrer">{window.location.href.split('#')[0] + '#event/' + encodeURIComponent(selectedEvent.slug)}</a></div>
            <button type="button" className="outline-btn" onClick={async () => {
              const publicUrl = window.location.href.split('#')[0] + '#event/' + encodeURIComponent(selectedEvent.slug);
              try {
                await navigator.clipboard.writeText(publicUrl);
                setPublicLinkCopied(true);
                window.setTimeout(() => setPublicLinkCopied(false), 2500);
              } catch {
                setEventNotice('Could not copy the link automatically. Please select and copy the URL above.');
              }
            }}>{publicLinkCopied ? '✓ Copied!' : 'Copy link'}</button>
          </div>}
          <div className="form-grid event-edit-grid">
            <label className="field full">Event name<input required value={selectedEvent.name} onChange={e => updateSelectedEventField('name', e.target.value)} /></label>
            <label className="field">Event date<input type="date" value={selectedEvent.date || ''} onChange={e => updateSelectedEventField('date', e.target.value)} /></label>
            <label className="field">Location<input value={selectedEvent.location || ''} onChange={e => updateSelectedEventField('location', e.target.value)} placeholder="City, Country" /></label>
            <div className="field"><span>Visibility status</span><strong className={selectedEvent.status === 'Published' ? 'published-status' : 'draft-status'}>{selectedEvent.status === 'Published' ? 'Public' : 'Draft'}</strong></div>
            <div className="field"><span>Race categories</span><strong>{selectedEvent.categories.length}</strong></div>
            <div className="event-detail-actions">
              <button type="button" className="publish-event-btn" disabled={eventDetailsBusy || !selectedEvent.name.trim() || (selectedEvent.status !== 'Published' && selectedEvent.categories.length === 0)} onClick={toggleSelectedEventPublish}>{eventDetailsBusy ? 'Please wait…' : selectedEvent.status === 'Published' ? 'Move to Draft' : 'Publish Event'}</button>
              <button type="button" className="primary-btn" disabled={eventDetailsBusy || !selectedEvent.name.trim()} onClick={saveSelectedEvent}>{eventDetailsBusy ? 'Please wait…' : 'Save event changes'}</button>
              <button type="button" className="delete-event-btn" disabled={eventDetailsBusy} onClick={deleteSelectedEvent}>Delete event</button>
            </div>
          </div>
          <div className="category-head"><div><h3>Race categories & BIB rules</h3><p>Edit existing categories, add new ones, or remove categories for this event.</p></div></div>
          {selectedEvent.categories.length ? <div className="category-list">{selectedEvent.categories.map(category => <div className="category-row" key={category.id}>
            <label className="field">Category name<input value={category.name} onChange={e => updateSelectedCategoryField(category.id, 'name', e.target.value)} /></label>
            <label className="field">Distance<input value={category.distance} onChange={e => updateSelectedCategoryField(category.id, 'distance', e.target.value)} placeholder="e.g. 10" /></label>
            <label className="field">Unit<select value={category.unit} onChange={e => updateSelectedCategoryField(category.id, 'unit', e.target.value)}><option>KM</option><option>Mile</option><option>Other</option></select></label>
            <label className="field">Prefix<select value={category.prefix} onChange={e => updateSelectedCategoryField(category.id, 'prefix', e.target.value)}>{'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => <option key={letter}>{letter}</option>)}</select></label>
            <label className="field pattern-field">BIB pattern<input value={category.pattern} onChange={e => updateSelectedCategoryField(category.id, 'pattern', e.target.value)} placeholder="e.g. A[0-9]{4}" /></label>
            <div className="category-actions">
              <button type="button" className="outline-btn category-save-btn" disabled={categoryBusy} onClick={() => saveSelectedCategory(category)}>{categoryBusy ? 'Saving…' : 'Save changes'}</button>
              <button type="button" className="delete-category-btn" disabled={categoryBusy} onClick={() => deleteSelectedCategory(category)}>Delete category</button>
            </div>
          </div>)}</div> : <div className="empty-state">No race categories have been added to this event.</div>}
          <form className="category-list" onSubmit={addSelectedCategory}>
            <div className="category-head"><div><h3>Add a category</h3><p>Distance, unit, prefix, and BIB pattern are configurable.</p></div></div>
            <div className="category-row">
              <label className="field">Category name<input required value={newDetailCategory.name} onChange={e => setNewDetailCategory(current => ({ ...current, name: e.target.value }))} placeholder="e.g. Half Marathon" /></label>
              <label className="field">Distance<input value={newDetailCategory.distance} onChange={e => setNewDetailCategory(current => ({ ...current, distance: e.target.value }))} placeholder="e.g. 21" /></label>
              <label className="field">Unit<select value={newDetailCategory.unit} onChange={e => setNewDetailCategory(current => ({ ...current, unit: e.target.value }))}><option>KM</option><option>Mile</option><option>Other</option></select></label>
              <label className="field">Prefix<select value={newDetailCategory.prefix} onChange={e => setNewDetailCategory(current => ({ ...current, prefix: e.target.value }))}>{'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => <option key={letter}>{letter}</option>)}</select></label>
              <label className="field pattern-field">BIB pattern<input value={newDetailCategory.pattern} onChange={e => setNewDetailCategory(current => ({ ...current, pattern: e.target.value }))} placeholder="e.g. B[0-9]{4}" /></label>
              <button className="primary-btn" type="submit" disabled={categoryBusy}>{categoryBusy ? 'Saving…' : '＋ Add category'}</button>
            </div>
          </form>
          <div className="modal-foot"><span>Event and category changes are saved to Supabase</span><button type="button" className="cancel-btn" onClick={() => setSelectedEvent(null)}>Close</button></div>
        </section>
      </div>}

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
          <div className="modal-foot"><span>Saved securely to your Supabase workspace</span><button type="button" className="cancel-btn" onClick={() => setShowCreate(false)}>Cancel</button><button className="primary-btn" type="submit" disabled={eventBusy}>{eventBusy ? "Saving…" : "Create Event →"}</button></div>
        </form>
      </div>}
    </div>
  );
}

function PublicEventPage({ slug }) {
  const [event, setEvent] = useState(null);
  const [categories, setCategories] = useState([]);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let active = true;
    async function loadPublicEvent() {
      setStatus('loading');
      const { data: eventData, error: eventError } = await supabase
        .from('events')
        .select('id, name, slug, event_date, location, is_published')
        .eq('slug', slug)
        .eq('is_published', true)
        .maybeSingle();
      if (!active) return;
      if (eventError || !eventData) {
        setStatus('unavailable');
        return;
      }
      const { data: categoryData, error: categoryError } = await supabase
        .from('event_categories')
        .select('id, name, distance, unit')
        .eq('event_id', eventData.id)
        .order('name');
      if (!active) return;
      if (categoryError) {
        setStatus('error');
        return;
      }
      setEvent(eventData);
      setCategories(categoryData || []);
      setStatus('ready');
    }
    loadPublicEvent();
    return () => { active = false; };
  }, [slug]);

  return (
    <main className="public-event-page">
      <header className="public-event-nav">
        <a className="public-brand" href="#overview"><span className="brand-mark">B</span><span>BIB Photo Finder<small>RACE EVENT INFORMATION</small></span></a>
        <a href="#overview" className="public-organizer-link">Organizer sign in ↗</a>
      </header>
      {status === 'loading' && <section className="public-event-card"><p>Loading event information…</p></section>}
      {status === 'unavailable' && <section className="public-event-card public-event-message"><div className="public-event-icon">◇</div><h1>Event not available</h1><p>This event may be unpublished, or the link may be incorrect.</p><a href="#overview">Back to home</a></section>}
      {status === 'error' && <section className="public-event-card public-event-message"><h1>Unable to load event</h1><p>Please try again later.</p></section>}
      {status === 'ready' && event && <>
        <section className="public-event-hero">
          <div className="eyebrow">OFFICIAL RACE EVENT</div>
          <h1>{event.name}</h1>
          <p>Event information and race categories</p>
          <div className="public-event-meta">
            <div><span>EVENT DATE</span><strong>{event.event_date ? new Date(event.event_date + 'T00:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : 'To be announced'}</strong></div>
            <div><span>LOCATION</span><strong>{event.location || 'To be announced'}</strong></div>
          </div>
        </section>
        <section className="public-category-section">
          <div className="eyebrow">RACE INFORMATION</div><h2>Race categories</h2>
          {categories.length ? <div className="public-category-grid">{categories.map(category => <article className="public-category-card" key={category.id}><span className="public-category-mark">RUN</span><h3>{category.name}</h3><p>{category.distance ? category.distance + ' ' + (category.unit || '') : 'Distance details coming soon'}</p></article>)}</div> : <p className="public-no-categories">Race categories will be announced soon.</p>}
        </section>
        <footer className="public-event-footer">Powered by BIB Photo Finder</footer>
      </>}
    </main>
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
function EventTable({ events, onSelect }) {
  if (!events.length) return <div className="empty-state">No events yet. Create your first event to get started.</div>;
  return <div className="table-wrap"><table className="events-table"><thead><tr><th>EVENT</th><th>DATE</th><th>LOCATION</th><th>CATEGORIES</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>{events.map(event => <tr key={event.id}><td><strong>{event.name}</strong><small>Event #{String(event.id).slice(-5)}</small></td><td>{event.date || 'Not set'}</td><td>{event.location || 'Not set'}</td><td>{event.categories.length}</td><td><span className="draft-pill">{event.status}</span></td><td><button type="button" className="text-btn" onClick={() => onSelect(event)}>View details →</button></td></tr>)}</tbody></table></div>;
}


function PhotoImportsPage({ events }) {
  const [eventId, setEventId] = useState('');
  const [files, setFiles] = useState([]);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function refreshBatches(id = eventId) {
    if (!id) { setBatches([]); return; }
    setLoading(true);
    const { data, error: queryError } = await supabase
      .from('photo_import_batches')
      .select('id, event_id, source, status, total_files, imported_files, skipped_files, failed_files, created_at')
      .eq('event_id', id)
      .order('created_at', { ascending: false });
    if (queryError) setError('Could not load import history: ' + queryError.message);
    else setBatches(data || []);
    setLoading(false);
  }

  useEffect(() => {
    refreshBatches(eventId);
  }, [eventId]);

  function clearSelection() {
    setFiles([]);
    const picker = document.getElementById('photo-import-files');
    if (picker) picker.value = '';
  }

  async function uploadSelectedFiles(event) {
    event.preventDefault();
    if (!eventId || !files.length || saving) return;
    const selectedFiles = [...files];
    const unsupported = selectedFiles.find(file => ![
      'image/jpeg', 'image/png', 'image/webp', 'image/heic',
      'image/heif', 'image/avif', 'image/gif'
    ].includes((file.type || '').toLowerCase()));
    if (unsupported) {
      setError('Unsupported image type: ' + unsupported.name + '. Please choose JPEG, PNG, WebP, HEIC, HEIF, AVIF, or GIF files.');
      return;
    }
    const oversized = selectedFiles.find(file => file.size <= 0 || file.size > 20 * 1024 * 1024);
    if (oversized) {
      setError(oversized.name + ' is empty or larger than the 20 MB per-photo limit.');
      return;
    }

    setSaving(true);
    setMessage('');
    setError('');
    setProgress({ done: 0, total: selectedFiles.length });

    const { data: batch, error: batchError } = await supabase
      .from('photo_import_batches')
      .insert({
        event_id: eventId,
        source: 'manual',
        status: 'processing',
        total_files: selectedFiles.length,
        imported_files: 0,
        skipped_files: 0,
        failed_files: 0
      })
      .select('id, event_id, source, status, total_files, imported_files, skipped_files, failed_files, created_at')
      .single();

    if (batchError || !batch) {
      setError('Import batch could not be created: ' + (batchError?.message || 'No batch was returned.'));
      setSaving(false);
      return;
    }

    setBatches(current => [batch, ...current]);
    let imported = 0;
    let failed = 0;
    const failureMessages = [];

    for (let index = 0; index < selectedFiles.length; index += 1) {
      const file = selectedFiles[index];
      try {
        const { data: signed, error: signError } = await supabase.functions.invoke('r2-create-upload', {
          body: {
            eventId,
            batchId: batch.id,
            fileName: file.name,
            contentType: file.type,
            fileSize: file.size
          }
        });
        if (signError) throw new Error(signError.message || 'Could not prepare secure upload.');
        if (!signed?.uploadUrl || !signed?.storageKey) {
          throw new Error(signed?.error || 'The upload service did not return a secure upload URL.');
        }

        const uploadResponse = await fetch(signed.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type },
          body: file
        });
        if (!uploadResponse.ok) {
          throw new Error('Cloudflare R2 upload failed (' + uploadResponse.status + ').');
        }

        const { error: photoError } = await supabase.from('event_photos').insert({
          event_id: eventId,
          import_batch_id: batch.id,
          storage_key: signed.storageKey,
          original_filename: file.name,
          mime_type: file.type,
          file_size_bytes: file.size,
          processing_status: 'pending'
        });
        if (photoError) throw new Error('Photo uploaded, but its database record could not be saved: ' + photoError.message);

        imported += 1;
      } catch (uploadError) {
        failed += 1;
        failureMessages.push(file.name + ': ' + (uploadError.message || 'Upload failed'));
      }

      setProgress({ done: index + 1, total: selectedFiles.length });
      const { data: updatedBatch } = await supabase.from('photo_import_batches')
        .update({
          imported_files: imported,
          failed_files: failed,
          status: index === selectedFiles.length - 1 ? 'completed' : 'processing',
          updated_at: new Date().toISOString()
        })
        .eq('id', batch.id)
        .select('id, event_id, source, status, total_files, imported_files, skipped_files, failed_files, created_at')
        .single();
      if (updatedBatch) {
        setBatches(current => current.map(item => item.id === batch.id ? updatedBatch : item));
      }
    }

    clearSelection();
    if (imported === selectedFiles.length) {
      setMessage('✓ Successfully uploaded ' + imported + ' photo(s) to your BIB Photo Finder Cloudflare R2 bucket.');
    } else {
      setMessage('Upload finished: ' + imported + ' imported, ' + failed + ' failed. You can select the failed photos and try again.');
      if (failureMessages.length) setError(failureMessages.slice(0, 3).join(' | ') + (failureMessages.length > 3 ? ' | and ' + (failureMessages.length - 3) + ' more error(s).' : ''));
    }
    await refreshBatches(eventId);
    setSaving(false);
  }

  async function changeBatchStatus(batch, nextStatus) {
    setError('');
    setMessage('');
    const { data, error: updateError } = await supabase
      .from('photo_import_batches')
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', batch.id)
      .select('id, event_id, source, status, total_files, imported_files, skipped_files, failed_files, created_at')
      .single();
    if (updateError) setError('Batch status could not be updated: ' + updateError.message);
    else {
      setBatches(current => current.map(item => item.id === batch.id ? data : item));
      setMessage('Import batch status updated to ' + nextStatus + '.');
    }
  }

  const selectedEvent = events.find(item => item.id === eventId);
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  const formatSize = bytes => bytes < 1024 * 1024
    ? (bytes / 1024).toFixed(1) + ' KB'
    : (bytes / (1024 * 1024)).toFixed(1) + ' MB';

  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">PHOTO INTAKE WORKSPACE</div><h1>Photo imports</h1><p>Upload race photos securely to your separate Cloudflare R2 bucket.</p></div>
      </div>
      <div className="storage-notice">
        <strong>Cloudflare R2 storage connected</strong>
        <p>Photos are uploaded directly from your browser to the BIB Photo Finder bucket. Each file is limited to 20 MB. Your original files on this device are not changed.</p>
      </div>
      <section className="panel import-panel">
        <div className="panel-heading"><div><h2>Upload race photos</h2><p>Choose an event and select JPEG, PNG, WebP, HEIC, HEIF, AVIF, or GIF files.</p></div></div>
        <form className="import-form" onSubmit={uploadSelectedFiles}>
          <label className="field">Select event
            <select value={eventId} onChange={e => { setEventId(e.target.value); setMessage(''); setError(''); }} required disabled={saving}>
              <option value="">Choose an event…</option>
              {events.map(item => <option key={item.id} value={item.id}>{item.name} · {item.status}</option>)}
            </select>
          </label>
          {selectedEvent && <div className="import-event-summary"><strong>{selectedEvent.name}</strong><span>{selectedEvent.categories.length} race category(ies) · {selectedEvent.status}</span></div>}
          <label className="field">Choose photo files
            <input id="photo-import-files" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/gif" multiple disabled={saving} onChange={e => setFiles(Array.from(e.target.files || []))} />
          </label>
          {files.length > 0 && <div className="file-selection">
            <div><strong>{files.length} file(s) selected</strong><span>{formatSize(totalSize)} total · Maximum 20 MB per photo</span></div>
            <button type="button" className="text-btn" disabled={saving} onClick={clearSelection}>Clear selection</button>
            <ul>{files.slice(0, 6).map((file, index) => <li key={index}>{file.name} <span>{formatSize(file.size)}</span></li>)}</ul>
            {files.length > 6 && <small>and {files.length - 6} more file(s)</small>}
          </div>}
          {saving && <div className="import-success" role="status">Uploading {progress.done} of {progress.total} photo(s)… Please keep this page open.</div>}
          {error && <div className="import-error" role="alert">{error}</div>}
          {message && <div className="import-success" role="status">{message}</div>}
          <button className="primary-btn" type="submit" disabled={!eventId || !files.length || saving}>{saving ? 'Uploading photos…' : 'Upload photos to R2'}</button>
        </form>
      </section>
      <section className="panel import-history">
        <div className="panel-heading"><div><h2>Import history</h2><p>{selectedEvent ? 'Saved batches for ' + selectedEvent.name : 'Select an event above to view its import batches.'}</p></div></div>
        {!eventId ? <div className="empty-state">Choose an event to see its import history.</div> : loading ? <div className="empty-state">Loading import history…</div> : batches.length === 0 ? <div className="empty-state">No import batches yet for this event.</div> :
          <div className="batch-list">{batches.map(batch => <div className="batch-row" key={batch.id}>
            <div className="batch-main"><strong>Manual import batch</strong><span>{new Date(batch.created_at).toLocaleString()} · {batch.total_files} file(s)</span></div>
            <div className="batch-counts"><span>Imported <b>{batch.imported_files}</b></span><span>Skipped <b>{batch.skipped_files}</b></span><span>Failed <b>{batch.failed_files}</b></span></div>
            <span className={'batch-status ' + batch.status}>{batch.status.replace('_', ' ')}</span>
            {batch.status === 'pending' && <button type="button" className="outline-btn" onClick={() => changeBatchStatus(batch, 'paused')}>Pause</button>}
            {batch.status === 'paused' && <button type="button" className="outline-btn" onClick={() => changeBatchStatus(batch, 'pending')}>Resume</button>}
          </div>)}</div>}
      </section>
    </>
  );
}

function Placeholder({ icon, title, text }) {
  return <section className="placeholder-panel"><div className="placeholder-icon">{icon}</div><div className="eyebrow">COMING IN A FUTURE PHASE</div><h1>{title}</h1><p>{text}</p></section>;
}

export default App;
