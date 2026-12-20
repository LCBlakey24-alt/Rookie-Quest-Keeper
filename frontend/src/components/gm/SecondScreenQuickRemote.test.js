import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { publishCampaignDisplayStateWithStatus as save } from '@/lib/liveDisplayPublishStatus';
import { openDisplayAndReport } from '@/lib/openDisplayWindow';
import SecondScreenQuickRemote from './SecondScreenQuickRemote';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/liveDisplayPublishStatus', () => ({ publishCampaignDisplayStateWithStatus: jest.fn() }));
jest.mock('@/lib/openDisplayWindow', () => ({ openDisplayAndReport: jest.fn() }));
jest.mock('./PlayerDisplayDeliveryStatus', () => ({ campaignId }) => <div data-testid="status">{campaignId}</div>);

const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const next = 'Send Next Reveal';
const show = () => render(<SecondScreenQuickRemote campaignId="c1" />);

beforeEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
  save.mockResolvedValue({ remoteSynced: true });
});

test.each([['Open TV', 'standing-tv'], ['Open Table', 'virtual-table']])(
  '%s opens during the click, without writing a blank or replacing combat even when blocked', async (action, target) => {
    openDisplayAndReport.mockResolvedValue({ opened: false });
    show();
    click(action);
    expect(openDisplayAndReport).toHaveBeenCalledWith(expect.stringContaining('/player-display/c1?target=' + target), toast);
    expect(save).not.toHaveBeenCalled();
    await act(async () => {});
    expect(toast.success).not.toHaveBeenCalled();
  },
);

test('only an explicit Clear publishes a blank, and a failed clear offers a manual check', async () => {
  show();
  save.mockResolvedValueOnce({ remoteSynced: false });
  await act(async () => { click('Clear'); });
  expect(save).toHaveBeenCalledWith('c1', expect.objectContaining({ mode: 'blank' }));
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.warning).toHaveBeenCalledWith('Remote update not confirmed', { description: expect.stringMatching(/check/i) });
  expect(JSON.stringify(toast.warning.mock.calls)).not.toMatch(/will catch up/i);
});

test('cycling through every reveal starts again at the first scene and never sends a test card', async () => {
  show();
  for (const title of [
    'The Scene Begins', 'On the Move', 'Something Has Been Found', 'A Decision Awaits',
    'Short Break', 'Until Next Time', 'The Scene Begins',
  ]) {
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(title);
    await act(async () => { click(next); });
    expect(save).toHaveBeenLastCalledWith('c1', expect.objectContaining({ payload: expect.objectContaining({ title }) }));
  }
});

test('a failed send keeps the same preset until confirmed, without claiming delivery', async () => {
  show();
  expect(screen.getByTestId('status')).toHaveTextContent('c1');
  click('Table Screen');
  expect(button('Table Screen')).toHaveAttribute('aria-pressed', 'true');
  save.mockResolvedValueOnce({ remoteSynced: false });
  await act(async () => { click(next); });
  expect(screen.getByText('The Scene Begins')).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => { click(next); });
  for (const [, state] of save.mock.calls) {
    expect(state.payload).toMatchObject({ display_target: 'virtual-table', title: 'The Scene Begins' });
  }
  expect(screen.getByText('On the Move')).toBeVisible();
  expect(toast.success).toHaveBeenCalledWith('Reveal saved to Player Display', expect.any(Object));
});

test('preset buttons, test and clear wait for the outstanding write', async () => {
  let answer;
  save.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  show();
  click('Show Presets');
  expect(button('Hide Presets')).toHaveAttribute('aria-expanded', 'true');
  click(next);
  for (const name of ['Test Screen', 'Clear', 'Send The Scene Begins']) {
    expect(button(name)).toBeDisabled();
    click(name);
  }
  expect(save).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => { answer({ remoteSynced: true }); });
  expect(button(next)).toBeEnabled();
});

test('session tools remain in flow and do not share any scene', () => {
  const requests = ['rq-dice-open', 'rook-assistant-open', 'rook-feedback-open'].map(type => {
    const listener = jest.fn();
    window.addEventListener(type, listener, { once: true });
    return listener;
  });
  show();
  for (const label of ['Dice', 'Ask Rook', 'Feedback']) click(label);
  for (const listener of requests) expect(listener).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});

test.each(['conflict', 'staleAccount', 'pendingNewer', 'unconfirmed'])(
  'a %s response cannot skip a reveal', async reason => {
    show();
    save.mockResolvedValueOnce({ remoteSynced: false, [reason]: true });
    await act(async () => { click(next); });
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText('The Scene Begins')).toBeVisible();
    if (reason === 'staleAccount') expect(toast.warning).not.toHaveBeenCalled();
  },
);

test('a thrown error leaves the next action available', async () => {
  show();
  save.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { click(next); });
  expect(button(next)).toBeEnabled();
  expect(screen.getByText('The Scene Begins')).toBeVisible();
  expect(toast.error).toHaveBeenCalled();
});

test('changing campaigns resets the selected target and ignores the previous reply', async () => {
  let answer;
  save.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  const view = show();
  click('Table Screen');
  click(next);
  view.rerender(<SecondScreenQuickRemote campaignId="c2" />);
  expect(button('TV / Projector')).toHaveAttribute('aria-pressed', 'true');
  expect(button(next)).toBeEnabled();
  await act(async () => { answer({ remoteSynced: true }); });
  expect(screen.getByText('The Scene Begins')).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
});
