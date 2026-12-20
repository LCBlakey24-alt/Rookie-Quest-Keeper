import apiClient from '@/lib/apiClient';
import { getAuthToken, sessionSubject } from '@/lib/auth';

// Resolve only the link needed for this roll. The API still verifies ownership
// and campaign membership when the event is saved.
export const rollOwner = () => sessionSubject(getAuthToken());

export function linkedCharacter(character, id, owner) {
  if (!id || !owner || character?.id !== id || (character.user_id && character.user_id !== owner)) return null;
  return {
    characterId: id,
    characterName: character.name || character.character_name || 'Player Character',
    campaignId: character.campaign_id || character.campaignId || character.campaign?.id || character.current_campaign_id || '',
  };
}

export async function readRollCharacter(id, owner) {
  if (!owner || !id || rollOwner() !== owner) return null;
  const response = await apiClient.get('/characters/' + encodeURIComponent(id), {
    rqkExpectedAuthScope: 'user:' + owner.toLowerCase(),
  });
  if (rollOwner() !== owner) return null;
  return linkedCharacter(response.data, id, owner);
}
