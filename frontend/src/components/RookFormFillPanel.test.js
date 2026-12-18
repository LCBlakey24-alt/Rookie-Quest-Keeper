import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RookFormFillPanel, { isBlankValue } from './RookFormFillPanel';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const FIELDS = [
  { name: 'name', label: 'Name' },
  { name: 'role', label: 'Role' },
  { name: 'personality', label: 'Personality' },
];

beforeEach(() => apiClient.post.mockReset());

test('blank means empty text, whitespace, or an empty list', () => {
  expect(isBlankValue('')).toBe(true);
  expect(isBlankValue('  ')).toBe(true);
  expect(isBlankValue([])).toBe(true);
  expect(isBlankValue(undefined)).toBe(true);
  expect(isBlankValue('Mara')).toBe(false);
  expect(isBlankValue(0)).toBe(false);
});

test('fill empty boxes asks only about the blanks, without needing a prompt, and never saves', async () => {
  apiClient.post.mockResolvedValueOnce({ data: { suggestions: { role: 'Informant', personality: 'Wary' } } });
  const onApply = jest.fn();
  render(<RookFormFillPanel section="gm_npc" campaignId="camp-1" fields={FIELDS} currentValues={{ name: 'Mara Vell', role: '' }} onApply={onApply} />);

  fireEvent.click(screen.getByRole('button', { name: 'Fill 2 empty boxes' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
  const [url, body] = apiClient.post.mock.calls[0];
  expect(url).toBe('/rook/form-fill');
  expect(body.only_empty).toBe(true);
  expect(body.fields.map(field => field.name)).toEqual(['role', 'personality']);
  expect(body.current_values).toEqual({ name: 'Mara Vell', role: '' });
  expect(body.prompt).toMatch(/empty boxes/);

  expect(await screen.findByTestId('rook-suggestion-role')).toHaveTextContent('Informant');
  // Nothing reaches the form until the GM chooses it.
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('rook-form-fill-apply-all'));
  expect(onApply).toHaveBeenCalledWith({ role: 'Informant', personality: 'Wary' });
  expect(screen.queryByTestId('rook-suggestion-role')).not.toBeInTheDocument();
});

test('use-all never overwrites text the GM typed; replacing needs its own click', async () => {
  apiClient.post.mockResolvedValueOnce({ data: { suggestions: { name: 'Someone Else', role: 'Informant' } } });
  const onApply = jest.fn();
  render(<RookFormFillPanel section="gm_npc" fields={FIELDS} currentValues={{ name: 'Mara Vell' }} onApply={onApply} />);
  fireEvent.change(screen.getByTestId('rook-form-fill-prompt'), { target: { value: 'Make her shadier' } });
  fireEvent.click(screen.getByRole('button', { name: /Draft from my request/ }));

  expect(await screen.findByTestId('rook-suggestion-name')).toHaveTextContent('would replace your text');
  expect(apiClient.post.mock.calls[0][1].only_empty).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /Use all for empty boxes/ }));
  expect(onApply).toHaveBeenLastCalledWith({ role: 'Informant' });

  fireEvent.click(screen.getByRole('button', { name: /Replace my text/ }));
  expect(onApply).toHaveBeenLastCalledWith({ name: 'Someone Else' });
});

test('when every box is filled, fill-empty is disabled and says so', () => {
  render(<RookFormFillPanel section="gm_npc" fields={FIELDS} currentValues={{ name: 'a', role: 'b', personality: 'c' }} />);
  expect(screen.getByRole('button', { name: 'Every box is filled' })).toBeDisabled();
});
