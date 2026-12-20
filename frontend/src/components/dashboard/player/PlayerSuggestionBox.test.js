import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PlayerSuggestionBox from './PlayerSuggestionBox';
import apiClient from '@/lib/apiClient';
import { toast } from 'sonner';
import { clearAuthToken, setAuthToken } from '@/lib/auth';

jest.mock('@/lib/apiClient', () => ({
  post: jest.fn(),
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

const signIn = sub => setAuthToken(['fixture', btoa(JSON.stringify({ sub, exp: 4102444800 })), 'fixture'].join('.'));
const receipt = form => ({ status: 200, data: { ...form, id: 'suggestion-1', username: 'Player', status: 'new' } });

describe('PlayerSuggestionBox', () => {
  afterEach(clearAuthToken);

  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.post.mockReset().mockImplementation(async (url, form) => receipt(form));
    signIn('Player');
    window.history.pushState({}, '', '/player/example-game?view=test#sample');
  });

  function draftRequest() {
    render(<PlayerSuggestionBox />);

    fireEvent.click(screen.getByRole('button', { name: /Suggest something/i }));
    fireEvent.change(screen.getByLabelText(/What kind of suggestion/i), { target: { value: 'class' } });
    fireEvent.change(screen.getByLabelText(/Short title/i), { target: { value: 'Add Artificer support' } });
    fireEvent.change(screen.getByLabelText(/What would you like us to add or improve/i), {
      target: { value: 'Please add the Artificer class and its subclass choices to character creation.' },
    });
    return screen.getByRole('button', { name: /Send suggestion/i });
  }

  test('submits a class request into the existing admin feedback queue', async () => {
    fireEvent.click(draftRequest());
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/feedback', {
      category: 'feature',
      area: 'rules-content',
      title: 'Add Artificer support',
      message: 'Please add the Artificer class and its subclass choices to character creation.',
      page_path: '/player',
      priority: 'low',
    }, { rqkExpectedAccount: 'Player', rqkSessionCurrent: expect.any(Function) }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText(/Short title/i)).not.toBeInTheDocument();
  });

  test.each(['queued', 'missing id', 'different owner', 'different text', 'offline', 'failed'])(
    'unconfirmed submission (%s) keeps the suggestion available for a single retry',
    async problem => {
      apiClient.post.mockImplementationOnce(async (url, form) => {
        const result = receipt(form);
        if (problem === 'queued') result.status = 202;
        if (problem === 'missing id') result.data.id = '';
        if (problem === 'different owner') result.data.username = 'SomeoneElse';
        if (problem === 'different text') result.data.message = 'Not the same message';
        if (problem === 'offline') result.rqkOffline = true;
        if (problem === 'failed') throw new Error('Offline');
        return result;
      });

      const send = draftRequest();
      fireEvent.click(send);
      expect(send).toBeDisabled();
      fireEvent.click(send);
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(toast.success).not.toHaveBeenCalled();
      expect(apiClient.post).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText(/Short title/i)).toHaveValue('Add Artificer support');
      expect(send).toBeEnabled();
      fireEvent.click(send);
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      expect(apiClient.post).toHaveBeenCalledTimes(2);
    },
  );

  test('a draft cannot be sent by the next account on this browser', async () => {
    const send = draftRequest();
    signIn('Second');
    fireEvent.click(send);
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.success).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('keeps incomplete suggestions local instead of posting them', () => {
    render(<PlayerSuggestionBox />);

    fireEvent.click(screen.getByRole('button', { name: /Suggest something/i }));
    fireEvent.change(screen.getByLabelText(/Short title/i), { target: { value: 'Hi' } });
    fireEvent.change(screen.getByLabelText(/What would you like us to add or improve/i), { target: { value: 'Too short' } });
    fireEvent.click(screen.getByRole('button', { name: /Send suggestion/i }));

    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
