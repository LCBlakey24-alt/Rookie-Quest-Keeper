import React, { useEffect, useRef, useState } from 'react';
import { Download, FileText, UploadCloud, X } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import UploadRightsConfirmation from '@/components/licensing/UploadRightsConfirmation';
import WorkbookRookSuggestions, { additionsPayload } from './WorkbookRookSuggestions';
import './CampaignWorkbookImportDialog.css';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const WORKBOOK_FILE = /\.(docx|md|markdown|txt)$/i;

// The workbook's section names, as a GM would say them.
const SECTION_NAMES = {
  CAMPAIGN: 'Campaign details',
  NPC: 'People',
  LOCATION: 'Places',
  GOD: 'Gods',
  LOOT: 'Loot',
  HANDOUT: 'Handouts',
  QUEST: 'Quests',
  'STORY ARC': 'Story arcs',
  CALENDAR: 'Calendar',
  'CALENDAR EVENT': 'Calendar dates',
  'SESSION NOTE': 'Session notes',
  'TIMELINE EVENT': 'Timeline events',
};
export const sectionName = (section) => SECTION_NAMES[section] || section;

function formData(file, campaignId, rookAdditions = []) {
  const data = new FormData();
  data.append('file', file);
  data.append('campaign_id', campaignId || '');
  if (rookAdditions.length) data.append('rook_additions', JSON.stringify(rookAdditions));
  return data;
}

function readError(error, fallback) {
  const detail = error?.formattedDetail || error?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((item) => item.msg || String(item)).join('; ');
  return error?.message || fallback;
}

export default function CampaignWorkbookImportDialog({
  campaigns = [],
  campaignId = '',
  campaignName = '',
  onClose,
  onImported,
}) {
  // Opened from inside a campaign, the document always goes to that campaign.
  const lockedToCampaign = Boolean(campaignId);
  const [selectedCampaignId, setSelectedCampaignId] = useState(campaignId || '');
  const [file, setFile] = useState(null);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [rookAccepted, setRookAccepted] = useState({});
  const version = useRef(0);
  const fileInput = useRef(null);
  const outcomeRef = useRef(null);
  const finishRef = useRef(null);

  // On a phone the preview, result or error appears below the fold; bring
  // it into view so tapping a button visibly does something.
  useEffect(() => {
    if (!(error || preview || result)) return;
    outcomeRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [error, preview, result]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) (result ? finishRef.current?.() : onClose?.());
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose, result]);

  // After an import the GM reads what was added, then Done refreshes the
  // campaign (and opens a newly created one).
  const finish = async () => {
    if (!result) {
      onClose?.();
      return;
    }
    setBusy('finishing');
    try {
      await onImported?.(result);
    } catch {
      // The server has already committed the import. A follow-up refresh
      // failure must not tell the GM the import failed or invite a retry.
      setError('Import completed, but the campaign could not refresh. Reload Keeper to see the saved records.');
      setBusy('');
    }
  };

  const invalidatePreview = () => {
    version.current += 1;
    setPreview(null);
    setRookAccepted({});
    setResult(null);
    setError('');
  };

  const selectFile = (nextFile) => {
    invalidatePreview();
    if (!nextFile) {
      setFile(null);
      return;
    }
    if (!WORKBOOK_FILE.test(nextFile.name) || nextFile.size > MAX_FILE_BYTES || !nextFile.size) {
      setFile(null);
      setError('Choose a Word .docx or Markdown .md workbook smaller than 2 MB.');
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setFile(nextFile);
  };

  const downloadTemplate = async () => {
    setBusy('downloading');
    setError('');
    try {
      const response = await apiClient.get('/campaign-workbook/template', {
        responseType: 'blob',
        timeout: 60000,
      });
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'Rookie_Quest_Keeper_Campaign_Workbook.docx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(readError(failure, 'Could not download the Word workbook.'));
    } finally {
      setBusy('');
    }
  };

  const previewImport = async () => {
    if (!file) {
      setError('Choose a completed Word workbook first.');
      return;
    }
    const checkVersion = ++version.current;
    setBusy('previewing');
    setPreview(null);
    setRookAccepted({});
    setResult(null);
    setError('');
    try {
      const response = await apiClient.post(
        '/campaign-workbook/preview',
        formData(file, selectedCampaignId),
        { timeout: 60000 },
      );
      if (version.current === checkVersion) setPreview(response.data);
    } catch (failure) {
      if (version.current === checkVersion) setError(readError(failure, 'Could not preview workbook.'));
    } finally {
      if (version.current === checkVersion) setBusy('');
    }
  };

  const confirmImport = async () => {
    if (!file || !preview || busy) return;
    const checkVersion = version.current;
    setBusy('importing');
    setError('');
    try {
      const response = await apiClient.post(
        '/campaign-workbook/import',
        formData(file, selectedCampaignId, additionsPayload(rookAccepted)),
        { timeout: 120000 },
      );
      if (version.current !== checkVersion) return;
      setResult(response.data || {});
    } catch (failure) {
      if (version.current === checkVersion) setError(readError(failure, 'Could not import workbook.'));
    } finally {
      if (version.current === checkVersion) setBusy('');
    }
  };

  finishRef.current = finish;
  const working = Boolean(busy);
  const alreadyThere = preview?.already_in_campaign || {};
  const skippedTotal = Object.values(alreadyThere).reduce((sum, count) => sum + Number(count || 0), 0);
  return (
    <div className="rqk-workbook-backdrop">
      <section role="dialog" aria-modal="true" aria-labelledby="rqk-workbook-title" className="rqk-workbook-dialog">
        <header className="rqk-workbook-head">
          <div>
            <p className="rqk-workbook-eyebrow">Campaign tools</p>
            <h2 id="rqk-workbook-title">Import a campaign document</h2>
            <p>Build a campaign in Word or Markdown, with ChatGPT, or both. Preview everything before adding it.</p>
          </div>
          <button type="button" className="rqk-workbook-close" aria-label="Close campaign import" disabled={working} onClick={finish}>
            <X size={20} />
          </button>
        </header>

        <div className="rqk-workbook-steps">
          <section>
            <h3>1. Prepare your workbook</h3>
            <p>Download the template. Fill its right-hand cells yourself, or give it to ChatGPT, Claude or another assistant with your campaign notes. For more people, places, loot, handouts or quests, copy the whole section (heading and table). Keep section headings and field labels unchanged. Name a quest's giver, people, places, rewards and handouts exactly as elsewhere and Rookie links them.</p>
            <p className="rqk-workbook-hint">Left some boxes blank? After the preview, Rook can suggest text for people, places and quests. Nothing is added unless you pick it, and Rook never invents statistics.</p>
            <button type="button" className="rqk-workbook-secondary" disabled={working} onClick={downloadTemplate}>
              <Download size={16} /> {busy === 'downloading' ? 'Downloading…' : 'Download Word template'}
            </button>
            <details className="rqk-workbook-markdown" data-testid="workbook-markdown-help">
              <summary>Using Markdown, Obsidian or a Rookie export?</summary>
              <p>Use the same section headings and labels as the Word template, one record per heading. A Rookie Quest Keeper export file (such as <code>03-npcs.md</code>) also works, one file at a time.</p>
              <pre>{'# NPC\nName: Mara Quill\nRole: Innkeeper\n## Backstory\nRan the Lantern Inn for twenty years.\n\n# LOCATION\nName: Balderin\nLocation type: City'}</pre>
            </details>
          </section>

          <section>
            <h3>2. {lockedToCampaign ? 'Upload it' : 'Choose where it goes'}</h3>
            {lockedToCampaign ? (
              <p className="rqk-workbook-hint" data-testid="workbook-locked-target">Adds to: <strong>{campaignName || 'this campaign'}</strong></p>
            ) : (<>
            <label htmlFor="rqk-workbook-target">Import destination</label>
            <select
              id="rqk-workbook-target"
              value={selectedCampaignId}
              disabled={working}
              onChange={(event) => { setSelectedCampaignId(event.target.value); invalidatePreview(); }}
            >
              <option value="">Create a new campaign</option>
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>Add to: {campaign.name || 'Untitled campaign'}</option>
              ))}
            </select>
            </>)}
            <p className="rqk-workbook-hint">Existing campaigns are never replaced. Matching record names will be skipped, and existing calendar settings are kept.</p>
            <UploadRightsConfirmation checked={rightsConfirmed} onChange={setRightsConfirmed} disabled={working} />
            <label htmlFor="rqk-workbook-file">Completed workbook (.docx or .md)</label>
            <input
              id="rqk-workbook-file"
              ref={fileInput}
              type="file"
              accept=".docx,.md,.markdown,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain"
              disabled={working || !rightsConfirmed}
              onChange={(event) => selectFile(event.target.files?.[0])}
            />
            {file && <p className="rqk-workbook-file"><FileText size={15} /> {file.name}</p>}
          </section>

          <section>
            <h3>3. Review and import</h3>
            <button type="button" className="rqk-workbook-secondary" disabled={!file || working || !rightsConfirmed} onClick={previewImport}>
              {busy === 'previewing' ? 'Reading workbook…' : 'Preview contents'}
            </button>
            {preview && (
              <div className="rqk-workbook-preview" aria-live="polite">
                <strong>{preview.total_records} {preview.total_records === 1 ? 'record' : 'records'} found</strong>
                <span>Destination: {preview.target === 'new' ? 'New campaign' : 'Existing campaign'}</span>
                {Object.entries(preview.counts || {}).map(([section, count]) => (
                  <span key={section}>
                    {sectionName(section)}: {count}
                    {alreadyThere[section] ? ` (${alreadyThere[section]} already in this campaign)` : ''}
                  </span>
                ))}
                {skippedTotal > 0 && (
                  <p className="rqk-workbook-hint" data-testid="workbook-already-there">
                    {skippedTotal === preview.total_records
                      ? 'Everything in this file is already in the campaign, so nothing new will be added.'
                      : `${skippedTotal} ${skippedTotal === 1 ? 'record is' : 'records are'} already in the campaign and will be skipped.`}
                  </p>
                )}
                {(preview.warnings || []).map((warning, i) => (
                  <p key={i} className="rqk-workbook-warning">{warning}</p>
                ))}
                <WorkbookRookSuggestions
                  records={result ? [] : preview.rook_fillable || []}
                  campaignId={selectedCampaignId}
                  accepted={rookAccepted}
                  onAcceptedChange={setRookAccepted}
                  disabled={working}
                />
                <p className="rqk-workbook-hint">This preview validates your workbook, but the importer will check existing names again during saving.</p>
                {!result && (
                  <button type="button" className="rqk-workbook-primary" disabled={working || !rightsConfirmed} onClick={confirmImport}>
                    <UploadCloud size={16} /> {busy === 'importing' ? 'Importing…' : 'Confirm import'}
                  </button>
                )}
              </div>
            )}
            <div ref={outcomeRef}>
              {result && <ImportResult result={result} onDone={finish} busy={busy === 'finishing'} />}
              {error && <p className="rqk-workbook-error" role="alert">{error}</p>}
            </div>
          </section>
        </div>

        <footer className="rqk-workbook-foot">Import only what you intend to save. NPCs and quests stay GM-private unless explicitly revealed later.</footer>
      </section>
    </div>
  );
}

function countLine(counts = {}) {
  return Object.entries(counts)
    .filter(([, count]) => Number(count) > 0)
    .map(([section, count]) => `${sectionName(section)} ${count}`)
    .join(' · ');
}

/** What the import added and skipped, so a re-upload that changed nothing doesn't look like a success. */
function ImportResult({ result, onDone, busy }) {
  const added = countLine(result.created);
  const skipped = countLine(result.skipped);
  return (
    <div role="status" className="rqk-workbook-success" data-testid="workbook-result">
      <strong>{added ? 'Import complete' : 'Nothing new to add'}</strong>
      <span>{added ? `Added: ${added}` : 'Everything in this file was already in the campaign.'}</span>
      {skipped && <span>Skipped, already in the campaign: {skipped}</span>}
      {result.rook_applied > 0 && <span>Rook's suggestions filled {result.rook_applied} blank {result.rook_applied === 1 ? 'box' : 'boxes'}.</span>}
      {result.skipped_existing_calendar && <span>The campaign's existing calendar was kept.</span>}
      <button type="button" className="rqk-workbook-primary" onClick={onDone} disabled={busy}>
        {busy ? 'Opening…' : 'Done'}
      </button>
    </div>
  );
}
