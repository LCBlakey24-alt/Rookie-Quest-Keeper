import React, { useState } from 'react';
import { Send } from 'lucide-react';
import { toast } from 'sonner';

import apiClient from '@/lib/apiClient';
import { campaignCopyRequest } from './campaignCopy';

/**
 * "Send to campaign" on a Workshop library card for a monster, NPC or custom
 * rule. Lists the GM's own campaigns and copies the entry into the chosen
 * one. The copy is separate: editing the library entry later doesn't change it.
 */
export default function SendToCampaign({ type, item, buttonStyle, selectStyle }) {
  const [open, setOpen] = useState(false);
  const [campaigns, setCampaigns] = useState(null);
  const [campaignId, setCampaignId] = useState('');
  const [sending, setSending] = useState(false);

  const openPicker = async () => {
    setOpen(true);
    if (campaigns) return;
    try {
      const response = await apiClient.get('/campaigns');
      const rows = Array.isArray(response?.data) ? response.data : (response?.data?.campaigns || []);
      const own = rows.filter((campaign) => campaign?.id);
      setCampaigns(own);
      if (own.length === 1) setCampaignId(own[0].id);
    } catch {
      setCampaigns([]);
      toast.error('Could not load your campaigns.');
    }
  };

  const send = async () => {
    const request = campaignCopyRequest(type, item, campaignId);
    if (!request) {
      toast.error(type === 'custom_rule' ? 'Add the rule text before sending it.' : 'Choose a campaign first.');
      return;
    }
    setSending(true);
    try {
      await apiClient.post(request.url, request.body);
      const campaign = (campaigns || []).find((entry) => entry.id === campaignId);
      toast.success(`Copied "${item.name}" to ${campaign?.name || 'the campaign'}'s ${request.place}.`);
      setOpen(false);
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Could not send it to the campaign.');
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={openPicker} style={buttonStyle} data-testid={`hb-send-${item.id}`}>
        <Send size={13} aria-hidden="true" /> Send to campaign
      </button>
    );
  }

  if (campaigns && campaigns.length === 0) {
    return <span role="status" style={{ fontSize: 12, alignSelf: 'center' }}>You have no campaigns to send it to yet.</span>;
  }

  return (
    <span style={{ display: 'flex', flex: '1 1 360px', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
      <select
        value={campaignId}
        onChange={(event) => setCampaignId(event.target.value)}
        style={{ ...selectStyle, width: 'auto', flex: '0 1 220px', minWidth: 160, maxWidth: 240 }}
        aria-label={`Campaign to send ${item.name || 'this entry'} to`}
        disabled={!campaigns}
        data-testid={`hb-send-campaign-${item.id}`}
      >
        <option value="">{campaigns ? 'Choose a campaign' : 'Loading…'}</option>
        {(campaigns || []).map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name || 'Untitled campaign'}</option>)}
      </select>
      <button type="button" onClick={send} disabled={sending || !campaignId} style={buttonStyle} data-testid={`hb-send-confirm-${item.id}`}>
        {sending ? 'Sending…' : 'Send copy'}
      </button>
      <button type="button" onClick={() => setOpen(false)} style={buttonStyle}>Cancel</button>
    </span>
  );
}
