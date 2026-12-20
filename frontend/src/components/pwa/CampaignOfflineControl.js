import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, HardDrive, RefreshCw, Trash2, WifiOff, X } from 'lucide-react';
import { toast } from 'sonner';
import { getOfflineDataScope } from '@/offline/offlineApiCache';
import {
  deleteCampaignOfflinePack,
  downloadCampaignOfflinePack,
  formatOfflinePackAge,
  getCampaignOfflinePack,
} from '@/offline/offlineCampaignPack';
import {
  deletePlayerOfflinePack,
  downloadPlayerOfflinePack,
  getPlayerOfflinePack,
} from '@/offline/offlinePlayerCampaignPack';
import '@/styles/offlineCampaignControl.css';

export function campaignContextFromPath(pathname = '') {
  const gmMatch = pathname.match(/^\/(?:campaign|gm-screen)\/([^/?#]+)/);
  if (gmMatch) return { campaignId: decodeURIComponent(gmMatch[1]), audience: 'gm' };

  const playerMatch = pathname.match(/^\/player\/campaign\/([^/?#]+)/)
    || pathname.match(/^\/mobile\/([^/?#]+)/);
  if (playerMatch) return { campaignId: decodeURIComponent(playerMatch[1]), audience: 'player' };

  return { campaignId: '', audience: '' };
}

function useCampaignContext() {
  const [context, setContext] = useState(() => campaignContextFromPath(window.location.pathname));

  useEffect(() => {
    let previous = window.location.pathname;
    const timer = window.setInterval(() => {
      if (window.location.pathname === previous) return;
      previous = window.location.pathname;
      setContext(campaignContextFromPath(previous));
    }, 600);
    return () => window.clearInterval(timer);
  }, []);

  return context;
}

export default function CampaignOfflineControl() {
  const { campaignId, audience } = useCampaignContext();
  const [scope, setScope] = useState(getOfflineDataScope);
  useEffect(() => {
    const update = () => setScope(getOfflineDataScope());
    window.addEventListener('storage', update);
    window.addEventListener('rqk:auth-scope-changed', update);
    return () => {
      window.removeEventListener('storage', update);
      window.removeEventListener('rqk:auth-scope-changed', update);
    };
  }, []);
  return <OfflinePanel key={JSON.stringify([scope, campaignId, audience])}
    scope={scope} campaignId={campaignId} audience={audience} />;
}

function OfflinePanel({ scope, campaignId, audience }) {
  const playerMode = audience === 'player';
  const [open, setOpen] = useState(false);
  const [pack, setPack] = useState(null);
  const [loadingPack, setLoadingPack] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(null);
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    setLoadFailed(false);
    setPack(null);
    if (!scope || !campaignId || !audience) return;
    let cancelled = false;
    setLoadingPack(true);
    const loader = playerMode ? getPlayerOfflinePack : getCampaignOfflinePack;
    loader(campaignId)
      .then(value => { if (!cancelled) setPack(value); })
      .catch(() => { if (!cancelled) setLoadFailed(true); })
      .finally(() => { if (!cancelled) setLoadingPack(false); });
    return () => { cancelled = true; };
  }, [audience, campaignId, playerMode, retry, scope]);

  useEffect(() => {
    const openOnRequest = () => {
      const active = campaignContextFromPath(window.location.pathname);
      if (active.campaignId === campaignId && active.audience === audience) setOpen(true);
    };
    window.addEventListener('rqk:open-offline-campaign', openOnRequest);
    return () => window.removeEventListener('rqk:open-offline-campaign', openOnRequest);
  }, [audience, campaignId]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = event => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const status = useMemo(() => {
    if (!scope) return { label: 'Sign in again', tone: 'warning' };
    if (loadingPack) return { label: 'Checking copy…', tone: 'working' };
    if (loadFailed) return { label: 'Could not check offline copy', tone: 'warning' };
    if (removing) return { label: 'Removing…', tone: 'working' };
    if (downloading) return { label: 'Downloading', tone: 'working' };
    if (!pack) return { label: 'Not downloaded', tone: 'empty' };
    if (pack.failedSections > 0) return { label: 'Partial copy', tone: 'warning' };
    return { label: 'Ready offline', tone: 'ready' };
  }, [downloading, pack, loadingPack, loadFailed, removing, scope]);

  if (!campaignId || !audience) return null;

  const download = async () => {
    if (!scope || !online || downloading || removing || scope !== getOfflineDataScope()) return;
    setDownloading(true);
    setProgress({ phase: playerMode ? 'player' : 'campaign', completed: 0, total: 1, label: 'Starting…' });
    try {
      const downloader = playerMode ? downloadPlayerOfflinePack : downloadCampaignOfflinePack;
      const next = await downloader(campaignId, {
        campaignName: pack?.campaignName,
        onProgress: setProgress,
      });
      if (scope !== getOfflineDataScope()) return;
      setPack(next);
      toast.success(next?.failedSections
        ? `Offline copy saved with ${next.failedSections} unavailable section${next.failedSections === 1 ? '' : 's'}`
        : playerMode ? 'Player campaign downloaded for offline use' : 'Campaign downloaded for offline play');
    } catch (error) {
      toast.error(error?.response?.data?.detail || error?.message || 'Could not download campaign for offline use');
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  };

  const remove = async () => {
    if (!pack || downloading || removing || scope !== getOfflineDataScope()) return;
    if (!window.confirm(`Remove the offline copy of ${pack.campaignName || 'this campaign'} from this device?`)) return;
    const remover = playerMode ? deletePlayerOfflinePack : deleteCampaignOfflinePack;
    setRemoving(true);
    try {
      const cleaned = await remover(campaignId, pack);
      if (scope !== getOfflineDataScope()) return;
      setPack(null);
      if (cleaned) toast.success('Offline campaign copy removed');
      else toast.warning('Offline copy removed. Some cached media may remain on this device.');
    } catch {
      if (scope !== getOfflineDataScope()) return;
      toast.error('Could not confirm removal. Checking your offline copy again.');
      setRetry(value => value + 1);
    } finally {
      setRemoving(false);
    }
  };

  const progressPercent = progress?.total
    ? Math.max(4, Math.min(100, Math.round((progress.completed / progress.total) * 100)))
    : 0;

  const description = !scope
    ? 'Sign in again with your own account before saving or opening offline copies.'
    : playerMode
    ? 'Keep your campaign view, character sheets, party and shared handouts on this device.'
    : 'Keep quests, NPCs, locations, encounters, notes, maps and handouts on this device. Combat state and loot can queue while offline.';

  const phaseLabel = progress?.phase === 'characters'
    ? 'Character sheets'
    : progress?.phase === 'media'
      ? 'Maps, images & attachments'
      : playerMode ? 'Player-safe campaign data' : 'Campaign data';

  // Only show the manager when deliberately opened from the campaign.
  // Offline caches, downloaded packs and background syncing remain intact.
  if (!open) return null;

  return (
    <div className="rqk-offline-control" data-open="true" data-audience={audience}>
      {open && (
        <section className="rqk-offline-card" aria-label="Offline campaign">
          <header className="rqk-offline-card__header">
            <span className="rqk-offline-card__title"><HardDrive size={16} /><strong>{playerMode ? 'Offline Player Pack' : 'Offline Campaign'}</strong></span>
            <button type="button" className="rqk-offline-icon-button" onClick={() => setOpen(false)} aria-label="Close offline campaign panel"><X size={15} /></button>
          </header>

          <div className="rqk-offline-card__body">
            <div className="rqk-offline-status-row">
              <span className={`rqk-offline-status rqk-offline-status--${status.tone}`}>
                {status.tone === 'ready' ? <CheckCircle2 size={13} /> : status.tone === 'warning' ? <AlertTriangle size={13} /> : status.tone === 'working' ? <RefreshCw size={13} className="rqk-offline-spin" /> : <Download size={13} />}
                {status.label}
              </span>
              {pack?.savedAt && <small>{formatOfflinePackAge(pack.savedAt)}</small>}
            </div>

            <div className="rqk-offline-copy">
              <strong>{loadFailed ? 'Offline storage unavailable' : pack?.campaignName || 'Save this campaign to this device'}</strong>
              <p>{description}</p>
              <p>Changes saved before account IDs were added stay on this device. They won’t sync automatically. Check the current campaign before re-entering an older change.</p>
              {scope && !pack && !loadingPack && !loadFailed && (
                <p>Older downloads without an account ID stay separate. Download again before playing offline.</p>
              )}
            </div>

            {!online && (
              <div className="rqk-offline-warning"><WifiOff size={14} /><span>Reconnect to download or refresh.</span></div>
            )}

            {downloading && progress && (
              <div className="rqk-offline-progress">
                <span><strong>{progress.label}</strong><small>{phaseLabel}</small></span>
                <div><i style={{ width: `${progressPercent}%` }} /></div>
              </div>
            )}

            {pack && !downloading && (
              <div className="rqk-offline-metrics">
                <span><strong>{pack.successfulSections || 0}</strong><small>Sections</small></span>
                <span><strong>{pack.characterIds?.length || 0}</strong><small>Characters</small></span>
                <span><strong>{pack.mediaSaved || 0}</strong><small>Media</small></span>
                <span><strong>{pack.failedSections || 0}</strong><small>Unavailable</small></span>
              </div>
            )}

            {pack?.failedSections > 0 && !downloading && (
              <details className="rqk-offline-missing">
                <summary>Show unavailable sections</summary>
                <div>
                  {(pack.sections || []).filter(section => section.status !== 'saved').map(section => (
                    <span key={section.key}><strong>{section.label}</strong><small>{section.message || 'Not available during the last download.'}</small></span>
                  ))}
                </div>
              </details>
            )}

            <div className="rqk-offline-note">
              {playerMode
                ? 'Player packs never include GM-only notes, secret NPC information, unrevealed handouts or encounter prep.'
                : 'Rook AI and deeper campaign editing still need a connection. Combat changes and collected loot can sync after reconnecting.'}
            </div>

            <div className="rqk-offline-actions">
              {loadFailed ? (
                <button type="button" className="rqk-offline-primary" onClick={() => setRetry(value => value + 1)}>Retry</button>
              ) : (
                <button type="button" className="rqk-offline-primary" onClick={download} disabled={!scope || !online || downloading || loadingPack || removing}>
                  {pack ? <RefreshCw size={14} /> : <Download size={14} />}
                  {downloading ? 'Downloading…' : pack ? 'Refresh Copy' : 'Download Campaign'}
                </button>
              )}
              {pack && !loadFailed && (
                <button type="button" className="rqk-offline-remove" onClick={remove} disabled={downloading || removing || loadingPack}><Trash2 size={14} /> Remove</button>
              )}
            </div>
          </div>
        </section>
      )}

    </div>
  );
}
