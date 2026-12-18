import React, { useState } from 'react';
import QuestManagerV3 from './QuestManagerV3';
import LiveQuestRunnerV2 from './LiveQuestRunnerV2';
import QuestPlayerSharingPanel from './QuestPlayerSharingPanel';

// Compatibility shim: older dashboard/live-play code still imports StoryArcTracker.
// Prep gets the full linked-content workspace. Live Play gets a deliberately
// smaller quest runner that only exposes table-speed actions.
export default function StoryArcTracker(props) {
  // Bumped when a quest is created or deleted so the sharing panel reloads.
  const [questsVersion, setQuestsVersion] = useState(0);
  if (!props.onOpenTab) return <LiveQuestRunnerV2 campaignId={props.campaignId} />;
  return (
    <>
      <QuestPlayerSharingPanel key={questsVersion} campaignId={props.campaignId} />
      <QuestManagerV3 {...props} onQuestsChange={() => setQuestsVersion(version => version + 1)} />
    </>
  );
}
