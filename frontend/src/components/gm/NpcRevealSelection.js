import React from 'react';
import { X } from 'lucide-react';
import './NpcRevealSelection.css';

// The GM's role, location and other prep fields are not portrait captions.
// Both the local screen and the remote API receive this same small payload.
export function npcPortrait(npc) {
  return {
    id: npc.id,
    name: npc.name || 'NPC',
    image_url: npc.image_url || npc.avatar_url || npc.portrait_url || npc.portraitUrl ||
      npc.imageUrl || npc.token_url || npc.character_image || npc.character_portrait || npc.image_data || '',
  };
}

export function npcWithPublicDescription(npc) {
  return { ...npcPortrait(npc), description: typeof npc.public_description === 'string' ? npc.public_description : '' };
}

export default function NpcRevealSelection({ selected, onRemove }) {
  if (!selected.length) return null;
  return (
    <div className="rqk-npc-review" role="group" aria-label="NPCs selected for reveal">
      {selected.map(npc => (
        <button key={npc.id} type="button" onClick={() => onRemove(String(npc.id))}
          aria-label={`Remove ${npc.name || 'Unnamed NPC'} from reveal`}>
          <span>{npc.name || 'Unnamed NPC'}</span>
          <X size={15} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
