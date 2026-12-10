import { useEffect, useMemo, useState } from 'react';
import { createWorker } from 'tesseract.js';
import { supabase } from './lib/supabase';

const PAGE_SIZE = 30;

function matchesOrganizerRule(value, category) {
  const candidate = String(value || '').trim().toUpperCase();
  if (!candidate) return false;
  const pattern = String(category.bib_pattern || '').trim();
  if (pattern) {
    try {
      const regex = new RegExp(pattern, 'i');
      regex.lastIndex = 0;
      return regex.test(candidate);
    } catch {
      return false;
    }
  }
  const prefix = String(category.bib_prefix || '').trim().toUpperCase();
  return Boolean(prefix && candidate.startsWith(prefix) &&
    candidate.length > prefix.length && /\d/.test(candidate));
}

function cleanOcrToken(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/^[^A-Z0-9]+|[^A-Z0-9-]+$/g, '')
    .replace(/[|]/g, 'I')
    .trim();
}

export default function BibReviewPage({ events }) {
  const [eventId, setEventId] = useState('');
  const [photos, setPhotos] = useState([]);
  const [recognized, setRecognized] = useState([]);
  const [loading, setLoading] = useState(false);
  const [workingId, setWorkingId] = useState('');
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [ocrText, setOcrText] = useState('');
  const [workerReady, setWorkerReady] = useState(false);

  const selectedEvent = events.find(item => item.id === eventId);
  const categories = selectedEvent?.categories || [];

  async function refresh() {
    if (!eventId) {
      setPhotos([]);
      setRecognized([]);
      return;
    }
    setLoading(true);
    setError('');
    const [photoResult, bibResult] = await Promise.all([
      supabase.from('event_photos')
        .select('id, event_id, original_filename, mime_type, processing_status, created_at')
        .eq('event_id', eventId)
        .in('processing_status', ['pending', 'failed'])
        .order('created_at', { ascending: true })
        .limit(PAGE_SIZE),
      supabase.from('photo_bib_numbers')
        .select('id, photo_id, bib_number, confidence, source, status, created_at')
        .eq('event_id', eventId)
        .order('created_at', { ascending: false })
        .limit(100)
    ]);
    if (photoResult.error) setError('Could not load photos: ' + photoResult.error.message);
    else setPhotos(photoResult.data || []);
    if (bibResult.error) setError(current => current || ('Could not load BIB suggestions: ' + bibResult.error.message));
    else setRecognized(bibResult.data || []);
    setLoading(false);
  }

  useEffect(() => {
    refresh();
  }, [eventId]);

  async function processPhoto(photo) {
    if (!eventId || workingId) return;
    if (!categories.length) {
      setError('This event has no race categories. Add a category and define its BIB prefix or pattern before OCR.');
      return;
    }
    setWorkingId(photo.id);
    setMessage('');
    setError('');
    setOcrText('');
    setProgress('Preparing secure photo download…');
    await supabase.from('event_photos')
      .update({ processing_status: 'processing' })
      .eq('id', photo.id)
      .eq('event_id', eventId);

    let worker;
    try {
      const { data: signed, error: signedError } = await supabase.functions.invoke('r2-create-download', {
        body: { eventId, photoId: photo.id }
      });
      if (signedError) throw new Error(signedError.message || 'Could not prepare secure photo download.');
      if (!signed?.downloadUrl) throw new Error(signed?.error || 'The download service did not return a photo URL.');

      setProgress('Downloading photo securely…');
      const response = await fetch(signed.downloadUrl);
      if (!response.ok) throw new Error('Photo download failed (' + response.status + ').');
      const photoBlob = await response.blob();

      setProgress('Starting English OCR engine…');
      worker = await createWorker('eng', 1, {
        logger: info => {
          if (info.status === 'recognizing text') {
            setProgress('Reading photo text… ' + Math.round((info.progress || 0) * 100) + '%');
          }
        }
      });
      await worker.setParameters({ tessedit_pageseg_mode: '11' });
      const result = await worker.recognize(photoBlob);
      const fullText = result.data.text || '';
      setOcrText(fullText);
      const words = (result.data.words || []).map(word => ({
        value: cleanOcrToken(word.text),
        confidence: Math.max(0, Math.min(1, Number(word.confidence || 0) / 100))
      })).filter(word => word.value);

      const candidates = new Map();
      for (const word of words) {
        const matchingCategories = categories.filter(category => matchesOrganizerRule(word.value, category));
        if (!matchingCategories.length) continue;
        const previous = candidates.get(word.value);
        if (!previous || word.confidence > previous.confidence) {
          candidates.set(word.value, { ...word });
        }
      }

      const { data: existing, error: existingError } = await supabase
        .from('photo_bib_numbers')
        .select('bib_number')
        .eq('photo_id', photo.id)
        .eq('source', 'ocr');
      if (existingError) throw new Error('Could not check existing OCR suggestions: ' + existingError.message);
      const alreadySaved = new Set((existing || []).map(row => String(row.bib_number).toUpperCase()));
      const rows = [...candidates.values()]
        .filter(item => !alreadySaved.has(item.value))
        .map(item => ({
          event_id: eventId,
          photo_id: photo.id,
          bib_number: item.value,
          confidence: item.confidence,
          source: 'ocr',
          status: 'needs_review'
        }));

      if (rows.length) {
        const { error: insertError } = await supabase.from('photo_bib_numbers').insert(rows);
        if (insertError) throw new Error('OCR completed, but BIB suggestions could not be saved: ' + insertError.message);
      }

      const { error: photoUpdateError } = await supabase.from('event_photos')
        .update({ processing_status: 'needs_review' })
        .eq('id', photo.id)
        .eq('event_id', eventId);
      if (photoUpdateError) throw new Error('BIB suggestions were saved, but photo status could not be updated: ' + photoUpdateError.message);

      setMessage(rows.length
        ? 'OCR finished. ' + rows.length + ' BIB suggestion(s) saved as Needs Review. Please verify each one.'
        : 'OCR finished, but no BIB number matched this event’s configured rules. Check the text below and review the photo manually.');
      await refresh();
    } catch (err) {
      await supabase.from('event_photos')
        .update({ processing_status: 'failed' })
        .eq('id', photo.id)
        .eq('event_id', eventId);
      setError(err.message || 'OCR could not process this photo.');
      await refresh();
    } finally {
      if (worker) await worker.terminate();
      setProgress('');
      setWorkingId('');
    }
  }

  const pendingCount = photos.length;
  const needsReviewCount = useMemo(
    () => recognized.filter(item => item.status === 'needs_review' || item.status === 'candidate').length,
    [recognized]
  );

  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">OCR & HUMAN VERIFICATION</div><h1>BIB recognition review</h1><p>Read race photos and review every suggested BIB before it is confirmed.</p></div>
        <button type="button" className="outline-btn" onClick={refresh} disabled={loading || Boolean(workingId)}>↻ Refresh</button>
      </div>
      <div className="storage-notice">
        <strong>Private R2 photo access · English OCR</strong>
        <p>Photos are read through a short-lived secure URL. BIB numbers are matched only against this event’s organizer-defined prefix or pattern. OCR never confirms a BIB automatically.</p>
      </div>
      <section className="panel bib-review-panel">
        <div className="panel-heading"><div><h2>Choose an event</h2><p>Select an event to load photos waiting for OCR.</p></div></div>
        <div className="bib-review-controls">
          <label className="field">Event
            <select value={eventId} onChange={e => { setEventId(e.target.value); setMessage(''); setError(''); setOcrText(''); }} disabled={Boolean(workingId)}>
              <option value="">Choose an event…</option>
              {events.map(item => <option key={item.id} value={item.id}>{item.name} · {item.status}</option>)}
            </select>
          </label>
          {selectedEvent && <div className="bib-review-stats"><span><strong>{pendingCount}</strong> photos waiting / retry</span><span><strong>{needsReviewCount}</strong> BIBs need review</span><span><strong>{categories.length}</strong> configured categories</span></div>}
        </div>
        {categories.length > 0 && <div className="bib-rule-list">
          <strong>Active BIB rules</strong>
          {categories.map(category => <span key={category.id}>{category.name}: {category.pattern || ('Prefix ' + category.prefix + ' + number')}</span>)}
        </div>}
        {error && <div className="import-error" role="alert">{error}</div>}
        {message && <div className="import-success" role="status">{message}</div>}
        {progress && <div className="import-success" role="status">{progress}</div>}
        {!eventId ? <div className="empty-state">Choose an event to begin OCR processing.</div> : loading ? <div className="empty-state">Loading event photos…</div> : photos.length === 0 ? <div className="empty-state">No pending or failed photos found. Photos already processed are not shown here.</div> :
          <div className="ocr-photo-list">
            {photos.map(photo => <div className="ocr-photo-row" key={photo.id}>
              <div className="ocr-photo-info"><strong>{photo.original_filename || 'Race photo'}</strong><span>Status: {photo.processing_status} · {new Date(photo.created_at).toLocaleString()}</span></div>
              <button type="button" className="primary-btn" onClick={() => processPhoto(photo)} disabled={Boolean(workingId) || !categories.length}>
                {workingId === photo.id ? 'Processing…' : photo.processing_status === 'failed' ? 'Retry OCR' : 'Run OCR'}
              </button>
            </div>)}
          </div>}
      </section>
      {ocrText && <section className="panel ocr-result-panel">
        <div className="panel-heading"><div><h2>OCR text result</h2><p>Raw text from the latest photo. Verify the actual photo before confirming a BIB.</p></div></div>
        <pre>{ocrText}</pre>
      </section>}
      {recognized.length > 0 && <section className="panel ocr-result-panel">
        <div className="panel-heading"><div><h2>Recent BIB suggestions</h2><p>These are unconfirmed OCR readings and must be checked by an organizer.</p></div></div>
        <div className="table-wrap"><table className="events-table"><thead><tr><th>BIB NUMBER</th><th>SOURCE</th><th>CONFIDENCE</th><th>REVIEW STATUS</th></tr></thead><tbody>
          {recognized.map(item => <tr key={item.id}><td><strong>{item.bib_number}</strong></td><td>{item.source}</td><td>{item.confidence == null ? '—' : Math.round(Number(item.confidence) * 100) + '%'}</td><td><span className="draft-pill">{item.status.replace('_', ' ')}</span></td></tr>)}
        </tbody></table></div>
      </section>}
    </>
  );
}
