import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import apiClient from '@/lib/apiClient';

/** Campaigns the player has joined and is active in, as { id, name }. */
export function activeJoinedCampaigns(list) {
  const rows = Array.isArray(list) ? list : Array.isArray(list?.campaigns) ? list.campaigns : [];
  return rows
    .filter((row) => row?.id && String(row.member_status || 'active').toLowerCase() === 'active')
    .map((row) => ({ id: String(row.id), name: row.name || 'Untitled campaign' }));
}

/**
 * "Campaign homebrew" picker for Create Character.
 *
 * A GM's campaign homebrew (races, classes, spells and so on) is only offered
 * to a player inside that campaign, through `?campaign_id=`. Most ways into
 * the creator don't carry it, so a linked player never saw their GM's
 * options. This lets them choose the campaign here. It only changes the URL;
 * the creator already loads the campaign's options from it.
 *
 * Hidden when the player has joined no campaigns.
 */
export default function CreatorCampaignPicker({ campaignId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [campaigns, setCampaigns] = useState([]);

  useEffect(() => {
    let cancelled = false;
    apiClient.get('/campaign-invites/joined/list')
      .then((response) => { if (!cancelled) setCampaigns(activeJoinedCampaigns(response?.data)); })
      .catch(() => { if (!cancelled) setCampaigns([]); });
    return () => { cancelled = true; };
  }, []);

  if (!campaigns.length) return null;

  const choose = (nextId) => {
    const params = new URLSearchParams(location.search);
    if (nextId) params.set('campaign_id', nextId);
    else params.delete('campaign_id');
    const query = params.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true });
  };

  const known = campaigns.some((campaign) => campaign.id === campaignId);

  return (
    <section className="full-creator-progress-card" aria-label="Campaign homebrew" data-testid="creator-campaign-picker">
      <div className="full-creator-form-grid">
        <label>
          <span>Campaign homebrew</span>
          <select value={known ? campaignId : ''} onChange={(event) => choose(event.target.value)} data-testid="creator-campaign-select">
            <option value="">None: core rules and my homebrew</option>
            {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
          </select>
        </label>
      </div>
      <p>Building for a campaign? Choose it to add your GM's homebrew options to the lists below.</p>
    </section>
  );
}
