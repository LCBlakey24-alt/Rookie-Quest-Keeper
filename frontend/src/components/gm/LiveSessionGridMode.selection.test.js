import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import LiveSessionGridMode from './LiveSessionGridMode';
import { requestDiceOpen } from '@/lib/diceOpenRequest';
jest.mock('@/lib/diceOpenRequest', () => ({ requestDiceOpen: jest.fn() }));

jest.mock('./LiveEncounterLauncher', () => () => <div>Encounter launcher</div>);
// The Run screen's quest panel loads quests over the network; this suite is
// about choosing tools, so it is stubbed like the encounter launcher.
jest.mock('./LiveActiveQuests', () => () => null);

describe('Live Play wax-seal navigation', () => {
  beforeEach(() => localStorage.clear());

  test('the in-flow Dice tool opens the shared chooser and preserves quick rolls', () => {
    const onRollDice = jest.fn();
    render(<LiveSessionGridMode campaignId="dice-test" onRollDice={onRollDice} renderTool={() => null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dice', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Dice styles and custom rolls' }));
    expect(requestDiceOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'D20', exact: true }));
    expect(onRollDice).toHaveBeenCalledWith('1d20', 'D20');
  });


  test('shows the next prepared encounter and jumps straight to Encounter Review', () => {
    render(
      <LiveSessionGridMode
        campaignId="hollowmere"
        players={[{ id: 'rina', name: 'Rina' }, { id: 'josh', name: 'Josh' }, { id: 'orren', name: 'Orren' }]}
        scenarios={[
          { id: 'archive', name: 'Old boss', legacy: true },
          { id: 'hm02', name: 'HM-02 — Breeding Gallery', live_ready: true, planned_encounter_order: 2 },
          { id: 'hm01', name: 'HM-01 — Ceiling Skitter Ambush (TONIGHT)', live_ready: true, planned_encounter_order: 1 },
        ]}
        renderTool={name => <div>Tool: {name}</div>}
      />,
    );
    expect(screen.getByText('HM-01 — Ceiling Skitter Ambush')).toBeInTheDocument();
    expect(screen.getByText('3 characters')).toBeInTheDocument();
    expect(screen.getByText('2 prepared battles')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Review & run encounter/i }));
    expect(screen.getByTestId('live-tool-combat')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Encounter launcher')).toBeInTheDocument();
  });

  test('the Run screen offers one compact quick-access row that opens each tool', () => {
    render(<LiveSessionGridMode campaignId="quick-row" renderTool={name => <div>Tool: {name}</div>} />);
    const row = screen.getByRole('navigation', { name: 'Quick access' });
    const labels = Array.from(row.querySelectorAll('button')).map(button => button.textContent.trim());
    expect(labels).toEqual(['Quests', 'Encounters', 'NPCs', 'Quick Notes', 'Dice', 'Maps', 'Handouts', 'Rules']);
    fireEvent.click(within(row).getByRole('button', { name: 'Handouts' }));
    expect(screen.getByText('Tool: handouts')).toBeInTheDocument();
  });

  test('ignores malformed stored recent tools without crashing the session', () => {
    localStorage.setItem('gm.liveMode.recent.bad-recent', '{"unexpected":true}');
    render(<LiveSessionGridMode campaignId="bad-recent" renderTool={name => <div>{name}</div>} />);
    expect(screen.getByTestId('live-session-grid')).toBeInTheDocument();
  });

  test('only the selected tool is marked current and selection changes without leaving the page', () => {
    render(
      <LiveSessionGridMode
        campaignId="wax-test"
        renderTool={(name) => <div>Tool: {name}</div>}
      />,
    );
    const run = screen.getByTestId('live-tool-overview');
    const quests = screen.getByTestId('live-tool-story');
    expect(run).toHaveAttribute('aria-current', 'page');
    expect(quests).not.toHaveAttribute('aria-current');
    fireEvent.click(quests);
    expect(quests).toHaveClass('is-active');
    expect(quests).toHaveAttribute('aria-current', 'page');
    expect(run).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Tool: story')).toBeInTheDocument();
  });
});
