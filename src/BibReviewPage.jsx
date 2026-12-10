import { useEffect, useMemo, useState } from 'react';
import { createWorker } from 'tesseract.js';
import { supabase } from './lib/supabase';

const PAGE_SIZE = 30;

function matchesOrganizerRule(value, category) {
  const candidate = String(value || '').trim().toUpperCase();
  if (!candidate) return false;
  const pattern = String(category.pattern || '').trim();
  if (pattern) {
    try {
      return new RegExp('^(?:' + pattern + ')$', 'i').test(candidate);
    } catch {
      return false;
    }
  }
  const prefix = String(category.prefix || '').trim().toUpperCase();
  return Boolean(prefix && candidate.startsWith(prefix) &&
    candidate.length > prefix.length && /\d/.test(candidate));
}

function cleanOcrToken(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[|]/g, 'I')
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

function makeTextFragmentCandidates(text) {
  const candidates = [];
  // OCR can put fragments on separate lines or insert layout noise between them.
  // Scan the complete pass rather than requiring both fragments on one line.
  const tokens = String(text || '')
    .split(/\s+/)
    .map(cleanOcrToken)
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i += 1) {
    const first = tokens[i];
    if (!/^[A-Z]{1,2}\d{1,4}$/.test(first)) continue;

    // Check the next few OCR tokens for the remaining digits. This only creates
    // an unconfirmed suggestion; the organizer must verify it manually.
    for (let offset = 1; offset <= 3 && i + offset < tokens.length; offset += 1) {
      const second = tokens[i + offset];
      if (/^\d{2,7}$/.test(second)) {
        candidates.push({
          value: first + second,
          confidence: 0.25,
          bbox: null
        });
        break;
      }
      // Stop if another likely BIB prefix appears before the digit fragment.
      if (/^[A-Z]{1,2}\d{1,4}$/.test(second)) break;
    }
  }
  return candidates;
}
function makeOcrCandidates(words) {
  const usable = (words || []).map(word => ({
    value: cleanOcrToken(word.text),
    confidence: Math.max(0, Math.min(1, Number(word.confidence || 0) / 100)),
    bbox: word.bbox || null
  })).filter(word => word.value);

  const candidates = [...usable];

  // Reassemble split BIBs such as "E35" + "612" even when OCR
  // places the two fragments on neighboring lines or gives loose boxes.
  const prefixes = usable.filter(word => /^[A-Z]{1,2}\d{1,4}$/.test(word.value));
  const digitParts = usable.filter(word => /^\d{2,7}$/.test(word.value));
  for (const prefix of prefixes) {
    for (const digits of digitParts) {
      if (prefix === digits) continue;
      if (prefix.value.length + digits.value.length > 9) continue;
      let near = true;
      if (prefix.bbox && digits.bbox) {
        const ph = Math.max(1, prefix.bbox.y1 - prefix.bbox.y0);
        const dh = Math.max(1, digits.bbox.y1 - digits.bbox.y0);
        const verticalDistance = Math.abs(
          (prefix.bbox.y0 + prefix.bbox.y1) / 2 -
          (digits.bbox.y0 + digits.bbox.y1) / 2
        );
        const horizontalDistance = Math.max(
          0,
          Math.max(prefix.bbox.x0, digits.bbox.x0) -
          Math.min(prefix.bbox.x1, digits.bbox.x1)
        );
        near = verticalDistance <= Math.max(ph, dh) * 3.5 &&
          horizontalDistance <= Math.max(ph, dh) * 8;
      }
      if (near) {
        candidates.push({
          value: prefix.value + digits.value,
          confidence: Math.min(prefix.confidence, digits.confidence),
          bbox: null
        });
      }
    }
  }
  const positioned = usable.filter(word => word.bbox)
    .sort((a, b) => {
      const ay = (a.bbox.y0 + a.bbox.y1) / 2;
      const by = (b.bbox.y0 + b.bbox.y1) / 2;
      return ay - by || a.bbox.x0 - b.bbox.x0;
    });

  for (let i = 0; i < positioned.length; i += 1) {
    let joined = positioned[i].value;
    let confidence = positioned[i].confidence;
    let previous = positioned[i];
    for (let j = i + 1; j < Math.min(positioned.length, i + 4); j += 1) {
      const next = positioned[j];
      const previousHeight = Math.max(1, previous.bbox.y1 - previous.bbox.y0);
      const nextHeight = Math.max(1, next.bbox.y1 - next.bbox.y0);
      const sameLine = Math.abs(
        (previous.bbox.y0 + previous.bbox.y1) / 2 -
        (next.bbox.y0 + next.bbox.y1) / 2
      ) <= Math.max(previousHeight, nextHeight) * 0.65;
      const gap = next.bbox.x0 - previous.bbox.x1;
      const closeEnough = gap >= -2 && gap <= Math.max(previousHeight, nextHeight) * 0.9;
      if (!sameLine || !closeEnough) break;
      joined += next.value;
      confidence = Math.min(confidence, next.confidence);
      candidates.push({ value: joined, confidence, bbox: null });
      previous = next;
    }
  }
  // Also join fragments printed on neighboring lines (for example E3 above 5612).
  for (let i = 0; i < positioned.length; i += 1) {
    const first = positioned[i];
    if (first.value.length > 4) continue;
    for (let j = 0; j < positioned.length; j += 1) {
      if (i === j) continue;
      const second = positioned[j];
      if (second.value.length > 7) continue;
      const firstHeight = Math.max(1, first.bbox.y1 - first.bbox.y0);
      const secondHeight = Math.max(1, second.bbox.y1 - second.bbox.y0);
      const verticalGap = Math.max(
        0,
        Math.max(first.bbox.y0, second.bbox.y0) - Math.min(first.bbox.y1, second.bbox.y1)
      );
      const horizontalOverlap = Math.max(
        0,
        Math.min(first.bbox.x1, second.bbox.x1) - Math.max(first.bbox.x0, second.bbox.x0)
      );
      const minWidth = Math.max(1, Math.min(
        first.bbox.x1 - first.bbox.x0,
        second.bbox.x1 - second.bbox.x0
      ));
      const aligned = horizontalOverlap / minWidth >= 0.25 ||
        Math.abs(first.bbox.x0 - second.bbox.x0) <= Math.max(firstHeight, secondHeight);
      if (verticalGap > Math.max(firstHeight, secondHeight) * 1.5 || !aligned) continue;
      if (!/[A-Z]/.test(first.value) || !/^\d{3,7}$/.test(second.value)) continue;
      candidates.push({
        value: first.value + second.value,
        confidence: Math.min(first.confidence, second.confidence),
        bbox: null
      });
    }
  }
  return candidates;
}

async function makeEnhancedImage(blob) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(2.5, Math.max(1, 2400 / Math.max(bitmap.width, bitmap.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();

  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = image.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const gray = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    const enhanced = Math.max(0, Math.min(255, (gray - 128) * 1.45 + 128));
    pixels[i] = enhanced;
    pixels[i + 1] = enhanced;
    pixels[i + 2] = enhanced;
  }
  context.putImageData(image, 0, 0);
  return await new Promise((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(result) : reject(new Error('Could not prepare the enhanced photo for OCR.')), 'image/png');
  });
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
  const [editingId, setEditingId] = useState('');
  const [editValue, setEditValue] = useState('');
  const [manualPhotoId, setManualPhotoId] = useState('');
  const [manualValue, setManualValue] = useState('');
  const [savingReview, setSavingReview] = useState(false);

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
        .in('processing_status', ['pending', 'failed', 'needs_review'])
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

  async function getReviewerId() {
    const { data, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (!data?.user?.id) throw new Error('Please sign in again before reviewing BIB numbers.');
    return data.user.id;
  }

  async function updateReview(item, updates, successText) {
    if (savingReview) return;
    setSavingReview(true); setError(''); setMessage('');
    try {
      const reviewerId = await getReviewerId();
      const { error: updateError } = await supabase.from('photo_bib_numbers')
        .update({ ...updates, reviewed_by: reviewerId, reviewed_at: new Date().toISOString() })
        .eq('id', item.id).eq('event_id', eventId);
      if (updateError) throw updateError;
      setEditingId(''); setEditValue(''); setMessage(successText);
      await refresh();
    } catch (err) {
      setError('Could not update BIB review: ' + (err.message || 'Unknown error'));
    } finally { setSavingReview(false); }
  }

  async function saveEditedBib(item) {
    const value = cleanOcrToken(editValue);
    if (!value) { setError('Enter a BIB number before saving.'); return; }
    await updateReview(item, { bib_number: value, source: 'manual', status: 'needs_review', reviewed_by: null, reviewed_at: null },
      'BIB number corrected and saved as Needs Review. Please confirm it after checking the photo.');
  }

  async function confirmBib(item) {
    if (!categories.some(category => matchesOrganizerRule(item.bib_number, category))) {
      setError('This BIB does not match any configured event category rule. Edit the number or update the category pattern before confirming.');
      return;
    }
    await updateReview(item, { status: 'confirmed' }, 'BIB ' + item.bib_number + ' confirmed successfully.');
  }

  async function rejectBib(item) {
    await updateReview(item, { status: 'rejected' }, 'BIB ' + item.bib_number + ' rejected.');
  }

  async function addManualBib(photoId) {
    const value = cleanOcrToken(manualValue);
    if (!value) { setError('Enter a BIB number before adding it.'); return; }
    if (savingReview) return;
    setSavingReview(true); setError(''); setMessage('');
    try {
      const reviewerId = await getReviewerId();
      const { error: insertError } = await supabase.from('photo_bib_numbers').insert({
        event_id: eventId, photo_id: photoId, bib_number: value, confidence: null,
        source: 'manual', status: 'needs_review', reviewed_by: reviewerId,
        reviewed_at: new Date().toISOString()
      });
      if (insertError) throw insertError;
      setManualPhotoId(''); setManualValue('');
      setMessage('Manual BIB ' + value + ' added as Needs Review. Confirm it after checking the photo.');
      await refresh();
    } catch (err) {
      setError('Could not add manual BIB: ' + (err.message || 'Unknown error'));
    } finally { setSavingReview(false); }
  }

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

      setProgress('Preparing enhanced photo for OCR…');
      const enhancedBlob = await makeEnhancedImage(photoBlob);

      setProgress('Starting English OCR engine…');
      worker = await createWorker('eng', 1, {
        logger: info => {
          if (info.status === 'recognizing text') {
            setProgress('Reading photo text… ' + Math.round((info.progress || 0) * 100) + '%');
          }
        }
      });

      const passes = [];
      const ocrPasses = [
        { mode: '11', image: photoBlob, label: 'original sparse-text scan' },
        { mode: '11', image: enhancedBlob, label: 'enhanced sparse-text scan' },
        { mode: '6', image: enhancedBlob, label: 'enhanced text-block scan' },
        { mode: '7', image: enhancedBlob, label: 'single-line scan' },
        { mode: '13', image: enhancedBlob, label: 'raw-line scan' }
      ];
      for (const pass of ocrPasses) {
        await worker.setParameters({ tessedit_pageseg_mode: pass.mode });
        setProgress('OCR pass ' + (passes.length + 1) + ' of ' + ocrPasses.length + ' — ' + pass.label + '…');
        const result = await worker.recognize(pass.image);
        passes.push(result);
      }

      const fullText = passes.map((result, index) => '--- OCR pass ' + (index + 1) + ' ---\n' + (result.data.text || '')).join('\n\n');
      setOcrText(fullText);

      const allCandidates = passes.flatMap(result => [
        ...makeOcrCandidates(result.data.words || []),
        ...makeTextFragmentCandidates(result.data.text || '')
      ]);
      const candidates = new Map();
      let partialCount = 0;
      for (const word of allCandidates) {
        const matchingCategories = categories.filter(category => matchesOrganizerRule(word.value, category));
        const isPossiblePartial = !matchingCategories.length &&
          /^\d{3,7}$/.test(word.value) &&
          word.confidence >= 0.10;
        if (!matchingCategories.length && !isPossiblePartial) continue;
        const previous = candidates.get(word.value);
        if (!previous || word.confidence > previous.confidence) {
          candidates.set(word.value, { ...word, isPartial: isPossiblePartial });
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
          status: 'needs_review',
          isPartial: Boolean(item.isPartial)
        }));
      partialCount = rows.filter(item => item.isPartial).length;

      if (rows.length) {
        const databaseRows = rows.map(({ isPartial, ...row }) => row);
        const { error: insertError } = await supabase.from('photo_bib_numbers').insert(databaseRows);
        if (insertError) throw new Error('OCR completed, but BIB suggestions could not be saved: ' + insertError.message);
      }

      const { error: photoUpdateError } = await supabase.from('event_photos')
        .update({ processing_status: 'needs_review' })
        .eq('id', photo.id)
        .eq('event_id', eventId);
      if (photoUpdateError) throw new Error('BIB suggestions were saved, but photo status could not be updated: ' + photoUpdateError.message);

      setMessage(rows.length
        ? 'OCR finished. ' + rows.length + ' suggestion(s) saved as Needs Review. ' +
          partialCount + ' possible partial number(s) did not match the event BIB rules; check the missing prefix or digits manually. No suggestion was auto-confirmed.'
        : 'OCR finished, but no BIB number or possible partial number passed the review filters. The photo remains in the review list; check the OCR text manually.');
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
        <strong>Private R2 photo access · Enhanced five-pass English OCR</strong>
        <p>Photos are read through a short-lived secure URL. OCR runs five recognition passes at different text-layout settings, enlarges and enhances the photo, and checks both nearby and vertically aligned text fragments before matching this event’s organizer-defined rules. OCR never confirms a BIB automatically.</p>
      </div>
      <section className="panel bib-review-panel">
        <div className="panel-heading"><div><h2>Choose an event</h2><p>Select an event to load photos waiting for OCR or manual review.</p></div></div>
        <div className="bib-review-controls">
          <label className="field">Event
            <select value={eventId} onChange={e => { setEventId(e.target.value); setMessage(''); setError(''); setOcrText(''); }} disabled={Boolean(workingId)}>
              <option value="">Choose an event…</option>
              {events.map(item => <option key={item.id} value={item.id}>{item.name} · {item.status}</option>)}
            </select>
          </label>
          {selectedEvent && <div className="bib-review-stats"><span><strong>{pendingCount}</strong> photos waiting / retry / review</span><span><strong>{needsReviewCount}</strong> BIBs need review</span><span><strong>{categories.length}</strong> configured categories</span></div>}
        </div>
        {categories.length > 0 && <div className="bib-rule-list">
          <strong>Active BIB rules</strong>
          {categories.map(category => <span key={category.id}>{category.name}: {category.pattern || ('Prefix ' + category.prefix + ' + number')}</span>)}
        </div>}
        {error && <div className="import-error" role="alert">{error}</div>}
        {message && <div className="import-success" role="status">{message}</div>}
        {progress && <div className="import-success" role="status">{progress}</div>}
        {!eventId ? <div className="empty-state">Choose an event to begin OCR processing.</div> : loading ? <div className="empty-state">Loading event photos…</div> : photos.length === 0 ? <div className="empty-state">No pending, failed, or review photos found.</div> :
          <div className="ocr-photo-list">
            {photos.map(photo => <div className="ocr-photo-row" key={photo.id}>
              <div className="ocr-photo-info"><strong>{photo.original_filename || 'Race photo'}</strong><span>Status: {photo.processing_status} · {new Date(photo.created_at).toLocaleString()}</span></div>
              <div className="ocr-photo-actions">
                <button type="button" className="primary-btn" onClick={() => processPhoto(photo)} disabled={Boolean(workingId) || savingReview || !categories.length}>
                  {workingId === photo.id ? 'Processing…' : photo.processing_status === 'failed' ? 'Retry OCR' : photo.processing_status === 'needs_review' ? 'Run OCR Again' : 'Run OCR'}
                </button>
                <button type="button" className="outline-btn" onClick={() => { setManualPhotoId(manualPhotoId === photo.id ? '' : photo.id); setManualValue(''); }} disabled={savingReview}>Add BIB manually</button>
              </div>
              {manualPhotoId === photo.id && <div className="manual-bib-entry">
                <label className="field">BIB number
                  <input value={manualValue} onChange={event => setManualValue(event.target.value.toUpperCase())} placeholder="e.g. E35612" maxLength={24} />
                </label>
                <button type="button" className="primary-btn" onClick={() => addManualBib(photo.id)} disabled={savingReview || !manualValue.trim()}>{savingReview ? 'Saving…' : 'Save manual BIB'}</button>
              </div>}
            </div>)}
          </div>}
      </section>
      {ocrText && <section className="panel ocr-result-panel">
        <div className="panel-heading"><div><h2>OCR text result</h2><p>Combined raw text from both OCR passes. Verify the actual photo before confirming a BIB.</p></div></div>
        <pre>{ocrText}</pre>
      </section>}
      <section className="panel ocr-result-panel">
        <div className="panel-heading"><div><h2>Recent BIB Suggestions</h2><p>Edit incorrect readings, confirm valid BIBs, or reject false readings. Manual changes are not automatically confirmed.</p></div></div>
        {recognized.length === 0
          ? <div className="empty-state">No BIB suggestions have been saved for this event yet. Run OCR on a photo or add a manual BIB from a photo above.</div>
          : <div className="table-wrap"><table className="events-table"><thead><tr><th>BIB NUMBER</th><th>SOURCE</th><th>CONFIDENCE</th><th>REVIEW STATUS</th><th>ACTIONS</th></tr></thead><tbody>
              {recognized.map(item => <tr key={item.id}>
                <td>{editingId === item.id ? <input aria-label="Edit BIB number" value={editValue} onChange={event => setEditValue(event.target.value.toUpperCase())} maxLength={24} /> : <strong>{item.bib_number}</strong>}</td>
                <td>{item.source}</td>
                <td>{item.confidence == null ? 'Manual' : Math.round(Number(item.confidence) * 100) + '%'}</td>
                <td><span className="draft-pill">{item.status.replace('_', ' ')}</span>{!categories.some(category => matchesOrganizerRule(item.bib_number, category)) && /^\d{3,7}$/.test(item.bib_number) && <small className="muted-text">Possible partial — check BIB prefix</small>}</td>
                <td><div className="bib-review-actions">
                  {editingId === item.id ? <>
                    <button type="button" className="primary-btn" onClick={() => saveEditedBib(item)} disabled={savingReview || !editValue.trim()}>Save</button>
                    <button type="button" className="outline-btn" onClick={() => { setEditingId(''); setEditValue(''); }} disabled={savingReview}>Cancel</button>
                  </> : <>
                    <button type="button" className="outline-btn" onClick={() => { setEditingId(item.id); setEditValue(item.bib_number); }} disabled={savingReview}>Edit</button>
                    {item.status !== 'confirmed' && <button type="button" className="primary-btn" onClick={() => confirmBib(item)} disabled={savingReview}>Confirm</button>}
                    {item.status !== 'rejected' && <button type="button" className="outline-btn" onClick={() => rejectBib(item)} disabled={savingReview}>Reject</button>}
                  </>}
                </div></td>
              </tr>)}
            </tbody></table></div>}
      </section>>
    </>
  );
}
