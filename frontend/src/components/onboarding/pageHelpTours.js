// Short, opt-in page guides opened from the top-bar Help button.
// Pages stay lean; the "how does this work?" text lives here instead.
// Each step points at a selector. Steps whose target is not on screen are
// skipped when the tour opens; a step with no target shows as a centred card.

const NAV = '.rqk-app-rail-nav';
const CONTENT = '.rqk-app-shell-content';
const HELP = '[data-testid="page-help-button"]';

const helpStep = {
  title: 'Help is always here',
  body: 'Tap this any time to replay the guide for the page you are on.',
  target: HELP,
};

const TOURS = [
  {
    id: 'home',
    match: (p) => p === '/home',
    title: 'Home',
    steps: [
      { title: 'Jump back in', body: 'Your latest character and campaign, one tap away.', target: '[data-testid="home-jump-back-in"]' },
      { title: 'The wheel', body: 'Tap a section to open it. On a tablet or computer, turn the wheel or point at a section to see its details alongside.', target: '.rqk-home-hub' },
      { title: 'Change the view', body: 'Switch between the wheel and a simple list.', target: '[data-testid="home-hub-view-toggle"]' },
      { title: 'Get around', body: 'Characters, Campaigns, Homebrew and Community are always one tap away.', target: NAV },
      helpStep,
    ],
  },
  {
    id: 'character-new',
    match: (p) => p.startsWith('/characters/new'),
    title: 'Create Character',
    steps: [
      { title: 'One step at a time', body: 'Pick species, class, background, scores and gear in order. You can go back to any step without losing your choices.', target: CONTENT },
      { title: 'Swipe between steps', body: 'On a phone, swipe left for the next step and right to go back. Next and Previous do the same.', target: '.full-creator-panel' },
      { title: 'Playing in a campaign?', body: 'Choose the campaign at the top to unlock your GM’s homebrew options.', target: '[data-testid="creator-campaign-picker"]' },
      { title: 'Review, then save', body: 'The last step shows the finished character. Save it to open the sheet.' },
      helpStep,
    ],
  },
  {
    id: 'character-import',
    match: (p) => p.startsWith('/characters/import'),
    title: 'Import Character',
    steps: [
      { title: 'Bring a character in', body: 'Upload an existing sheet. You can check and fix everything before it is saved.', target: CONTENT },
      { title: 'Homebrew is kept', body: 'Homebrew names and unusual options are kept as written wherever possible. Nothing from the scan is saved until you press save.' },
      helpStep,
    ],
  },
  {
    id: 'character-edit',
    match: (p) => /^\/characters\/[^/]+\/edit$/.test(p),
    title: 'Edit Character',
    steps: [
      { title: 'Change any choice', body: 'Edit uses the same steps as Create Character. Save when you are done; nothing changes until then.', target: CONTENT },
      helpStep,
    ],
  },
  {
    id: 'characters',
    match: (p) => p === '/characters',
    title: 'My Characters',
    steps: [
      { title: 'Make or bring in a character', body: 'Create Character builds a new one step by step. Import brings in a sheet you already have.', target: '.characters-library-actions, .library-page-actions' },
      { title: 'Your characters', body: 'Open Sheet to play. Edit changes choices like class or spells.', target: '.characters-card-grid, .library-page-empty' },
      helpStep,
    ],
  },
  {
    id: 'campaigns',
    match: (p) => p === '/campaigns',
    title: 'My Campaigns',
    steps: [
      { title: 'Start or join', body: 'Create a campaign to run one as GM, or enter a join code from your GM to play. Import Word builds a campaign from the campaign template.', target: '.campaigns-library-actions, .library-page-actions' },
      { title: 'Notes and handouts', body: 'My Notes keeps your own notes. Received Handouts shows what your GMs have sent you.', target: '.campaign-player-tools-actions' },
      { title: 'Campaigns you run', body: 'Open a campaign to prep it or start Live Play.', target: '.campaign-library-card, .campaign-library-empty' },
      { title: 'Campaigns you play in', body: 'Games you have joined as a player are listed here.', target: '.campaigns-joined-section' },
      helpStep,
    ],
  },
  {
    id: 'gm-campaign',
    match: (p) => /^\/campaign\/[^/]+$/.test(p),
    title: 'Campaign',
    steps: [
      { title: 'Creation Mode', body: 'Build the campaign library at your own pace: quests, people, places, maps and encounters.', target: '[data-testid="campaign-mode-creation"]' },
      { title: 'Live Play Mode', body: 'The lighter screen for the table: look things up, run encounters and note what changes.', target: '[data-testid="campaign-mode-live"]' },
      { title: 'Same campaign, two views', body: 'Switch between modes at any time. Live Play works with any quest or encounter, so you never need a fixed session plan.', target: '.rqk-campaign-mode-grid' },
      { title: 'Prep here, play in Live Play', body: 'This page is your campaign library: quests, people, places, maps and encounters. Live Play is the lighter screen you use at the table.', target: '.gm-dashboard-header' },
      { title: 'Sections', body: 'Each section holds one kind of record. Everything you save here can be used in Live Play.', target: '.campaign-dashboard-nav' },
      { title: 'Workspace', body: 'The open section appears here.', target: '.campaign-dashboard-workspace' },
      { title: 'Bring a campaign in at once', body: 'Fill the Word template yourself, or copy the AI prompt and give it to an assistant with your notes.', target: '[data-testid="campaign-document-card"]' },
      { title: 'Upload puts it all in place', body: 'People, places, quests, loot, handouts, story arcs and dates each go to their section, with quests linked. Nothing already saved is replaced.', target: '[data-testid="campaign-document-upload"]' },
      { title: 'At the table', body: 'Shortcuts to the tools you reach for during play: NPC stats, combat, calendar, notes and maps.', target: '.campaign-home-session-rail' },
      { title: 'Run the session', body: 'Open Live Play when the table starts.', target: '.gm-header-actions' },
      helpStep,
    ],
  },
  {
    id: 'player-campaign',
    match: (p) => p.startsWith('/player/campaign/') || p.startsWith('/mobile/'),
    title: 'Campaign',
    steps: [
      { title: 'Your campaign', body: 'See your character, handouts and quests your GM has shared.', target: '.player-campaign-header' },
      { title: 'Tabs', body: 'Switch between what your GM has shared with the party.', target: '.player-campaign-tabs' },
      helpStep,
    ],
  },
  {
    id: 'homebrew',
    match: (p) => p === '/homebrew',
    title: 'Homebrew',
    steps: [
      { title: 'Pick what to make', body: 'Choose a type: subclass, species, item, monster, NPC, rule and more. Hover a type for what it covers.', target: '[data-testid^="hb-type-"]' },
      { title: 'Use a template', body: 'Download the template, write under each heading, then upload it. It fills the draft straight away, with no AI.', target: '[data-testid="hb-download-template-btn"], .hb-start-summary' },
      { title: 'Or paste rough notes', body: 'Paste notes and press Parse with Rook to sort them into fields. You can also type straight into the draft.', target: '[data-testid="hb-paste-text"]' },
      { title: 'Tip: write formulas', body: 'Lines like “Scarab Charges = Warlock level” become trackers on the character sheet.', target: '[data-testid="hb-paste-text"]' },
      { title: 'Rook can fill gaps', body: 'If fields are missing, Rook can suggest them. Check them before you save.', target: '[data-testid="hb-complete-draft-btn"]' },
      { title: 'Save to your library', body: 'Your library is private to you. Use Send to campaign on a saved monster, NPC or rule to use it in prep and at the table.', target: '[data-testid="hb-save-btn"]' },
      helpStep,
    ],
  },
  {
    id: 'community',
    match: (p) => p === '/community',
    title: 'Community',
    steps: [
      { title: 'Shared creations', body: 'Browse homebrew other players have chosen to share.', target: CONTENT },
      helpStep,
    ],
  },
  {
    id: 'account',
    match: (p) => p === '/account',
    title: 'Account',
    steps: [
      { title: 'Your profile', body: 'Change your name, email and password here.', target: '[data-testid="save-profile-btn"], .account-settings-panel' },
      { title: 'Dice', body: 'Choose how dice look and roll.', target: '[data-testid="dice-roller-settings"]' },
      { title: 'Privacy and deleting', body: 'Download your data or delete your account at the bottom of the page.', target: '[data-testid="delete-account-btn"]' },
      helpStep,
    ],
  },
  {
    id: 'admin',
    match: (p) => p === '/admin',
    title: 'Admin',
    steps: [
      { title: 'Admin', body: 'Site stats, reviews and templates. Only admins can see this page.', target: '[data-testid="admin-mission-control-page"]' },
      helpStep,
    ],
  },
];

// The character sheet sits outside the app frame, so it opens this guide
// from its own settings menu rather than the frame's Help button.
export const CHARACTER_SHEET_TOUR = {
  id: 'character-sheet',
  title: 'Character Sheet',
  steps: [
    { title: 'Hit points, initiative, AC', body: 'Tap Hit Points to take damage, heal or rest. Tap Initiative to roll it.', target: '.hex-sheet__vitals, .hex-board__vitals' },
    { title: 'Tap to roll', body: 'Tap any ability, saving throw or skill to roll it.', target: '.hex-board__abilities' },
    { title: 'Everything else', body: 'Actions, magic, equipment, traits and notes sit in the tabs here.', target: '.hex-board__panel' },
    { title: 'The wheel', body: 'Tap a section to open it. Tap a score or skill to roll; the centre opens the dice.', target: '.hex-sheet__wheel-area' },
    { title: 'Find your way back', body: 'Back returns to the wheel you came from.', target: '[data-testid="hex-crumbs"], .hex-sheet__trail' },
    { title: 'Level up and notes', body: 'Level Up walks you through the new level. Notes keeps your own notes on this character.', target: '.hex-sheet__footer' },
    { title: 'Settings', body: 'Edit the character, open the classic sheet, change the colour theme or replay this guide.', target: '[data-testid="hex-settings"]' },
  ],
};

// Live Play is outside the app frame too; its header has its own Help button.
export const LIVE_PLAY_TOUR = {
  id: 'live-play',
  title: 'Live Play',
  steps: [
    { title: 'Your tools', body: 'Party, NPCs, encounters, notes, maps and more. Find a tool searches them all.', target: '.rqk-tool-rail, .rqk-live-grid__phone-bar' },
    { title: 'At the table', body: 'The party at a glance and what comes next. Open encounters to start a prepared battle.', target: '.rqk-live-grid__run' },
    { title: 'Player display', body: 'Check whether a player screen has confirmed the latest reveal. Dismiss the fullscreen prompt on the TV to start.', target: '[data-testid="player-display-delivery-status"]' },
    { title: 'Send to the players', body: 'Quick reveals, NPCs and maps go to the players’ screen from here.', target: '[data-testid="live-second-screen-dock"]' },
    { title: 'Story focus', body: 'Open it to see the current quest, story beat and checkpoints.', target: '.rqk-live-page__story-utility' },
    { title: 'Ask for a party roll', body: 'Pick a check like Perception or Stealth. It appears on the players’ screen so everyone knows what to roll.', target: '[data-testid="group-check-request-panel"]' },
    { title: 'Session controls', body: 'Roll a D20, ask Rook, go back to Creation Mode, or end the session and review what changed. On a phone, the last two sit under More.', target: '.rqk-live-page__actions' },
  ],
};

const FALLBACK = {
  id: 'page',
  title: 'This page',
  steps: [
    { title: 'Get around', body: 'Use the menu to move between Home, Characters, Campaigns, Homebrew and Community.', target: NAV },
    helpStep,
  ],
};

export function getPageHelpTour(pathname = '') {
  const path = String(pathname || '').replace(/\/+$/, '') || '/';
  return TOURS.find((tour) => tour.match(path)) || FALLBACK;
}

export const PAGE_HELP_TOURS = TOURS;
