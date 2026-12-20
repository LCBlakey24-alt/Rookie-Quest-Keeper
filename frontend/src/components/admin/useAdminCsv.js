import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { getAuthToken, sessionSubject } from '@/lib/auth';

const feedbackHeader = 'id,created_at,username,category,area,priority,status,page_path,title,message,admin_notes';
const columns = {
  users: 'username,email,created_at,character_count,owned_campaign_count,joined_campaign_count,feedback_count,review_count',
  campaigns: 'id,name,dm_user_id,system,rules_edition,setting,player_count,created_at,updated_at',
  testing: feedbackHeader,
  feedback: feedbackHeader,
};

async function checkFile(response, kind) {
  const blob = response.data;
  if (response.status !== 200 || !(blob instanceof Blob) || !/^text\/csv(?:;|$)/i.test(blob.type) || !blob.size) {
    throw new Error('Missing CSV response');
  }
  // A proxy can return the app shell with a 200. Read only the edges so
  // the rest of a large file stays in browser-managed storage.
  const [start, end] = await Promise.all([blob.slice(0, 256).text(), blob.slice(-1).text()]);
  if (start.split(/\r?\n/, 1)[0] !== columns[kind] || end !== '\n') {
    throw new Error('Unexpected CSV format');
  }
  return blob;
}

function offerFile(blob, filename) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    // Allow Safari time to start consuming the file.
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export default function useAdminCsv() {
  const inFlight = useRef(null);
  const [exportingKind, setExportingKind] = useState('');
  useEffect(() => () => inFlight.current?.abort(), []);

  const downloadCsv = async (kind) => {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setExportingKind(kind);
    try {
      const token = getAuthToken();
      const account = sessionSubject(token);
      if (!account || !Object.hasOwn(columns, kind)) throw new Error('Invalid export');
      const feedback = kind === 'testing' || kind === 'feedback';
      const response = await apiClient.get('/admin/export/' + (feedback ? 'feedback' : kind) + '.csv', {
        rqkExpectedAccount: account,
        responseType: 'blob',
        signal: controller.signal,
        ...(feedback ? { params: { kind } } : {}),
      });
      const blob = await checkFile(response, kind);
      if (controller.signal.aborted || getAuthToken() !== token) return;
      offerFile(blob, 'rook-' + (kind === 'testing' ? 'testing-notes' : kind) + '.csv');
      toast.success('CSV ready. Check your downloads.');
      if (feedback) {
        const label = kind === 'testing' ? 'Testing notes' : 'Feedback';
        // The browser can confirm handing off a file, but only the user
        // can confirm that it reached their device.
        apiClient.post('/admin/audit-log', {
          action: label + ' CSV prepared',
          area: kind === 'testing' ? 'testing_notes' : 'feedback',
          target_id: '', target_label: label + ' export',
          detail: 'CSV sent to the browser',
        }, { rqkExpectedAccount: account }).catch(() => {});
      }
    } catch {
      if (!controller.signal.aborted) toast.error('Could not prepare the CSV. Check your connection and try again.');
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setExportingKind('');
    }
  };
  return { exportingKind, downloadCsv };
}
