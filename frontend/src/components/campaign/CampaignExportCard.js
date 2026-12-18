import React, { useState } from 'react';
import { Archive, Download } from 'lucide-react';
import { downloadCampaignExport } from '@/lib/campaignExport';
import './CampaignDocumentCard.css';

/**
 * Download the whole campaign library as a zip of Markdown files plus a JSON
 * copy: a backup the GM keeps, and a way to take the campaign elsewhere.
 * Read-only: exporting never changes the campaign.
 */
export default function CampaignExportCard({ campaignId }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const exportCampaign = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { fileName, skipped } = await downloadCampaignExport(campaignId, {
        onProgress: ({ label }) => setProgress(label),
      });
      setMessage(skipped.length
        ? `Saved ${fileName}. Could not read: ${skipped.join(', ')}. Try again later for those.`
        : `Saved ${fileName}.`);
    } catch (failure) {
      setError('Could not export this campaign. Check your connection and try again.');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  return (
    <section className="rq-campaign-doc" aria-labelledby="rq-campaign-export-title" data-testid="campaign-export-card">
      <div className="rq-campaign-doc__copy">
        <p className="rq-campaign-doc__eyebrow"><Archive size={14} aria-hidden="true" /> Backup</p>
        <h2 id="rq-campaign-export-title">Export your campaign</h2>
        <p>Download quests, NPCs, places, notes, encounters, handouts and world notes as readable Markdown files, with a full JSON copy. It opens in Obsidian, Notion or any text editor.</p>
      </div>
      <div className="rq-campaign-doc__actions">
        <button type="button" className="campaign-button" onClick={exportCampaign} disabled={busy} data-testid="campaign-export-button">
          <Download size={15} aria-hidden="true" /> {busy ? `Exporting${progress ? `: ${progress}` : ''}…` : 'Export campaign (.zip)'}
        </button>
      </div>
      {message && <p className="rq-campaign-doc__note" role="status">{message}</p>}
      {error && <p className="rq-campaign-doc__error" role="alert">{error}</p>}
    </section>
  );
}
