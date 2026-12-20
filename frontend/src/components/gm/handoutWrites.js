import { validHandout } from './useGMHandouts';
import apiClient from '@/lib/apiClient';

export function handoutDraft(item = {}) {
  return {
    title: item.title || '', content: item.content || '', category: item.category || 'lore',
    image_url: item.image_url || (item.attachment_type?.startsWith('image/') ? item.attachment_url : '') || '',
    attachment_url: item.attachment_url || item.image_url || '',
    attachment_type: item.attachment_type || (item.image_url ? 'image/upload' : ''),
    attachment_name: item.attachment_name || '', allow_player_sharing: item.allow_player_sharing !== false,
  };
}

const online = reply => !reply?.rqkOffline && reply?.headers?.['x-rqk-offline-cache'] !== '1';
const config = owner => ({ rqkExpectedAuthScope: owner.toLowerCase() });
const version = item => ({ expected_updated_at: item.updated_at ?? null });

export async function writeHandout(campaignId, owner, draft, original = {}) {
  const values = { ...handoutDraft(draft), title: draft.title.trim(), content: draft.content.trim(),
    category: draft.category.trim().toLowerCase() || 'clue' };
  const root = `/campaigns/${campaignId}/handouts`;
  const reply = original.id
    ? await apiClient.put(root + '/' + encodeURIComponent(original.id), { ...values, ...version(original) }, config(owner))
    : await apiClient.post(root, values, config(owner));

  const saved = reply?.data;
  if (!online(reply) || ![200, 201].includes(reply?.status)
    || !validHandout(saved, campaignId) || (original.id && original.id !== saved.id)
    || saved.campaign_id !== campaignId || typeof saved.updated_at !== 'string' || !saved.updated_at.trim()
    || saved.updated_at === original.updated_at || Object.keys(values).some(key => saved[key] !== values[key])) {
    throw new Error('Invalid handout receipt');
  }
  return saved;
}

export async function deleteHandout(campaignId, owner, original) {
  const reply = await apiClient.delete(`/campaigns/${campaignId}/handouts/${encodeURIComponent(original.id)}`,
    { ...config(owner), data: version(original) });
  const { message, deleted_deliveries: count } = reply?.data || {};
  if (reply?.status !== 200 || !online(reply) || (owner === 'preview'
    ? message !== 'Deleted from the preview.'
    : message !== 'Handout deleted' || !Number.isSafeInteger(count) || count < 0)) {
    throw new Error('Invalid deletion receipt');
  }
}
